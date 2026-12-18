// WhatsApp-style chat API on Cloudflare Workers + D1.
// Identity = unique @tag (no phone number). Auth = opaque bearer session token.

const TAG_RE = /^[a-z0-9._]{3,20}$/
const enc = new TextEncoder()

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tag TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    about TEXT NOT NULL DEFAULT 'Disponibile',
    password_hash TEXT NOT NULL,
    last_seen INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL DEFAULT 'dm',
    name TEXT,
    dm_key TEXT UNIQUE,
    created_by INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chat_members (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    joined_at INTEGER NOT NULL,
    last_read INTEGER NOT NULL DEFAULT 0,
    last_delivered INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    sender_id INTEGER NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    image TEXT,
    reply_to INTEGER,
    created_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS reactions (
    message_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    emoji TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS typing (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id, id)',
  'CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members (user_id)',
  'CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id)',
]

let schemaReady = null
function ensureSchema(DB) {
  if (!schemaReady) {
    schemaReady = DB.batch(SCHEMA.map((s) => DB.prepare(s))).catch((err) => {
      schemaReady = null
      throw err
    })
  }
  return schemaReady
}

/* ---------- small helpers ---------- */

const now = () => Date.now()
const reply = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
const fail = (error, status = 400) => reply({ error }, status)

async function readJson(request) {
  try {
    const data = await request.json()
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function derivePassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations: 60000 },
    key,
    256,
  )
  return bytesToHex(new Uint8Array(bits))
}

async function hashPassword(password) {
  const salt = randomHex(16)
  return `${salt}:${await derivePassword(password, salt)}`
}

async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false
  const [salt, hash] = stored.split(':')
  if (!/^[0-9a-f]+$/i.test(salt || '')) return false
  return safeEqual(await derivePassword(password, salt), hash)
}

function normalizeTag(value) {
  return String(value ?? '').trim().toLowerCase().replace(/^@+/, '')
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  return value.replace(/\u0000/g, '').trim().slice(0, max)
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

const publicUser = (u) => ({
  id: u.id,
  tag: u.tag,
  name: u.name,
  about: u.about,
  lastSeen: u.last_seen ?? u.lastSeen ?? 0,
  createdAt: u.created_at ?? u.createdAt,
})

/* ---------- auth ---------- */

async function getSession(request, DB) {
  const header = request.headers.get('Authorization') || ''
  if (!header.startsWith('Bearer ')) return null
  const token = header.slice(7).trim()
  if (!token) return null
  const row = await DB.prepare(
    `SELECT s.token, u.id, u.tag, u.name, u.about, u.last_seen, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
  ).bind(token).first()
  return row || null
}

async function createSession(DB, userId) {
  const token = randomHex(24)
  await DB.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)').bind(token, userId, now()).run()
  return token
}

/* ---------- chats ---------- */

async function getOrCreateDm(DB, a, b) {
  const key = a < b ? `${a}:${b}` : `${b}:${a}`
  const existing = await DB.prepare('SELECT id FROM chats WHERE dm_key = ?').bind(key).first()
  if (existing) return existing.id
  let id
  try {
    const res = await DB.prepare(
      "INSERT INTO chats (type, name, dm_key, created_by, created_at) VALUES ('dm', NULL, ?, ?, ?)",
    ).bind(key, a, now()).run()
    id = res.meta.last_row_id
  } catch (err) {
    const again = await DB.prepare('SELECT id FROM chats WHERE dm_key = ?').bind(key).first()
    if (again) return again.id
    throw err
  }
  await DB.batch([
    DB.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at) VALUES (?,?,?)').bind(id, a, now()),
    DB.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at) VALUES (?,?,?)').bind(id, b, now()),
  ])
  return id
}

async function isMember(DB, chatId, userId) {
  const row = await DB.prepare('SELECT 1 AS ok FROM chat_members WHERE chat_id = ? AND user_id = ?').bind(chatId, userId).first()
  return !!row
}

const CHAT_LIST_SQL = `
SELECT c.id, c.type, c.name, c.created_at,
  m.last_read,
  (SELECT COUNT(*) FROM messages msg WHERE msg.chat_id = c.id AND msg.id > m.last_read AND msg.sender_id != ?) AS unread,
  (SELECT COUNT(*) FROM chat_members cm2 WHERE cm2.chat_id = c.id AND cm2.user_id != ? AND cm2.last_read < COALESCE(lm.id, 0)) AS not_read_count,
  (SELECT COUNT(*) FROM chat_members cm3 WHERE cm3.chat_id = c.id AND cm3.user_id != ? AND cm3.last_delivered < COALESCE(lm.id, 0)) AS not_delivered_count,
  lm.id AS last_id, lm.body AS last_body, lm.image IS NOT NULL AS last_has_image, lm.deleted AS last_deleted,
  lm.created_at AS last_at, lm.sender_id AS last_sender, su.name AS last_sender_name,
  (SELECT COUNT(*) FROM chat_members cma WHERE cma.chat_id = c.id) AS member_count,
  pu.id AS peer_id, pu.tag AS peer_tag, pu.name AS peer_name, pu.about AS peer_about, pu.last_seen AS peer_last_seen,
  pm.last_read AS peer_read, pm.last_delivered AS peer_delivered
FROM chat_members m
JOIN chats c ON c.id = m.chat_id
LEFT JOIN messages lm ON lm.id = (SELECT MAX(id) FROM messages WHERE chat_id = c.id)
LEFT JOIN users su ON su.id = lm.sender_id
LEFT JOIN chat_members pm ON pm.chat_id = c.id AND pm.user_id != ? AND c.type = 'dm'
LEFT JOIN users pu ON pu.id = pm.user_id
WHERE m.user_id = ?
ORDER BY COALESCE(lm.created_at, c.created_at) DESC, c.id DESC`

function shapeChat(r) {
  const isDm = r.type === 'dm'
  return {
    id: r.id,
    type: r.type,
    name: isDm ? r.peer_name || 'Utente' : r.name || 'Gruppo',
    peer:
      isDm && r.peer_id
        ? { id: r.peer_id, tag: r.peer_tag, name: r.peer_name, about: r.peer_about, lastSeen: r.peer_last_seen || 0 }
        : null,
    memberCount: r.member_count,
    unread: r.unread,
    lastRead: r.last_read,
    notReadCount: r.not_read_count ?? 0,
    notDeliveredCount: r.not_delivered_count ?? 0,
    peerRead: r.peer_read ?? 0,
    peerDelivered: r.peer_delivered ?? 0,
    lastMessage: r.last_id
      ? {
          id: r.last_id,
          body: r.last_deleted ? '' : r.last_body,
          hasImage: !!r.last_has_image && !r.last_deleted,
          deleted: !!r.last_deleted,
          createdAt: r.last_at,
          senderId: r.last_sender,
          senderName: r.last_sender_name,
        }
      : null,
    createdAt: r.created_at,
  }
}

function shapeMessage(r) {
  const deleted = !!r.deleted
  const hasReply = !deleted && !!r.reply_to
  return {
    id: r.id,
    senderId: r.sender_id,
    body: deleted ? '' : r.body,
    image: deleted ? null : r.image || null,
    replyTo: hasReply ? r.reply_to : null,
    createdAt: r.created_at,
    deleted,
    sender: { name: r.sender_name, tag: r.sender_tag },
    reply: hasReply
      ? {
          body: r.reply_deleted ? '' : r.reply_body || '',
          hasImage: !!r.reply_has_image && !r.reply_deleted,
          deleted: !!r.reply_deleted,
          senderName: r.reply_sender_name,
          senderTag: r.reply_sender_tag,
        }
      : null,
  }
}

const MESSAGES_SQL = `
SELECT msg.id, msg.chat_id, msg.sender_id, msg.body, msg.image, msg.reply_to, msg.created_at, msg.deleted,
  u.name AS sender_name, u.tag AS sender_tag,
  rp.body AS reply_body, rp.image IS NOT NULL AS reply_has_image, rp.deleted AS reply_deleted,
  ru.name AS reply_sender_name, ru.tag AS reply_sender_tag
FROM messages msg
JOIN users u ON u.id = msg.sender_id
LEFT JOIN messages rp ON rp.id = msg.reply_to
LEFT JOIN users ru ON ru.id = rp.sender_id`

/* ---------- public routes ---------- */

async function handleRegister(request, DB) {
  const data = await readJson(request)
  const tag = normalizeTag(data.tag)
  const name = cleanText(data.name, 40)
  const password = typeof data.password === 'string' ? data.password : ''
  if (!TAG_RE.test(tag)) return fail('Il @tag deve avere 3–20 caratteri tra lettere minuscole, numeri, punto o underscore.')
  if (tag === 'whatsapp') return fail('Questo @tag è riservato.')
  if (!name) return fail('Inserisci il tuo nome.')
  if (password.length < 4) return fail('La password deve avere almeno 4 caratteri.')
  if (password.length > 100) return fail('Password troppo lunga.')

  const existing = await DB.prepare('SELECT id FROM users WHERE tag = ?').bind(tag).first()
  if (existing) return fail('Questo @tag è già in uso. Provane un altro.', 409)

  const t = now()
  const res = await DB.prepare(
    "INSERT INTO users (tag, name, about, password_hash, last_seen, created_at) VALUES (?,?,?,?,?,?)",
  ).bind(tag, name, 'Disponibile', await hashPassword(password), t, t).run()
  const userId = res.meta.last_row_id

  // Official welcome account + first chat
  let bot = await DB.prepare("SELECT id FROM users WHERE tag = 'whatsapp'").first()
  if (!bot) {
    try {
      await DB.prepare(
        "INSERT INTO users (tag, name, about, password_hash, last_seen, created_at) VALUES ('whatsapp', 'WhatsApp', 'Account ufficiale', '!', 0, ?)",
      ).bind(t).run()
    } catch { /* already created concurrently */ }
    bot = await DB.prepare("SELECT id FROM users WHERE tag = 'whatsapp'").first()
  }
  if (bot) {
    const chatId = await getOrCreateDm(DB, userId, bot.id)
    await DB.prepare('INSERT INTO messages (chat_id, sender_id, body, created_at) VALUES (?,?,?,?)')
      .bind(
        chatId,
        bot.id,
        `Ciao ${name}! 👋 Benvenuto su WhatsApp.\n\nQui non serve un numero di telefono: la tua identità è il tuo @tag univoco (@${tag}).\n\n• Tocca l'icona ✏️ in alto per cercare una persona tramite @tag e iniziare a scrivere.\n• Tocca l'icona 👥 per creare un gruppo.\n• Tieni aperta questa app in due schede o dispositivi con due account diversi per chattare in tempo reale.\n\nBuona conversazione!`,
        t + 1,
      ).run()
  }

  const token = await createSession(DB, userId)
  const user = await DB.prepare('SELECT id, tag, name, about, last_seen, created_at FROM users WHERE id = ?').bind(userId).first()
  return reply({ token, user: publicUser(user) }, 201)
}

async function handleLogin(request, DB) {
  const data = await readJson(request)
  const tag = normalizeTag(data.tag)
  const password = typeof data.password === 'string' ? data.password : ''
  if (!tag || !password) return fail('Inserisci @tag e password.')
  const user = await DB.prepare('SELECT * FROM users WHERE tag = ?').bind(tag).first()
  if (!user || !(await verifyPassword(password, user.password_hash))) return fail('@tag o password non corretti.', 401)
  const t = now()
  const token = await createSession(DB, user.id)
  await DB.prepare('UPDATE users SET last_seen = ? WHERE id = ?').bind(t, user.id).run()
  return reply({ token, user: publicUser({ ...user, last_seen: t }) })
}

/* ---------- authenticated routes ---------- */

async function handleSync(request, DB, url, me) {
  const t = now()
  const chatId = Math.max(0, Number(url.searchParams.get('chat') || 0) || 0)
  const after = Math.max(0, Number(url.searchParams.get('after') || 0) || 0)

  const stmts = [
    // 0: membership + chat meta
    DB.prepare(
      `SELECT c.id, c.type, c.name, c.created_by, cm.last_read AS my_read, cm.last_delivered AS my_delivered
       FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? WHERE c.id = ?`,
    ).bind(me.id, chatId),
    // 1: chat list
    DB.prepare(CHAT_LIST_SQL).bind(me.id, me.id, me.id, me.id, me.id),
    // 2: heartbeat
    DB.prepare('UPDATE users SET last_seen = ? WHERE id = ? AND last_seen < ?').bind(t, me.id, t - 8000),
  ]

  if (chatId) {
    if (after > 0) {
      stmts.push(DB.prepare(`${MESSAGES_SQL} WHERE msg.chat_id = ? AND msg.id > ? ORDER BY msg.id ASC LIMIT 200`).bind(chatId, after))
    } else {
      stmts.push(
        DB.prepare(`SELECT * FROM (${MESSAGES_SQL} WHERE msg.chat_id = ? ORDER BY msg.id DESC LIMIT 80) ORDER BY id ASC`).bind(chatId),
      )
    }
    stmts.push(
      DB.prepare(
        `SELECT u.id, u.tag, u.name, u.about, u.last_seen, cm.last_read, cm.last_delivered, cm.joined_at
         FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ? ORDER BY cm.joined_at ASC, u.id ASC`,
      ).bind(chatId),
    )
    stmts.push(
      DB.prepare(
        `SELECT r.message_id, r.user_id, r.emoji FROM reactions r JOIN messages msg ON msg.id = r.message_id WHERE msg.chat_id = ?`,
      ).bind(chatId),
    )
    stmts.push(
      DB.prepare(
        `SELECT u.name FROM typing ty JOIN users u ON u.id = ty.user_id
         WHERE ty.chat_id = ? AND ty.user_id != ? AND ty.at > ?`,
      ).bind(chatId, me.id, t - 4500),
    )
    stmts.push(DB.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM messages WHERE chat_id = ?').bind(chatId))
    stmts.push(
      DB.prepare(
        `UPDATE chat_members SET last_delivered = MAX(last_delivered, COALESCE((SELECT MAX(id) FROM messages WHERE chat_id = ?), 0))
         WHERE chat_id = ? AND user_id = ?`,
      ).bind(chatId, chatId, me.id),
    )
    stmts.push(DB.prepare('DELETE FROM typing WHERE at < ?').bind(t - 15000))
  }

  const results = await DB.batch(stmts)
  const chatList = results[1].results.map(shapeChat)

  let chat = null
  if (chatId && results[0].results.length) {
    const meta = results[0].results[0]
    const messages = results[3].results.map(shapeMessage)
    const members = results[4].results.map((r) => ({
      id: r.id,
      tag: r.tag,
      name: r.name,
      about: r.about,
      lastSeen: r.last_seen,
      lastRead: r.last_read,
      lastDelivered: r.last_delivered,
    }))
    chat = {
      id: meta.id,
      type: meta.type,
      name: meta.name,
      createdBy: meta.created_by,
      members,
      me: { lastRead: meta.my_read, lastDelivered: meta.my_delivered },
      messages,
      reactions: results[5].results.map((r) => ({ messageId: r.message_id, userId: r.user_id, emoji: r.emoji })),
      typing: results[6].results.map((r) => r.name),
      maxId: results[7].results[0]?.max_id || 0,
    }
  }

  return reply({ me: publicUser(me), serverTime: t, chats: chatList, chat })
}

async function route(request, DB, url) {
  const path = url.pathname
  const method = request.method

  if (path === '/api/register' && method === 'POST') return handleRegister(request, DB)
  if (path === '/api/login' && method === 'POST') return handleLogin(request, DB)

  const me = await getSession(request, DB)
  if (!me) return fail('Sessione scaduta. Accedi di nuovo.', 401)

  if (path === '/api/logout' && method === 'POST') {
    await DB.prepare('DELETE FROM sessions WHERE token = ?').bind(me.token).run()
    return reply({ ok: true })
  }

  if (path === '/api/me' && method === 'GET') {
    return reply({ user: publicUser(me) })
  }

  if (path === '/api/me' && method === 'PUT') {
    const data = await readJson(request)
    const name = data.name !== undefined ? cleanText(data.name, 40) : me.name
    const about = data.about !== undefined ? cleanText(data.about, 140) : me.about
    if (!name) return fail('Il nome non può essere vuoto.')
    await DB.prepare('UPDATE users SET name = ?, about = ? WHERE id = ?').bind(name, about || 'Disponibile', me.id).run()
    const user = { ...me, name, about: about || 'Disponibile' }
    return reply({ user: publicUser(user) })
  }

  if (path === '/api/users' && method === 'GET') {
    const q = normalizeTag(url.searchParams.get('q') || '').slice(0, 30)
    let rows
    if (q) {
      const like = `%${escapeLike(q)}%`
      rows = await DB.prepare(
        `SELECT id, tag, name, about, last_seen FROM users
         WHERE id != ? AND tag != 'whatsapp' AND (tag LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\')
         ORDER BY (tag = ?) DESC, (tag LIKE ? ESCAPE '\\') DESC, tag ASC LIMIT 12`,
      ).bind(me.id, like, like, q, `${escapeLike(q)}%`).all()
    } else {
      rows = await DB.prepare(
        "SELECT id, tag, name, about, last_seen FROM users WHERE id != ? AND tag != 'whatsapp' ORDER BY created_at DESC LIMIT 12",
      ).bind(me.id).all()
    }
    return reply({ users: rows.results.map(publicUser), query: q })
  }

  if (path === '/api/chats/dm' && method === 'POST') {
    const data = await readJson(request)
    const tag = normalizeTag(data.tag)
    if (!tag) return fail('Inserisci un @tag.')
    const peer = await DB.prepare('SELECT id FROM users WHERE tag = ?').bind(tag).first()
    if (!peer) return fail(`Nessun utente con il @tag @${tag}. Controlla di averlo scritto bene.`, 404)
    if (peer.id === me.id) return fail('Non puoi aprire una chat con te stesso.', 400)
    const chatId = await getOrCreateDm(DB, me.id, peer.id)
    return reply({ chatId })
  }

  if (path === '/api/chats/group' && method === 'POST') {
    const data = await readJson(request)
    const name = cleanText(data.name, 60)
    if (!name) return fail('Dai un nome al gruppo.')
    const rawIds = Array.isArray(data.memberIds) ? data.memberIds : []
    const ids = [...new Set(rawIds.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== me.id))].slice(0, 60)
    if (!ids.length) return fail('Aggiungi almeno un partecipante.')
    const placeholders = ids.map(() => '?').join(',')
    const found = await DB.prepare(
      `SELECT id FROM users WHERE id IN (${placeholders}) AND tag != 'whatsapp' AND id != ?`,
    ).bind(...ids, me.id).all()
    const memberIds = found.results.map((r) => r.id)
    if (!memberIds.length) return fail('Nessun partecipante valido trovato.')
    const t = now()
    const res = await DB.prepare("INSERT INTO chats (type, name, created_by, created_at) VALUES ('group', ?, ?, ?)").bind(name, me.id, t).run()
    const chatId = res.meta.last_row_id
    const insertMember = DB.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at) VALUES (?,?,?)')
    await DB.batch([me.id, ...memberIds].map((uid) => insertMember.bind(chatId, uid, t)))
    return reply({ chatId }, 201)
  }

  if (path === '/api/sync' && method === 'GET') return handleSync(request, DB, url, me)

  let m
  if ((m = path.match(/^\/api\/chats\/(\d+)\/messages$/)) && method === 'POST') {
    const chatId = Number(m[1])
    if (!(await isMember(DB, chatId, me.id))) return fail('Non fai parte di questa chat.', 403)
    const data = await readJson(request)
    const body = typeof data.body === 'string' ? data.body.replace(/\r\n/g, '\n').trim() : ''
    let image = null
    if (typeof data.image === 'string' && data.image) {
      if (!/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(data.image)) return fail('Formato immagine non valido.')
      if (data.image.length > 900000) return fail('Immagine troppo grande (massimo circa 650 KB).', 413)
      image = data.image
    }
    if (!body && !image) return fail('Scrivi un messaggio.')
    if (body.length > 4000) return fail('Messaggio troppo lungo (massimo 4000 caratteri).')
    let replyTo = Number.isInteger(data.replyTo) && data.replyTo > 0 ? data.replyTo : null
    if (replyTo) {
      const rp = await DB.prepare('SELECT id FROM messages WHERE id = ? AND chat_id = ?').bind(replyTo, chatId).first()
      if (!rp) replyTo = null
    }
    const t = now()
    const res = await DB.prepare('INSERT INTO messages (chat_id, sender_id, body, image, reply_to, created_at) VALUES (?,?,?,?,?,?)')
      .bind(chatId, me.id, body, image, replyTo, t).run()
    const id = res.meta.last_row_id
    await DB.batch([
      DB.prepare('UPDATE chat_members SET last_read = MAX(last_read, ?), last_delivered = MAX(last_delivered, ?) WHERE chat_id = ? AND user_id = ?')
        .bind(id, id, chatId, me.id),
      DB.prepare('DELETE FROM typing WHERE chat_id = ? AND user_id = ?').bind(chatId, me.id),
    ])
    return reply({ id, createdAt: t }, 201)
  }

  if ((m = path.match(/^\/api\/chats\/(\d+)\/read$/)) && method === 'POST') {
    const chatId = Number(m[1])
    if (!(await isMember(DB, chatId, me.id))) return fail('Non fai parte di questa chat.', 403)
    const data = await readJson(request)
    const messageId = Math.max(0, Math.floor(Number(data.messageId) || 0))
    if (messageId > 0) {
      await DB.prepare(
        `UPDATE chat_members SET
           last_read = MAX(last_read, MIN(?, COALESCE((SELECT MAX(id) FROM messages WHERE chat_id = ?), 0))),
           last_delivered = MAX(last_delivered, MIN(?, COALESCE((SELECT MAX(id) FROM messages WHERE chat_id = ?), 0)))
         WHERE chat_id = ? AND user_id = ?`,
      ).bind(messageId, chatId, messageId, chatId, chatId, me.id).run()
    }
    return reply({ ok: true })
  }

  if ((m = path.match(/^\/api\/chats\/(\d+)\/typing$/)) && method === 'POST') {
    const chatId = Number(m[1])
    if (!(await isMember(DB, chatId, me.id))) return fail('Non fai parte di questa chat.', 403)
    await DB.prepare('INSERT OR REPLACE INTO typing (chat_id, user_id, at) VALUES (?,?,?)').bind(chatId, me.id, now()).run()
    return reply({ ok: true })
  }

  if ((m = path.match(/^\/api\/chats\/(\d+)\/leave$/)) && method === 'POST') {
    const chatId = Number(m[1])
    const row = await DB.prepare('SELECT id, type FROM chats WHERE id = ?').bind(chatId).first()
    if (!row) return fail('Chat non trovata.', 404)
    if (row.type !== 'group') return fail('Puoi uscire solo dai gruppi.', 400)
    await DB.batch([
      DB.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').bind(chatId, me.id),
      DB.prepare('DELETE FROM typing WHERE chat_id = ? AND user_id = ?').bind(chatId, me.id),
    ])
    return reply({ ok: true })
  }

  if ((m = path.match(/^\/api\/messages\/(\d+)\/reactions$/)) && method === 'POST') {
    const id = Number(m[1])
    const data = await readJson(request)
    const emoji = typeof data.emoji === 'string' ? data.emoji.trim() : ''
    const row = await DB.prepare(
      'SELECT msg.id, msg.deleted FROM messages msg JOIN chat_members cm ON cm.chat_id = msg.chat_id AND cm.user_id = ? WHERE msg.id = ?',
    ).bind(me.id, id).first()
    if (!row) return fail('Messaggio non trovato.', 404)
    if (row.deleted) return fail('Il messaggio è stato eliminato.', 400)
    if (emoji) {
      if ([...emoji].length > 8) return fail('Reazione non valida.')
      await DB.prepare('INSERT OR REPLACE INTO reactions (message_id, user_id, emoji) VALUES (?,?,?)').bind(id, me.id, emoji).run()
    } else {
      await DB.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ?').bind(id, me.id).run()
    }
    return reply({ ok: true })
  }

  if ((m = path.match(/^\/api\/messages\/(\d+)$/)) && method === 'DELETE') {
    const id = Number(m[1])
    const row = await DB.prepare('SELECT id, sender_id FROM messages WHERE id = ?').bind(id).first()
    if (!row) return fail('Messaggio non trovato.', 404)
    if (row.sender_id !== me.id) return fail('Puoi eliminare solo i tuoi messaggi.', 403)
    await DB.batch([
      DB.prepare("UPDATE messages SET deleted = 1, body = '', image = NULL, reply_to = NULL WHERE id = ?").bind(id),
      DB.prepare('DELETE FROM reactions WHERE message_id = ?').bind(id),
    ])
    return reply({ ok: true })
  }

  return fail('Risorsa non trovata.', 404)
}

/* ---------- CORS (frontend su GitHub Pages o altro dominio) ---------- */
// L'autenticazione usa un token Bearer nell'header Authorization (nessun cookie),
// quindi possiamo consentire qualsiasi origine in sicurezza.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
}

function withCors(response) {
  const headers = new Headers(response.headers)
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return withCors(new Response('Not found', { status: 404 }))
    try {
      await ensureSchema(env.DB)
      return withCors(await route(request, env.DB, url))
    } catch (err) {
      console.error('API error', err && err.stack ? err.stack : err)
      return withCors(fail('Errore interno del server. Riprova.', 500))
    }
  },
}

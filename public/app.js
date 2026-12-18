/* WhatsApp-style chat client — identity via unique @tag. Vanilla JS, no dependencies. */
(() => {
  'use strict'

  /* ============================== backend base URL ============================== */
  // Vuoto = stessa origine (preview/publish Freecode o URL del Worker).
  // Su GitHub Pages si imposta in public/config.js: window.WA_CONFIG = { apiBase: 'https://...workers.dev' }
  const API_BASE = (() => {
    const cfg = window.WA_CONFIG && typeof window.WA_CONFIG.apiBase === 'string' ? window.WA_CONFIG.apiBase.trim() : ''
    return cfg.replace(/\/+$/, '')
  })()

  /* ============================== helpers ============================== */
  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
  const SVG_NS = 'http://www.w3.org/2000/svg'

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue
      if (k === 'class') node.className = v
      else if (k === 'text') node.textContent = v
      else if (k === 'dataset') Object.assign(node.dataset, v)
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v)
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v)
      else node.setAttribute(k, v === true ? '' : v)
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue
      node.append(child instanceof Node ? child : document.createTextNode(String(child)))
    }
    return node
  }

  function icon(name, cls) {
    const svg = document.createElementNS(SVG_NS, 'svg')
    if (cls) svg.setAttribute('class', cls)
    svg.setAttribute('aria-hidden', 'true')
    const use = document.createElementNS(SVG_NS, 'use')
    use.setAttribute('href', `#i-${name}`)
    svg.append(use)
    return svg
  }

  const escRe = /[&<>"']/g
  const escMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const esc = (s) => String(s ?? '').replace(escRe, (c) => escMap[c])

  function hashCode(str) {
    let h = 0
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0
    return h
  }
  const hueOf = (seed) => hashCode(String(seed || '?')) % 360
  const nameLight = () => (document.documentElement.dataset.theme === 'light' ? '30%' : '74%')
  const wa = (fn) => (...args) => fn(...args) // placeholder to keep tree-shakers calm

  /* ---------- formatting ---------- */
  const pad2 = (n) => String(n).padStart(2, '0')
  function timeOf(ts) {
    const d = new Date(ts)
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }
  function dayLabel(ts) {
    const d = new Date(ts)
    const today = new Date()
    const yest = new Date(); yest.setDate(today.getDate() - 1)
    if (dayKey(ts) === dayKey(today.getTime())) return 'Oggi'
    if (dayKey(ts) === dayKey(yest.getTime())) return 'Ieri'
    const opts = { day: 'numeric', month: 'long' }
    if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric'
    return d.toLocaleDateString('it-IT', opts)
  }
  function listTime(ts) {
    if (!ts) return ''
    const d = new Date(ts)
    const today = new Date()
    const yest = new Date(); yest.setDate(today.getDate() - 1)
    if (dayKey(ts) === dayKey(today.getTime())) return timeOf(ts)
    if (dayKey(ts) === dayKey(yest.getTime())) return 'Ieri'
    if (today - d < 6 * 86400000) return d.toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '')
    return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' })
  }
  const isOnline = (lastSeen) => Date.now() - (lastSeen || 0) < 16000
  function lastSeenLabel(lastSeen) {
    if (!lastSeen) return 'ultimo accesso sconosciuto'
    if (isOnline(lastSeen)) return 'online'
    const d = new Date(lastSeen)
    const today = new Date()
    const yest = new Date(); yest.setDate(today.getDate() - 1)
    const t = timeOf(lastSeen)
    if (dayKey(lastSeen) === dayKey(today.getTime())) return `ultimo accesso oggi alle ${t}`
    if (dayKey(lastSeen) === dayKey(yest.getTime())) return `ultimo accesso ieri alle ${t}`
    return `ultimo accesso il ${d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' })}`
  }
  const initials = (name) => {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean)
    if (!parts.length) return '?'
    const a = [...parts[0]][0] || '?'
    const b = parts.length > 1 ? ([...parts[parts.length - 1]][0] || '') : ''
    return (a + b).toUpperCase()
  }
  function clip(s, n) { s = String(s || ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s }

  /* ---------- safe text with links ---------- */
  const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]}])/gi
  function linkify(text, container) {
    let last = 0
    String(text || '').replace(URL_RE, (match, _g, offset) => {
      if (offset > last) container.append(String(text).slice(last, offset))
      container.append(el('a', { href: match, target: '_blank', rel: 'noopener noreferrer nofollow' }, match))
      last = offset + match.length
      return match
    })
    if (last < String(text || '').length) container.append(String(text || '').slice(last))
    return container
  }

  /* ---------- avatars ---------- */
  function paintAvatar(node, { name, tag, kind }) {
    node.textContent = ''
    node.className = node.className.replace(/\bwa\b/, '').trim()
    if (kind === 'official' || tag === 'whatsapp') {
      node.classList.add('wa')
      node.removeAttribute('style')
      node.append(icon('logo'))
      return
    }
    if (kind === 'group') {
      node.style.setProperty('--h', hueOf(tag || name))
      node.append(document.createTextNode('👥'))
      node.style.fontSize = ''
      return
    }
    node.style.setProperty('--h', hueOf(tag || name))
    node.textContent = initials(name)
  }

  /* ---------- toasts ---------- */
  function toast(message, ms = 3200) {
    const root = $('#toasts')
    const node = el('div', { class: 'toast', role: 'status' }, message)
    root.append(node)
    setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 220) }, ms)
  }

  /* ============================== state ============================== */
  const stored = {
    get token() { try { return localStorage.getItem('wa_token') || '' } catch { return '' } },
    set token(v) { try { v ? localStorage.setItem('wa_token', v) : localStorage.removeItem('wa_token') } catch { /* ignore */ } },
    get theme() { try { return localStorage.getItem('wa_theme') || 'dark' } catch { return 'dark' } },
    set theme(v) { try { localStorage.setItem('wa_theme', v) } catch { /* ignore */ } },
  }

  const state = {
    token: stored.token,
    me: null,
    chats: [],
    activeId: null,
    chat: null,            // { id, type, members, me, messages[], reactions[], typing[], maxId, createdBy, name }
    msgSig: '',
    typingByChat: {},      // chatId -> [names]
    reply: null,           // { id, name, body, hasImage, deleted }
    pendingImage: null,    // dataURL
    filter: '',
    online: true,
    firstSyncDone: false,
    renderedIds: new Set(),
  }

  async function api(path, { method = 'GET', body, signal, silent401 = false } = {}) {
    const headers = {}
    if (state.token) headers.Authorization = `Bearer ${state.token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    let res
    try {
      res = await fetch(API_BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal })
    } catch (err) {
      if (err && err.name === 'AbortError') throw err
      const e = new Error('Impossibile contattare il server. Controlla la connessione.')
      e.network = true
      throw e
    }
    let data = null
    try { data = await res.json() } catch { /* risposta non JSON (es. hosting statico) */ }
    if (!res.ok) {
      let message = (data && data.error) || `Errore ${res.status}`
      if (!data && !API_BASE) {
        message = 'Backend non collegato a questo indirizzo. Imposta apiBase in public/config.js con l’URL del tuo Worker Cloudflare (vedi DEPLOY_GITHUB_PAGES.md).'
      }
      const e = new Error(message)
      e.status = res.status
      if (res.status === 401 && !silent401 && state.me) forcedLogout()
      throw e
    }
    return data
  }

  function forcedLogout() {
    state.token = ''
    stored.token = ''
    toast('Sessione scaduta: accedi di nuovo.')
    setTimeout(() => location.reload(), 900)
  }

  /* ============================== theme ============================== */
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme
    stored.theme = theme
    $('meta[name="theme-color"]').setAttribute('content', theme === 'light' ? '#f0f2f5' : '#111b21')
    const label = $('#menu-theme-label')
    if (label) label.textContent = theme === 'light' ? 'Tema scuro' : 'Tema chiaro'
    const ico = $('#menu-theme-ico')
    if (ico) ico.replaceChildren(icon(theme === 'light' ? 'moon' : 'sun'))
    // name colors are theme dependent
    state.msgSig = ''
    if (state.me) { renderMessages(); renderChats() }
  }
  const toggleTheme = () => applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light')

  /* ============================== auth UI ============================== */
  let authMode = 'login'

  function showBackendHintIfNeeded() {
    const hint = $('#backend-hint')
    if (!hint) return
    const onPagesWithoutBackend = /\.github\.io$/i.test(location.hostname) && !API_BASE
    hint.hidden = !onPagesWithoutBackend
    if (onPagesWithoutBackend) {
      hint.innerHTML = 'Frontend pubblicato su GitHub Pages senza backend collegato. Apri <code>public/config.js</code> nel repository, imposta <code>apiBase</code> con l’indirizzo del tuo Worker Cloudflare (es. <code>https://whatsapp-tag.tuonome.workers.dev</code>) e fai commit: il sito si aggiorna da solo. Istruzioni complete in <code>DEPLOY_GITHUB_PAGES.md</code>.'
    }
  }

  function showAuth(mode = 'login') {
    authMode = mode
    showBackendHintIfNeeded()
    $('#app').hidden = true
    $('#auth').hidden = false
    document.title = 'WhatsApp · accedi con il tuo @tag'
    $('#tab-login').classList.toggle('active', mode === 'login')
    $('#tab-register').classList.toggle('active', mode === 'register')
    $('#tab-login').setAttribute('aria-selected', String(mode === 'login'))
    $('#tab-register').setAttribute('aria-selected', String(mode === 'register'))
    $('#login-form').hidden = mode !== 'login'
    $('#register-form').hidden = mode !== 'register'
    ;(mode === 'login' ? $('#login-tag') : $('#reg-tag')).focus({ preventScroll: true })
  }

  function showFormError(node, message) {
    node.textContent = message || ''
    node.hidden = !message
  }

  async function setBusy(btn, busy, busyText) {
    if (busy) {
      btn.dataset.label = btn.textContent
      btn.disabled = true
      btn.textContent = busyText
    } else {
      btn.disabled = false
      if (btn.dataset.label) btn.textContent = btn.dataset.label
    }
  }

  async function submitLogin(e) {
    e.preventDefault()
    const btn = $('#login-submit'), errBox = $('#login-error')
    showFormError(errBox, '')
    const tag = $('#login-tag').value.trim().replace(/^@+/, '')
    const password = $('#login-password').value
    if (!tag || !password) return showFormError(errBox, 'Inserisci il tuo @tag e la password.')
    await setBusy(btn, true, 'Accesso in corso…')
    try {
      const data = await api('/api/login', { method: 'POST', body: { tag, password }, silent401: true })
      finishAuth(data)
    } catch (err) {
      showFormError(errBox, err.message)
      await setBusy(btn, false)
    }
  }

  async function submitRegister(e) {
    e.preventDefault()
    const btn = $('#reg-submit'), errBox = $('#reg-error')
    showFormError(errBox, '')
    const tag = $('#reg-tag').value.trim().toLowerCase().replace(/^@+/, '')
    const name = $('#reg-name').value.trim()
    const password = $('#reg-password').value
    if (!/^[a-z0-9._]{3,20}$/.test(tag)) return showFormError(errBox, 'Il @tag deve avere 3–20 caratteri tra lettere minuscole, numeri, punto o underscore (niente spazi).')
    if (tag === 'whatsapp') return showFormError(errBox, 'Questo @tag è riservato: provane un altro.')
    if (!name) return showFormError(errBox, 'Inserisci il tuo nome.')
    if (password.length < 4) return showFormError(errBox, 'La password deve avere almeno 4 caratteri.')
    await setBusy(btn, true, 'Creazione account…')
    try {
      const data = await api('/api/register', { method: 'POST', body: { tag, name, password }, silent401: true })
      finishAuth(data)
    } catch (err) {
      showFormError(errBox, err.message)
      await setBusy(btn, false)
    }
  }

  function finishAuth(data) {
    state.token = data.token
    stored.token = data.token
    state.me = data.user
    state.firstSyncDone = false
    $('#login-password').value = ''
    $('#reg-password').value = ''
    enterApp()
  }

  /* ============================== app shell ============================== */
  function enterApp() {
    $('#auth').hidden = true
    $('#app').hidden = false
    paintAvatar($('#me-avatar'), state.me)
    $('#me-avatar').title = `${state.me.name} · @${state.me.tag}`
    $('#search-input').value = state.filter = ''
    showWelcome()
    renderChats()
    startLoop()
    const fromHash = parseHash()
    if (fromHash) { openChat(fromHash, { fromHash: true }); return }
    if (isMobile()) closeChat({ silent: true })
  }

  const isMobile = () => window.matchMedia('(max-width: 820px)').matches
  const parseHash = () => { const m = location.hash.match(/^#\/chat\/(\d+)$/); return m ? Number(m[1]) : 0 }

  function showWelcome() {
    $('#welcome').hidden = false
    $('#conversation').hidden = true
    $('#chat').classList.remove('has-chat')
  }
  function showConversation() {
    $('#welcome').hidden = true
    $('#conversation').hidden = false
    $('#chat').classList.add('has-chat')
  }

  /* ---------- main sync loop ---------- */
  let loopTimer = null, inFlight = false, kicked = false
  const LOOP_MS = 800

  function startLoop() {
    clearTimeout(loopTimer)
    runLoop()
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { kickSync(); markReadIfVisible() } })
    window.addEventListener('focus', () => { kickSync(); markReadIfVisible() })
  }
  function kickSync() {
    if (!state.token) return
    if (inFlight) { kicked = true; return }
    clearTimeout(loopTimer)
    runLoop()
  }
  async function runLoop() {
    inFlight = true
    try { await syncOnce() } catch { /* handled inside */ }
    inFlight = false
    if (kicked) { kicked = false; return runLoop() }
    loopTimer = setTimeout(runLoop, LOOP_MS)
  }

  let connShown = false
  function setConn(ok) {
    if (state.online === ok && connShown) return
    state.online = ok
    $('#connection-banner').hidden = ok
    connShown = true
    if (ok) $('#chat-sub') && renderHeader()
  }

  async function syncOnce() {
    if (!state.token || !state.me) return
    const chatId = state.activeId || 0
    const haveChat = state.chat && state.chat.id === chatId
    const after = haveChat ? state.chat.maxId || 0 : 0
    const ctrl = new AbortController()
    const to = setTimeout(() => ctrl.abort(), 12000)
    try {
      const data = await api(`/api/sync?chat=${chatId}&after=${after}`, { signal: ctrl.signal })
      clearTimeout(to)
      setConn(true)
      applySync(data, chatId, after)
    } catch (err) {
      clearTimeout(to)
      if (err && err.name === 'AbortError') { setConn(false); return }
      if (err && err.status === 401) return
      if (err && err.network) setConn(false)
    }
  }

  function applySync(data, chatId, requestedAfter) {
    state.firstSyncDone = true
    // me
    if (data.me && (data.me.name !== state.me.name || data.me.tag !== state.me.tag)) {
      state.me = data.me
      paintAvatar($('#me-avatar'), state.me)
    }
    // chat list
    state.chats = data.chats || []
    renderChats()

    if (!chatId) return
    const d = data.chat
    if (!d) {
      if (state.activeId === chatId) closeChat()
      return
    }
    state.typingByChat = { [chatId]: d.typing || [] }

    if (!haveChatOf(chatId)) {
      state.chat = {
        id: d.id, type: d.type, name: d.name, createdBy: d.createdBy, members: d.members,
        me: d.me, messages: d.messages || [], reactions: d.reactions || [], typing: d.typing || [],
        maxId: d.maxId || 0, loaded: true,
      }
      state.msgSig = ''
      scrollToBottom(true)
    } else {
      const chat = state.chat
      chat.members = d.members
      chat.me = d.me
      chat.reactions = d.reactions || []
      chat.typing = d.typing || []
      chat.maxId = Math.max(chat.maxId || 0, d.maxId || 0)
      if (requestedAfter === 0) {
        // full refresh of the window (e.g. first load race)
        chat.messages = d.messages || []
      } else if (d.messages && d.messages.length) {
        const seen = new Set(chat.messages.map((m) => m.id))
        for (const m of d.messages) if (!seen.has(m.id)) chat.messages.push(m)
        chat.messages.sort((a, b) => a.id - b.id)
      }
    }
    updateChatRowInPlace(state.chat)
    renderHeader()
    renderMessages()
    markReadIfVisible()
  }

  const haveChatOf = (id) => !!(state.chat && state.chat.id === id && state.chat.loaded)

  function updateChatRowInPlace(detail) {
    // keep the active chat row's peer data (lastSeen etc.) in sync for header rendering
    const row = state.chats.find((c) => c.id === detail.id)
    if (row && row.peer) {
      const peerMember = detail.members.find((m) => m.id === row.peer.id)
      if (peerMember) row.peer.lastSeen = peerMember.lastSeen
    }
  }

  /* ============================== chat list ============================== */
  function chatAvatarPaint(node, row) {
    if (row.type === 'group') paintAvatar(node, { name: row.name, tag: `g${row.id}`, kind: 'group' })
    else paintAvatar(node, { name: row.peer?.name, tag: row.peer?.tag, kind: row.peer?.tag === 'whatsapp' ? 'official' : 'dm' })
  }

  function typingLabel(names, group) {
    if (!names || !names.length) return ''
    if (!group) return 'sta scrivendo…'
    if (names.length === 1) return `${names[0]} sta scrivendo…`
    return `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` e altri ${names.length - 2}` : ''} stanno scrivendo…`
  }

  function rowTicks(row) {
    const lm = row.lastMessage
    if (!lm || lm.senderId !== state.me.id || lm.deleted) return null
    let level = 'sent'
    if (row.type === 'dm') {
      if ((row.peerRead || 0) >= lm.id) level = 'read'
      else if ((row.peerDelivered || 0) >= lm.id) level = 'delivered'
    } else {
      if (row.memberCount <= 1) level = 'sent'
      else if ((row.notReadCount || 0) === 0) level = 'read'
      else if ((row.notDeliveredCount || 0) === 0) level = 'delivered'
    }
    return el('span', { class: `ticks ${level === 'read' ? 'read' : ''}`, 'aria-label': level === 'read' ? 'Letto' : level === 'delivered' ? 'Consegnato' : 'Inviato' },
      icon(level === 'sent' ? 'check' : 'done-all'))
  }

  function renderChats() {
    const list = $('#chat-list')
    const filter = state.filter.trim().toLowerCase()
    const rows = state.chats.filter((row) => {
      if (!filter) return true
      const hay = [row.name, row.peer?.tag ? `@${row.peer.tag}` : '', row.lastMessage?.body || ''].join(' ').toLowerCase()
      return hay.includes(filter)
    })
    list.replaceChildren()
    for (const row of rows) list.append(chatRowEl(row))
    const empty = $('#chat-list-empty')
    const isEmpty = rows.length === 0
    empty.hidden = !isEmpty
    if (isEmpty) {
      const searching = !!filter && state.chats.length > 0
      $('#empty-title').textContent = searching ? 'Nessun risultato' : 'Nessuna conversazione'
      $('#empty-text').textContent = searching
        ? `Nessuna chat corrisponde a “${state.filter.trim()}”. Cerca una persona dal suo @tag per iniziare una nuova conversazione.`
        : 'Cerca una persona tramite il suo @tag per iniziare.'
      const action = $('#empty-action')
      action.hidden = searching
    }
    updateTitle()
  }

  function chatRowEl(row) {
    const isActive = row.id === state.activeId
    const avWrap = el('span', { class: `avatar-wrap${row.type === 'dm' && isOnline(row.peer?.lastSeen) ? ' is-online' : ''}` },
      el('span', { class: 'avatar avatar-49' }), el('span', { class: 'online-dot' }))
    chatAvatarPaint(avWrap.firstChild, row)

    const typing = row.id === state.activeId ? (state.typingByChat[row.id] || []) : []
    const name = row.type === 'group' ? `${row.name}` : (row.peer?.name || 'Utente')

    let preview
    if (typing.length) {
      preview = el('span', { class: 'preview typing' }, el('span', { class: 'pv-text' }, typingLabel(typing, row.type === 'group')))
    } else if (row.lastMessage) {
      const lm = row.lastMessage
      const parts = []
      if (row.type === 'group' && lm.senderId && lm.senderId !== state.me.id) {
        parts.push(el('span', { text: `${lm.senderName || 'Utente'}: ` }))
      }
      if (lm.senderId === state.me.id) parts.push(el('span', { text: 'Tu: ' }))
      if (lm.deleted) parts.push(el('span', { style: { fontStyle: 'italic' } }, 'Messaggio eliminato'))
      else if (lm.hasImage && !lm.body) parts.push(el('span', { class: 'preview-ico', style: { display: 'inline-flex' } }, icon('image')), el('span', { text: 'Foto' }))
      else parts.push(el('span', { class: 'pv-text', text: lm.body }))
      preview = el('span', { class: 'preview' },
        lm.senderId === state.me.id ? rowTicks(row) : null,
        el('span', { class: 'pv-text', style: { display: 'inline-flex', alignItems: 'center', gap: '3px', overflow: 'hidden', minWidth: 0 } }, ...parts))
    } else {
      preview = el('span', { class: 'preview' }, el('span', { class: 'pv-text', style: { fontStyle: 'italic' } },
        row.type === 'group' ? 'Gruppo creato' : 'Nessun messaggio'))
    }

    return el('li', {},
      el('button', {
        type: 'button', class: `chat-item${isActive ? ' active' : ''}${row.unread ? ' unread' : ''}`,
        dataset: { id: String(row.id) }, 'aria-current': isActive ? 'true' : null,
        'aria-label': `${name}${row.unread ? `, ${row.unread} messaggi non letti` : ''}`,
        onclick: () => { if (row.id !== state.activeId) openChat(row.id) },
      },
      avWrap,
      el('span', { class: 'chat-item-body' },
        el('span', { class: 'chat-item-top' },
          el('span', { class: 'chat-item-name', text: name }),
          el('span', { class: 'chat-item-time', text: listTime(row.lastMessage?.createdAt || row.createdAt) })),
        el('span', { class: 'chat-item-bottom' },
          preview,
          row.unread ? el('span', { class: 'badge', text: row.unread > 99 ? '99+' : String(row.unread) }) : null))))
  }

  function updateTitle() {
    const total = state.chats.reduce((n, c) => n + (c.unread || 0), 0)
    const activeRow = state.chats.find((c) => c.id === state.activeId)
    document.title = activeRow
      ? `${activeRow.name} · WhatsApp`
      : total ? `(${total}) WhatsApp` : 'WhatsApp · chat con @tag'
  }

  /* ============================== open / close chat ============================== */
  function openChat(id, opts = {}) {
    id = Number(id)
    if (!id) return
    const switching = state.activeId !== id
    state.activeId = id
    state.chat = null
    state.msgSig = ''
    state.typingByChat = {}
    state.awayCount = 0
    if (switching) {
      clearReply()
      clearPendingImage()
      const input = $('#message-input')
      input.value = ''
      autoGrow()
      updateSendIcon()
    }
    closeEmoji()
    if (!opts.fromHash) {
      const target = `#/chat/${id}`
      if (location.hash !== target) { if (opts.replace) history.replaceState(null, '', target); else location.hash = target }
    }
    document.body.classList.add('chat-open')
    showConversation()
    $('#messages').scrollTop = 0
    renderHeader()
    renderMessages()
    renderChats()
    updateTitle()
    kickSync()
    if (!isMobile()) $('#message-input').focus({ preventScroll: true })
  }

  function closeChat(opts = {}) {
    state.activeId = null
    state.chat = null
    state.msgSig = ''
    state.typingByChat = {}
    state.awayCount = 0
    document.body.classList.remove('chat-open')
    closeEmoji()
    clearReply()
    clearPendingImage()
    if (!opts.fromHash && location.hash) history.pushState(null, '', location.pathname + location.search)
    showWelcome()
    renderChats()
    updateTitle()
  }

  function backToList() {
    if (location.hash && history.length > 1) history.back()
    else closeChat()
  }

  /* ============================== header ============================== */
  function activeRow() {
    return state.chats.find((c) => c.id === state.activeId) || null
  }

  function renderHeader() {
    if (!state.activeId) return
    const row = activeRow()
    const chat = state.chat
    const type = chat?.type || row?.type || 'dm'
    const isGroup = type === 'group'
    const peer = row?.peer || null
    const groupName = chat?.name || row?.name || 'Gruppo'
    const name = isGroup ? groupName : (peer?.name || 'Utente')

    const avWrap = $('#chat-avatar-wrap')
    const av = $('#chat-avatar')
    if (isGroup) paintAvatar(av, { name: groupName, tag: `g${state.activeId}`, kind: 'group' })
    else paintAvatar(av, { name, tag: peer?.tag, kind: peer?.tag === 'whatsapp' ? 'official' : 'dm' })
    avWrap.classList.toggle('is-online', !isGroup && isOnline(peer?.lastSeen))

    $('#chat-name').textContent = name
    const sub = $('#chat-sub')
    const head = $('#chat-head')
    const typing = (chat?.typing || []).filter(Boolean)
    let subText = ''
    if (typing.length) subText = typingLabel(typing, isGroup)
    else if (isGroup) {
      const others = (chat?.members || []).filter((m) => m.id !== state.me.id).map((m) => m.name)
      if (chat && !chat.members.length) subText = 'Gruppo'
      else if (!others.length) subText = 'Solo tu'
      else subText = `Tu${others.length ? `, ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` e altri ${others.length - 3}` : ''}` : ''}`
    } else if (peer?.tag === 'whatsapp') subText = 'Account ufficiale'
    else if (peer) subText = isOnline(peer.lastSeen) ? 'online' : lastSeenLabel(peer.lastSeen)
    sub.textContent = subText
    sub.classList.toggle('typing', typing.length > 0)
    head.classList.toggle('typing', typing.length > 0)
  }

  /* ============================== messages ============================== */
  function tickLevel(id) {
    const chat = state.chat
    if (!chat) return 'sent'
    if (chat.type === 'dm') {
      const peer = chat.members.find((m) => m.id !== state.me.id)
      if (!peer) return 'sent'
      if ((peer.lastRead || 0) >= id) return 'read'
      if ((peer.lastDelivered || 0) >= id) return 'delivered'
      return 'sent'
    }
    const others = chat.members.filter((m) => m.id !== state.me.id)
    if (!others.length) return 'sent'
    if (others.every((m) => (m.lastRead || 0) >= id)) return 'read'
    if (others.every((m) => (m.lastDelivered || 0) >= id)) return 'delivered'
    return 'sent'
  }

  function tickEl(level) {
    const label = level === 'read' ? 'Letto' : level === 'delivered' ? 'Consegnato' : 'Inviato'
    return el('span', { class: `ticks ${level === 'read' ? 'read' : ''}`, 'aria-label': label, title: label },
      icon(level === 'sent' ? 'check' : 'done-all'))
  }

  function messagesSignature() {
    const chat = state.chat
    if (!chat) return 'none'
    const m = chat.messages
    const last = m[m.length - 1]
    const reacts = chat.reactions.length
    const reads = chat.members.map((x) => `${x.id}:${x.lastRead || 0}:${x.lastDelivered || 0}`).join(',')
    return [
      chat.id, m.length, last ? `${last.id}:${last.body.length}:${last.deleted ? 1 : 0}:${last.image ? 1 : 0}:${last.replyTo || 0}` : '',
      reacts, reads, chat.me.lastRead || 0, document.documentElement.dataset.theme, nameLight(),
      m.map((x) => (x.deleted ? 'd' : x.body.length)).join('.').length,
    ].join('|')
  }

  function nearBottom() {
    const box = $('#messages')
    return box.scrollHeight - box.scrollTop - box.clientHeight < 140
  }

  function scrollToBottom(instant) {
    const box = $('#messages')
    box.scrollTo({ top: box.scrollHeight, behavior: instant ? 'auto' : 'smooth' })
    state.awayCount = 0
    updateScrollButton()
  }

  function updateScrollButton() {
    const away = !nearBottom() && (state.chat?.messages.length || 0) > 0
    const btn = $('#scroll-bottom')
    btn.hidden = !away
    const count = state.awayCount || 0
    const badge = $('#scroll-bottom-badge')
    badge.hidden = !count
    badge.textContent = count > 99 ? '99+' : String(count)
  }

  function renderMessages(force) {
    const chat = state.chat
    const inner = $('#msgs-inner')
    if (!chat) { inner.replaceChildren(); state.msgSig = 'none'; updateScrollButton(); return }
    const sig = messagesSignature()
    if (!force && sig === state.msgSig) { updateScrollButton(); return }

    const box = $('#messages')
    const wasAtBottom = nearBottom() || state.msgSig === '' || state.msgSig === 'none'
    const prevTop = box.scrollTop
    const firstPaint = state.msgSig === '' || state.msgSig === 'none'
    state.msgSig = sig

    const frag = document.createDocumentFragment()
    const msgs = chat.messages
    const isGroup = chat.type === 'group'
    let lastDay = ''

    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i]
      const dk = dayKey(m.createdAt)
      if (dk !== lastDay) {
        lastDay = dk
        frag.append(el('div', { class: 'date-sep', role: 'separator' }, dayLabel(m.createdAt)))
      }
      frag.append(messageEl(m, msgs[i - 1], msgs[i + 1], isGroup))
    }
    if (!msgs.length) {
      frag.append(el('div', { class: 'chat-empty' },
        el('span', { class: 'chat-empty-icon' }, icon('lock')),
        el('span', { class: 'chat-empty-title' }, 'Nessun messaggio qui'),
        el('span', { class: 'chat-empty-text' }, chat.type === 'group'
          ? 'Scrivi il primo messaggio del gruppo.'
          : 'Scrivi un messaggio per iniziare la conversazione. I messaggi sono protetti da una sessione personale con @tag.')))
    }
    inner.replaceChildren(frag)

    const nowAtBottom = wasAtBottom
    if (firstPaint || nowAtBottom) {
      box.scrollTop = box.scrollHeight
      state.awayCount = 0
    } else {
      box.scrollTop = prevTop
    }
    $('#chat-empty') // no-op
    updateScrollButton()
  }

  function messageEl(m, prev, next, isGroup) {
    const mine = m.senderId === state.me.id
    const forceFirst = m.deleted ? messageDeleted(m, prev, isGroup) : null
    if (forceFirst) return forceFirst

    const first = !prev || prev.senderId !== m.senderId || m.createdAt - prev.createdAt > 600000
    const tail = !next || next.senderId !== m.senderId || next.createdAt - m.createdAt > 600000
    const reactions = state.chat.reactions.filter((r) => r.messageId === m.id)

    const bubble = el('div', { class: 'bubble' })

    // reply quote
    if (m.reply) {
      const q = m.reply
      const qName = q.senderTag === state.me.tag ? 'Tu' : q.senderName
      const qhue = hueOf(q.senderTag)
      const qText = q.deleted ? 'Messaggio eliminato' : (q.body || '')
      const qInner = el('span', { class: `quote-text${q.deleted ? ' deleted' : ''}` })
      if (!q.deleted && q.hasImage) qInner.append(icon('image'))
      qInner.append(el('span', { class: 'qt', text: q.deleted ? 'Messaggio eliminato' : (qText || 'Foto') }))
      bubble.append(el('button', {
        type: 'button', class: 'quote', style: `--qh:${qhue}`, title: 'Vai al messaggio originale',
        onclick: () => jumpToMessage(m.replyTo),
      },
      el('span', { class: 'quote-bar' }),
      el('span', { class: 'quote-body' },
        el('span', { class: 'quote-name', text: qName }),
        qInner)))
    }

    if (m.image) {
      const img = el('img', { src: m.image, alt: 'Foto', loading: 'lazy', decoding: 'async' })
      img.addEventListener('click', () => openLightbox(m.image), { once: false })
      bubble.append(el('figure', { class: 'msg-img' }, img))
    }

    if (m.body) {
      const textWrap = el('span', { class: 'text' })
      linkify(m.body, textWrap)
      bubble.append(textWrap)
    }

    const meta = el('span', { class: 'meta' },
      el('span', { class: 'time', text: timeOf(m.createdAt) }),
      mine ? tickEl(tickLevel(m.id)) : null)
    bubble.append(meta)

    if (isGroup && !mine && first) {
      bubble.insertBefore(el('span', { class: 'sender-name', style: `--qh:${hueOf(m.sender.tag)}`, text: m.sender.tag === 'whatsapp' ? 'WhatsApp' : m.sender.name }), bubble.firstChild)
    }

    const cls = ['msg', mine ? 'out' : 'in', first ? 'first' : '', tail ? 'tail' : '', m.image ? 'has-image' : '', (m.image && !m.body) ? 'caption-only-img' : '',
      reactions.length ? 'has-reactions' : '', m._pending ? 'pending' : ''].filter(Boolean).join(' ')

    const wrap = el('div', { class: cls, dataset: { id: String(m.id), mid: String(m.id) } })
    wrap.append(bubble)

    if (!m.deleted) {
      const menuBtn = el('button', {
        type: 'button', class: 'msg-menu-btn', 'aria-label': 'Azioni messaggio', title: 'Azioni messaggio',
        onclick: (e) => { e.stopPropagation(); openMessageMenu(m, menuBtn) },
      }, icon('more'))
      wrap.append(menuBtn)
    }

    if (reactions.length) wrap.append(reactionsEl(m, reactions))
    return wrap
  }

  function messageDeleted(m, prev, isGroup) {
    const first = !prev || prev.senderId !== m.senderId || m.createdAt - prev.createdAt > 600000
    const mine = m.senderId === state.me.id
    const cls = ['msg', mine ? 'out' : 'in', first ? 'first' : '', 'tail', 'deleted'].filter(Boolean).join(' ')
    const bubble = el('div', { class: 'bubble' },
      el('span', { class: 'deleted-text' }, icon('lock'), el('span', { text: 'Questo messaggio è stato eliminato' })),
      el('span', { class: 'meta' }, el('span', { class: 'time', text: timeOf(m.createdAt) })))
    const wrap = el('div', { class: cls, dataset: { id: String(m.id), mid: String(m.id) } })
    wrap.append(bubble)
    const reactions = state.chat.reactions.filter((r) => r.messageId === m.id)
    if (reactions.length) wrap.append(reactionsEl(m, reactions))
    return wrap
  }

  function reactionsEl(m, reactions) {
    const groups = new Map()
    for (const r of reactions) {
      const g = groups.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false }
      g.count++
      if (r.userId === state.me.id) g.mine = true
      groups.set(r.emoji, g)
    }
    const row = el('div', { class: 'reactions-row' })
    for (const g of groups.values()) {
      row.append(el('button', {
        type: 'button', class: `reaction-pill${g.mine ? ' mine' : ''}`, title: g.mine ? 'Rimuovi la tua reazione' : 'Aggiungi la tua reazione',
        onclick: (e) => { e.stopPropagation(); toggleReaction(m.id, g.mine ? '' : g.emoji) },
      }, el('span', { class: 're', text: g.emoji }), g.count > 1 ? el('span', { class: 'rc', text: String(g.count) }) : null))
    }
    return row
  }

  function jumpToMessage(id) {
    if (!id) return
    const node = $(`#msgs-inner .msg[data-id="${id}"]`)
    if (!node) { toast('Il messaggio originale non è tra quelli caricati.'); return }
    node.scrollIntoView({ behavior: 'smooth', block: 'center' })
    node.classList.remove('flash')
    void node.offsetWidth
    node.classList.add('flash')
    setTimeout(() => node.classList.remove('flash'), 1300)
  }

  function openLightbox(src) {
    $('#lightbox-img').src = src
    $('#lightbox').hidden = false
  }

  /* ---------- mark read ---------- */
  let readingFor = 0
  function markReadIfVisible() {
    const chat = state.chat
    if (!chat || chat.id !== state.activeId) return
    if (document.hidden || !document.hasFocus()) return
    if (!chat.maxId || chat.maxId <= (chat.me.lastRead || 0)) return
    const target = chat.maxId
    chat.me.lastRead = target
    chat.me.lastDelivered = Math.max(chat.me.lastDelivered || 0, target)
    const row = state.chats.find((c) => c.id === chat.id)
    if (row) { row.unread = 0; row.lastRead = target }
    renderChats()
    renderMessages()
    if (readingFor === target) return
    readingFor = target
    api(`/api/chats/${chat.id}/read`, { method: 'POST', body: { messageId: target } })
      .then(() => kickSync())
      .catch(() => { readingFor = 0 })
  }

  /* ============================== composer ============================== */
  const input = $('#message-input')
  let typingSentAt = 0

  function autoGrow() {
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`
  }
  function updateSendIcon() {
    const has = input.value.trim().length > 0 || !!state.pendingImage
    const btn = $('#send-btn')
    btn.replaceChildren(icon(has ? 'send' : 'mic'))
    btn.setAttribute('aria-label', has ? 'Invia messaggio' : 'Messaggio vocale non disponibile')
  }

  function sendTyping() {
    const chat = state.chat
    if (!chat) return
    const t = Date.now()
    if (t - typingSentAt < 2200) return
    typingSentAt = t
    api(`/api/chats/${chat.id}/typing`, { method: 'POST', body: {} }).catch(() => {})
  }

  input.addEventListener('input', () => { autoGrow(); updateSendIcon(); if (input.value.trim()) sendTyping() })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage() }
    if (e.key === 'Escape') { clearReply(); closeEmoji() }
  })
  $('#send-btn').addEventListener('click', () => {
    if (input.value.trim() || state.pendingImage) sendMessage()
    else toast('I messaggi vocali non sono disponibili in questa versione: scrivi un testo o invia una foto.')
  })

  async function sendMessage() {
    const chat = state.chat
    if (!chat) return
    const body = input.value.trim()
    const image = state.pendingImage
    if (!body && !image) return
    const replyTo = state.reply?.id || null
    const tempId = -Date.now()
    const optimistic = {
      id: tempId, senderId: state.me.id, body, image, replyTo, createdAt: Date.now(), deleted: false,
      sender: { name: state.me.name, tag: state.me.tag },
      reply: state.reply ? { ...state.reply } : null, _pending: true,
    }
    chat.messages.push(optimistic)
    input.value = ''
    autoGrow()
    clearReply()
    clearPendingImage()
    updateSendIcon()
    state.msgSig = ''
    renderMessages(true)
    scrollToBottom(true)
    const sentChatId = chat.id
    try {
      const res = await api(`/api/chats/${sentChatId}/messages`, { method: 'POST', body: { body, image, replyTo } })
      optimistic._pending = false
      optimistic.id = res.id
      optimistic.createdAt = res.createdAt || optimistic.createdAt
      if (state.chat && state.chat.id === sentChatId) state.chat.messages.sort((a, b) => a.id - b.id)
      state.msgSig = ''
      kickSync()
    } catch (err) {
      const i = chat.messages.indexOf(optimistic)
      if (i >= 0) chat.messages.splice(i, 1)
      state.msgSig = ''
      renderMessages(true)
      if (!input.value) { input.value = body; autoGrow(); updateSendIcon() }
      toast(err.message || 'Invio non riuscito.')
    }
  }

  /* ---------- reply ---------- */
  function startReply(m) {
    const mine = m.senderId === state.me.id
    state.reply = {
      id: m.id, senderTag: m.sender.tag, name: mine ? 'Tu' : m.sender.name,
      body: m.body || '', hasImage: !!m.image, deleted: !!m.deleted,
    }
    $('#reply-name').textContent = state.reply.name
    $('#reply-snippet').textContent = m.deleted ? 'Messaggio eliminato' : (m.body || 'Foto')
    $('#reply-bar').style.setProperty('--qh', hueOf(m.sender.tag))
    $('#reply-bar').hidden = false
    if (!isMobile()) input.focus({ preventScroll: true })
  }
  function clearReply() {
    state.reply = null
    const bar = $('#reply-bar')
    if (bar) bar.hidden = true
  }
  $('#reply-close').addEventListener('click', clearReply)

  /* ---------- image ---------- */
  $('#attach-btn').addEventListener('click', () => $('#image-input').click())
  $('#image-input').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    if (!/^image\//.test(file.type)) return toast('Scegli un file immagine.')
    try {
      state.pendingImage = await shrinkImage(file)
      $('#pending-image-preview').src = state.pendingImage
      $('#pending-image').hidden = false
      updateSendIcon()
      if (!isMobile()) input.focus({ preventScroll: true })
    } catch (err) { toast(err.message || 'Immagine non valida.') }
  })
  function clearPendingImage() {
    state.pendingImage = null
    const p = $('#pending-image')
    if (p) p.hidden = true
    const prev = $('#pending-image-preview')
    if (prev) prev.removeAttribute('src')
  }
  $('#pending-image-remove').addEventListener('click', () => { clearPendingImage(); updateSendIcon() })

  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      if (file.size > 12 * 1024 * 1024) return reject(new Error('Immagine troppo grande (massimo 12 MB).'))
      const url = URL.createObjectURL(file)
      const img = new Image()
      img.onload = () => {
        try {
          const max = 1280
          let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height
          const scale = Math.min(1, max / Math.max(w, h))
          w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale))
          const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h
          canvas.getContext('2d').drawImage(img, 0, 0, w, h)
          let q = 0.84, out = canvas.toDataURL('image/jpeg', q)
          while (out.length > 780000 && q > 0.42) { q -= 0.1; out = canvas.toDataURL('image/jpeg', q) }
          while (out.length > 780000 && Math.max(w, h) > 480) {
            w = Math.round(w * 0.8); h = Math.round(h * 0.8)
            canvas.width = w; canvas.height = h
            canvas.getContext('2d').drawImage(img, 0, 0, w, h)
            out = canvas.toDataURL('image/jpeg', q)
          }
          URL.revokeObjectURL(url)
          if (out.length > 860000) return reject(new Error('Immagine troppo pesante: provane una più piccola.'))
          resolve(out)
        } catch { URL.revokeObjectURL(url); reject(new Error('Impossibile leggere questa immagine.')) }
      }
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Impossibile leggere questa immagine.')) }
      img.src = url
    })
  }

  /* ---------- emoji ---------- */
  const EMOJI = {
    'Faccine': '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😜 🤪 🤗 🤔 🤨 😐 😴 😪 😢 😭 😤 😡 🥺 😳 🤯 😬 🙄 😎 🤩 🥳 😱 🤗 🤫 🤭 😏 😒 🙃 😌 😔 🤤 🥱 😷 🤒 🤕 🤢 🤮 🥶 🥵 🤠 🥸 😈 👻 💀 👽 🤖 🎃 😺 😹 😻 🙀 😿 😾',
    'Gestii': '👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 🦾 🖕 ✨ 🔥 💯 🎉 🎊 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ☮️ ✌️ 🆗 🆒 🆕 🆙 🆘 ⚠️ 🚫 ✅ ❌ ❓ ❗ ‼️ 💤 💢 💥 💦 💨 🕳️ 💬 🗯️ 💭',
    'Persone': '👶 🧒 👦 👧 🧑 👨 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷 👮 🕵️ 💂 👷 🤴 👸 👳 👲 🧕 🧔 👱 👰 🤵 👸 🥷 🎅 🦸 🦹 🧙 🧚 🧜 🧝 🧞 🧟 💃 🕺 👯 🧖 🧗 🏃 🚶 🏋️ 🚴 🚵 🤸 🤼 🤽 🤾 🤹 🧘 👭 👫 👬 💏 💑',
    'Animali': '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐒 🐔 🐧 🐦 🐤 🐣 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🕷️ 🕸️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🐘 🦏 🐪 🐫 🦒 🦘 🐃 🐂 🐄 🐎 🐖 🐏 🐑 🐐 🦌 🐕 🐩 🐈 🐓 🦃 🕊️ 🐇 🐁 🐀 🐿️ 🐾 🐉',
    'Cibo': '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🌽 🥕 🧄 🧅 🥔 🍠 🥐 🥯 🥖 🥨 🧇 🥞 🧈 🍳 🥚 🧀 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🥙 🧆 🌮 🌯 🥗 🥘 🥫 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 ☕ 🍵 🧃 🥤 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️',
    'Attività': '⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🎱 🏓 🏸 🥅 ⛳ 🏹 🎣 🤿 🥊 🥋 🎽 🛹 🛷 ⛸️ 🥌 🎿 ⛷️ 🏂 🏋️ 🤼 🤸 ⛹️ 🤺 🤾 🏌️ 🏇 🧘 🏄 🏊 🤽 🚣 🧗 🚵 🚴 🏆 🥇 🥈 🥉 🏅 🎖️ 🏵️ 🎗️ 🎫 🎟️ 🎪 🤹 🎭 🩰 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🪕 🎻 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩',
    'Viaggi': '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🚚 🚛 🚜 🛴 🚲 🛵 🏍️ 🛺 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ ⛽ 🚧 🚦 🚥 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲ ⛱️ 🏖️ 🏝️ 🏜️ 🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺ 🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪ 🕌 🕍 🛕 🕋 ⛩️ 🌁 🌃 🌄 🌅 🌆 🌇 🌉 ♨️ 🎠 🌍 🌎 🌏 🌐 🧭 🧱 🏗️',
    'Oggetti': '⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 🖲️ 🕹️ 🗜️ 💽 💾 💿 📀 📼 📷 📸 📹 🎥 📽️ 🎞️ 📞 ☎️ 📟 📠 📺 📻 🎙️ 🎚️ 🎛️ ⏱️ ⏲️ ⏰ 🕰️ ⌛ ⏳ 📡 🔋 🔌 💡 🔦 🕯️ 🪔 🧯 🛢️ 💸 💵 💰 💳 💎 ⚖️ 🧰 🔧 🔨 ⚒️ 🛠️ ⛏️ 🔩 ⚙️ 🧱 ⛓️ 🧲 🔫 💣 🧨 🪓 🔪 🗡️ ⚔️ 🛡️ 🚬 ⚰️ 🏺 🔮 📿 🧿 💈 ⚗️ 🔭 🔬 🕳️ 💊 💉 🩸 🧬 🦠 🧫 🧪 🌡️ 🧹 🧺 🧻 🚽 🚰 🚿 🛁 🛀 🧼 🪒 🧽 🧴 🛎️ 🔑 🗝️ 🚪 🪑 🛋️ 🛏️ 🛌 🧸 🖼️ 🛍️ 🛒 🎁 🎈 🎏 🎀 🎊 🎉 🎎 🏮 🎐 🧧 ✉️ 📩 📨 📧 💌 📥 📤 📦 🏷️ 📪 📫 📬 📭 📮 📯 📜 📃 📄 📑 📊 📈 📉 🗒️ 🗓️ 📆 📇 📋 📁 📂 🗂️ 🗞️ 📰 📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🧷 🔗 📎 🖇️ 📐 📏 📌 📍 🚩 🏳️ 🏴️ 🏁 🔒 🔓 🔏 🔐',
  }
  const QUICK_REACTS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

  function closeEmoji() {
    const p = $('#emoji-panel')
    if (!p || p.hidden) return
    p.hidden = true
    $('#emoji-btn').setAttribute('aria-expanded', 'false')
  }
  function toggleEmoji() {
    const p = $('#emoji-panel')
    if (!p.hidden) return closeEmoji()
    if (!p.childElementCount) {
      const frag = document.createDocumentFragment()
      for (const [cat, emojis] of Object.entries(EMOJI)) {
        frag.append(el('div', { class: 'emoji-cat' }, cat))
        for (const em of emojis.split(' ').filter(Boolean)) {
          frag.append(el('button', { type: 'button', class: 'emoji', 'aria-label': em, onclick: () => insertAtCursor(em) }, em))
        }
      }
      p.append(frag)
    }
    p.hidden = false
    $('#emoji-btn').setAttribute('aria-expanded', 'true')
  }
  function insertAtCursor(text) {
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? input.value.length
    input.value = input.value.slice(0, start) + text + input.value.slice(end)
    const pos = start + text.length
    input.setSelectionRange(pos, pos)
    autoGrow(); updateSendIcon(); sendTyping()
    if (!isMobile()) input.focus({ preventScroll: true })
  }
  $('#emoji-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleEmoji() })

  /* ============================== message menu ============================== */
  let flyout = null
  function closeFlyout() { if (flyout) { flyout.remove(); flyout = null } }
  function closeAllPopups() { closeFlyout(); closeEmoji(); const m = $('#main-menu'); if (m) m.hidden = true }

  function openMessageMenu(m, anchor) {
    const wasOpen = flyout && flyout.dataset.mid === String(m.id)
    closeAllPopups()
    if (wasOpen) return
    const mine = m.senderId === state.me.id
    const menu = el('div', { class: 'flyout', role: 'menu', dataset: { mid: String(m.id) } })
    const reactRow = el('div', { class: 'react-row' })
    for (const em of QUICK_REACTS) {
      reactRow.append(el('button', {
        type: 'button', title: `Reagisci con ${em}`, 'aria-label': `Reagisci con ${em}`,
        onclick: () => { closeFlyout(); toggleReaction(m.id, em) },
      }, em))
    }
    menu.append(reactRow)
    menu.append(el('button', { type: 'button', class: 'fly-item', role: 'menuitem', onclick: () => { closeFlyout(); startReply(m) } }, icon('reply'), 'Rispondi'))
    if (m.body) menu.append(el('button', { type: 'button', class: 'fly-item', role: 'menuitem', onclick: () => { closeFlyout(); copyText(m.body) } }, icon('copy'), 'Copia testo'))
    if (mine) menu.append(el('button', { type: 'button', class: 'fly-item danger', role: 'menuitem', onclick: () => { closeFlyout(); deleteMessage(m) } }, icon('delete'), 'Elimina messaggio'))
    document.body.append(menu)
    flyout = menu
    const r = anchor.getBoundingClientRect()
    const mw = menu.offsetWidth, mh = menu.offsetHeight
    let left = Math.min(window.innerWidth - mw - 8, Math.max(8, r.right - mw + 12))
    let top = r.bottom + 6
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6)
    menu.style.left = `${left}px`
    menu.style.top = `${top}px`
    const first = menu.querySelector('button')
    if (first) first.focus({ preventScroll: true })
  }

  async function toggleReaction(messageId, emoji) {
    const chat = state.chat
    if (!chat) return
    const idx = chat.reactions.findIndex((r) => r.messageId === messageId && r.userId === state.me.id)
    if (emoji === '') { if (idx >= 0) chat.reactions.splice(idx, 1) }
    else if (idx >= 0) chat.reactions[idx].emoji = emoji
    else chat.reactions.push({ messageId, userId: state.me.id, emoji })
    state.msgSig = ''
    renderMessages()
    try { await api(`/api/messages/${messageId}/reactions`, { method: 'POST', body: { emoji } }); kickSync() }
    catch (err) { toast(err.message || 'Reazione non salvata.'); state.msgSig = ''; kickSync() }
  }

  async function deleteMessage(m) {
    const chat = state.chat
    if (!chat || m.senderId !== state.me.id) return
    const before = { ...m }
    m.deleted = true; m.body = ''; m.image = null; m.replyTo = null
    state.msgSig = ''
    renderMessages()
    try { await api(`/api/messages/${m.id}`, { method: 'DELETE' }); kickSync() }
    catch (err) { Object.assign(m, before); state.msgSig = ''; renderMessages(); toast(err.message || 'Eliminazione non riuscita.') }
  }

  function copyText(text) {
    const done = () => toast('Testo copiato negli appunti.')
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => toast('Copia non disponibile.'))
    else {
      const ta = el('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = text
      document.body.append(ta); ta.select()
      try { document.execCommand('copy'); done() } catch { toast('Copia non disponibile.') }
      ta.remove()
    }
  }

  /* ============================== modals ============================== */
  let modalEl = null
  function closeModal() { if (modalEl) { modalEl.remove(); modalEl = null } }
  function openModal({ title, body, foot, wide }) {
    closeModal()
    const closeBtn = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Chiudi', onclick: () => closeCurrentModal() }, icon('close'))
    const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('header', { class: 'modal-head' }, el('h2', { class: 'modal-title' }, title), closeBtn),
      el('div', { class: 'modal-body' }, body),
      foot ? el('footer', { class: 'modal-foot' }, foot) : null)
    const backdrop = el('div', { class: 'modal-backdrop', onmousedown: (e) => { if (e.target === backdrop) closeCurrentModal() } }, modal)
    modalEl = backdrop
    $('#modal-root').append(backdrop)
    if (wide) modal.style.width = 'min(480px, 100%)'
    const focusable = modal.querySelector('input, textarea, button.btn-primary, button')
    if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 40)
    return modal
  }
  let modalDirtyCheck = null
  function closeCurrentModal() {
    if (modalDirtyCheck && modalDirtyCheck()) return
    closeModal(); modalDirtyCheck = null
  }

  let searchTimer = null, searchAbort = null
  async function searchUsers(q, listNode, noteNode) {
    if (searchAbort) searchAbort.abort()
    searchAbort = new AbortController()
    try {
      const data = await api(`/api/users?q=${encodeURIComponent(q)}`, { signal: searchAbort.signal })
      listNode.replaceChildren(...data.users.map((u) => userRow(u, { onclick: () => pickUser(u) })))
      if (noteNode) {
        noteNode.textContent = data.users.length
          ? (q ? `Risultati per “${q}”` : 'Persone su questo server')
          : `Nessun utente trovato per “${q}”. Controlla il @tag con il tuo amico.`
      }
    } catch (err) { if (err.name !== 'AbortError') { listNode.replaceChildren(); if (noteNode) noteNode.textContent = 'Ricerca non disponibile.' } }
  }

  function userRow(u, { onclick, right } = {}) {
    const av = el('span', { class: 'avatar avatar-40' })
    paintAvatar(av, { name: u.name, tag: u.tag, kind: u.tag === 'whatsapp' ? 'official' : 'dm' })
    return el('button', { type: 'button', class: 'user-row', dataset: { id: String(u.id), tag: u.tag }, onclick },
      av,
      el('span', { class: 'user-meta' },
        el('span', { class: 'user-name', text: u.name }),
        el('span', { class: 'user-tag', text: `@${u.tag}` }),
        el('span', { class: 'user-about', text: u.about || 'Disponibile' })),
      right || null)
  }

  let pickUser = () => {}
  let pickedForGroup = () => {}
  let groupSelection = new Map()

  /* ---------- new chat modal ---------- */
  function openNewChat(prefill = '') {
    closeAllPopups()
    const searchInput = el('input', { type: 'search', placeholder: 'Cerca per @tag o nome', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Cerca per @tag o nome', maxlength: '30' })
    const wrap = el('div', { class: 'input-wrap' }, el('span', { class: 'input-prefix' }, '@'), searchInput)
    const note = el('p', { class: 'search-results-note' }, 'Scrivi un @tag completo, ad esempio mario.rossi')
    const list = el('div', { class: 'user-list' })
    const existing = el('button', { type: 'button', class: 'btn btn-primary btn-block', disabled: true }, 'Apri chat')
    let chosen = null

    pickUser = (u) => {
      chosen = u
      openChatWithTag(u.tag)
    }
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer)
      searchTimer = setTimeout(() => searchUsers(searchInput.value, list, note), 180)
    })
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      const first = list.querySelector('.user-row')
      const exactTag = searchInput.value.trim().toLowerCase().replace(/^@+/, '')
      if (exactTag.length >= 3) { openChatWithTag(exactTag); return }
      if (first) first.click()
    })
    void existing
    openModal({
      title: 'Nuova chat',
      body: [el('p', { class: 'modal-note' }, 'Cerca una persona con il suo ', el('b', {}, '@tag'), ' univoco. Non servono numeri di telefono.'), wrap, note, list],
      wide: true,
    })
    modalEl.querySelector('.modal').style.width = 'min(460px, 100%)'
    searchInput.value = prefill
    searchUsers(prefill, list, note)
    setTimeout(() => { searchInput.focus({ preventScroll: true }); searchInput.select() }, 60)
  }

  async function openChatWithTag(tag) {
    tag = String(tag || '').trim().toLowerCase().replace(/^@+/, '')
    if (!tag) return toast('Inserisci un @tag.')
    if (tag === state.me.tag) return toast('Quello è il tuo @tag: scegli un’altra persona.')
    try {
      const data = await api('/api/chats/dm', { method: 'POST', body: { tag } })
      closeModal(); modalDirtyCheck = null
      const known = state.chats.some((c) => c.id === data.chatId)
      if (!known) {
        state.chats.unshift({ id: data.chatId, type: 'dm', name: 'Nuova chat', peer: { tag, name: '…', about: '', lastSeen: 0 }, unread: 0, lastMessage: null, memberCount: 2, notReadCount: 0, notDeliveredCount: 0, peerRead: 0, peerDelivered: 0, createdAt: Date.now() })
        renderChats()
      }
      openChat(data.chatId)
      kickSync()
    } catch (err) { toast(err.message || 'Chat non trovata.') }
  }

  /* ---------- new group modal ---------- */
  function openNewGroup() {
    closeAllPopups()
    groupSelection = new Map()
    const nameInput = el('input', { type: 'text', placeholder: 'Nome del gruppo', maxlength: '60', 'aria-label': 'Nome del gruppo' })
    const nameWrap = el('div', { class: 'input-wrap' }, nameInput)
    const chips = el('div', { class: 'chips' })
    const searchInput = el('input', { type: 'search', placeholder: 'Aggiungi persone con il loro @tag', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Cerca partecipanti', maxlength: '30' })
    const searchWrap = el('div', { class: 'input-wrap' }, el('span', { class: 'input-prefix' }, '@'), searchInput)
    const list = el('div', { class: 'user-list' })
    const note = el('p', { class: 'search-results-note' }, '')
    const createBtn = el('button', { type: 'button', class: 'btn btn-primary', disabled: true }, 'Crea gruppo')

    const refresh = () => {
      chips.replaceChildren(...[...groupSelection.values()].map((u) =>
        el('span', { class: 'chip' }, el('span', {}, `${u.name} · @${u.tag}`),
          el('button', { type: 'button', 'aria-label': `Rimuovi ${u.name}`, onclick: () => { groupSelection.delete(u.id); refresh(); redraw() } }, icon('close')))))
      chips.hidden = groupSelection.size === 0
      createBtn.disabled = groupSelection.size === 0 || !nameInput.value.trim()
    }
    let current = []
    const redraw = () => {
      list.replaceChildren(...current.map((u) => userRow(u, {
        onclick: () => {
          if (groupSelection.has(u.id)) groupSelection.delete(u.id); else groupSelection.set(u.id, u)
          refresh(); redraw()
        },
        right: el('span', { class: `pick${groupSelection.has(u.id) ? ' selected' : ''}` }, icon('check')),
      })))
    }
    pickedForGroup = (u) => { groupSelection.set(u.id, u); refresh(); redraw() }
    nameInput.addEventListener('input', refresh)
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer)
      searchTimer = setTimeout(async () => {
        if (searchAbort) searchAbort.abort()
        searchAbort = new AbortController()
        try {
          const data = await api(`/api/users?q=${encodeURIComponent(searchInput.value)}`, { signal: searchAbort.signal })
          current = data.users
          note.textContent = current.length ? '' : `Nessun utente trovato per “${searchInput.value.trim()}”.`
          redraw()
        } catch (err) { if (err.name !== 'AbortError') note.textContent = 'Ricerca non disponibile.' }
      }, 180)
    })
    createBtn.addEventListener('click', async () => {
      const name = nameInput.value.trim()
      if (!name) { toast('Dai un nome al gruppo.'); return }
      if (!groupSelection.size) { toast('Aggiungi almeno un partecipante.'); return }
      createBtn.disabled = true; createBtn.textContent = 'Creazione…'
      try {
        const res = await api('/api/chats/group', { method: 'POST', body: { name, memberIds: [...groupSelection.keys()] } })
        closeModal(); modalDirtyCheck = null
        groupSelection = new Map()
        await syncOnce()
        openChat(res.chatId)
        toast('Gruppo creato.')
      } catch (err) { toast(err.message || 'Creazione non riuscita.'); createBtn.disabled = false; createBtn.textContent = 'Crea gruppo' }
    })

    openModal({
      title: 'Nuovo gruppo',
      body: [
        el('p', { class: 'modal-note' }, 'Scegli un nome e aggiungi i partecipanti tramite il loro ', el('b', {}, '@tag'), '.'),
        nameWrap, chips, el('hr', { class: 'modal-divider' }), searchWrap, note, list,
      ],
      foot: [createBtn],
      wide: true,
    })
    refresh(); searchUsers('', list, note)
    setTimeout(() => nameInput.focus({ preventScroll: true }), 60)
  }

  /* ---------- profile modal ---------- */
  function openProfile() {
    closeAllPopups()
    const av = el('span', { class: 'avatar avatar-120' }); paintAvatar(av, state.me)
    const tagInput = el('input', { type: 'text', value: `@${state.me.tag}`, readonly: true, 'aria-label': 'Il tuo @tag' })
    const nameInput = el('input', { type: 'text', value: state.me.name, maxlength: '40', 'aria-label': 'Nome' })
    const aboutInput = el('input', { type: 'text', value: state.me.about || '', maxlength: '140', placeholder: 'Disponibile', 'aria-label': 'Info' })
    const errBox = el('p', { class: 'form-error', hidden: true })
    const saveBtn = el('button', { type: 'button', class: 'btn btn-primary' }, 'Salva modifiche')
    saveBtn.addEventListener('click', async () => {
      const name = nameInput.value.trim()
      if (!name) { errBox.textContent = 'Il nome non può essere vuoto.'; errBox.hidden = false; return }
      saveBtn.disabled = true
      try {
        const data = await api('/api/me', { method: 'PUT', body: { name, about: aboutInput.value.trim() } })
        state.me = data.user
        paintAvatar($('#me-avatar'), state.me)
        $('#me-avatar').title = `${state.me.name} · @${state.me.tag}`
        state.msgSig = ''
        closeModal(); modalDirtyCheck = null
        toast('Profilo aggiornato.')
        kickSync()
      } catch (err) { errBox.textContent = err.message; errBox.hidden = false; saveBtn.disabled = false }
    })
    openModal({
      title: 'Profilo',
      body: [
        el('div', { class: 'profile-head' }, av),
        el('label', { class: 'field' }, el('span', {}, 'Il tuo @tag univoco (non modificabile)'),
          el('div', { class: 'tag-row' }, el('div', { class: 'input-wrap' }, el('span', { class: 'input-prefix' }, '@'), tagInput),
            el('button', { type: 'button', class: 'copy-btn', title: 'Copia @tag', 'aria-label': 'Copia @tag', onclick: () => copyText(`@${state.me.tag}`) }, icon('copy')))),
        el('p', { class: 'modal-note' }, ' Comunica il tuo @tag alle persone con cui vuoi chattare: ti troveranno cercandolo.'),
        el('label', { class: 'field' }, el('span', {}, 'Nome'), el('div', { class: 'input-wrap' }, nameInput)),
        el('label', { class: 'field' }, el('span', {}, 'Info'), el('div', { class: 'input-wrap' }, aboutInput)),
        errBox,
      ],
      foot: [el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { closeModal(); modalDirtyCheck = null } }, 'Annulla'), saveBtn],
    })
    const tagField = tagInput.parentElement
    tagField.style.opacity = '0.85'
  }

  /* ---------- chat info ---------- */
  function openChatInfo() {
    const chat = state.chat, row = activeRow()
    if (!chat || !row) return
    closeAllPopups()
    if (chat.type === 'dm') {
      const peer = chat.members.find((m) => m.id !== state.me.id) || row.peer
      if (!peer) return
      const av = el('span', { class: 'avatar avatar-120' }); paintAvatar(av, { name: peer.name, tag: peer.tag, kind: peer.tag === 'whatsapp' ? 'official' : 'dm' })
      openModal({
        title: 'Info contatto',
        body: [
          el('div', { class: 'profile-head' }, av, el('p', { class: 'profile-name' }, peer.name), el('p', { class: 'profile-tag' }, `@${peer.tag}`)),
          el('hr', { class: 'modal-divider' }),
          el('label', { class: 'field' }, el('span', {}, 'Info'), el('p', { class: 'modal-note', style: { margin: 0, color: 'var(--text)' } }, peer.about || 'Disponibile')),
          el('label', { class: 'field' }, el('span', {}, 'Ultimo accesso'), el('p', { class: 'modal-note', style: { margin: 0, color: 'var(--text)' } }, peer.tag === 'whatsapp' ? 'Account ufficiale' : lastSeenLabel(peer.lastSeen))),
          el('div', { class: 'tag-row' },
            el('button', { type: 'button', class: 'btn btn-ghost btn-sm', style: { flex: '1' }, onclick: () => copyText(`@${peer.tag}`) }, icon('copy'), 'Copia @tag'),
            el('button', { type: 'button', class: 'btn btn-primary btn-sm', style: { flex: '1' }, onclick: () => { closeModal(); openNewChat(`@${peer.tag}`) } }, 'Nuova chat')),
        ],
      })
      return
    }
    const av = el('span', { class: 'avatar avatar-120' }); paintAvatar(av, { name: chat.name, tag: `g${chat.id}`, kind: 'group' })
    const members = chat.members.map((m) => userRow(m, {
      onclick: () => { closeModal(); openNewChat(`@${m.tag}`) },
      right: m.id === state.me.id ? el('span', { class: 'member-you' }, 'Tu') : null,
    }))
    const leaveBtn = el('button', {
      type: 'button', class: 'btn btn-outline-danger btn-sm', onclick: async () => {
        if (!window.confirm(`Vuoi uscire dal gruppo “${chat.name}”?`)) return
        try { await api(`/api/chats/${chat.id}/leave`, { method: 'POST', body: {} }); closeModal(); closeChat(); kickSync() }
        catch (err) { toast(err.message || 'Impossibile uscire dal gruppo.') }
      },
    }, icon('logout'), 'Esci dal gruppo')
    openModal({
      title: 'Info gruppo',
      body: [el('div', { class: 'group-head' }, av, el('h3', {}, chat.name), el('p', {}, `${chat.members.length} partecipant${chat.members.length === 1 ? 'e' : 'i'}`)),
        el('hr', { class: 'modal-divider' }),
        el('p', { class: 'section-label' }, 'Partecipanti'), el('div', { class: 'user-list' }, members)],
      foot: [leaveBtn],
    })
  }

  /* ---------- logout ---------- */
  async function logout() {
    closeAllPopups()
    if (!window.confirm('Vuoi uscire dal tuo account? Dovrai reinserire @tag e password per rientrare.')) return
    const token = state.token
    state.token = ''; stored.token = ''
    try { await fetch(API_BASE + '/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }) } catch { /* ignore */ }
    location.hash = ''
    location.reload()
  }

  /* ============================== global listeners ============================== */
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.flyout') && !e.target.closest('.msg-menu-btn')) closeFlyout()
    if (!e.target.closest('#emoji-panel') && !e.target.closest('#emoji-btn')) closeEmoji()
    const mm = $('#main-menu')
    if (mm && !mm.hidden && !e.target.closest('#main-menu') && !e.target.closest('#main-menu-btn')) mm.hidden = true
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#lightbox').hidden) { $('#lightbox').hidden = true; return }
      if (flyout) return closeFlyout()
      if (modalEl) return closeCurrentModal()
      if (!$('#emoji-panel').hidden) return closeEmoji()
    }
  })
  $('#lightbox').addEventListener('click', () => { $('#lightbox').hidden = true })
  $('#back-btn').addEventListener('click', backToList)
  $('#chat-peer').addEventListener('click', openChatInfo)
  $('#chat').addEventListener('click', (e) => {
    const b = e.target.closest('[data-call]')
    if (b) toast(b.dataset.call === 'video' ? 'Le videochiamate non sono disponibili in questa versione.' : 'Le chiamate vocali non sono disponibili in questa versione.')
  })
  $$('[data-action="new-chat"]').forEach((b) => b.addEventListener('click', () => openNewChat()))
  $$('[data-action="new-group"]').forEach((b) => b.addEventListener('click', () => openNewGroup()))
  $('#new-chat-btn').addEventListener('click', () => openNewChat())
  $('#new-group-btn').addEventListener('click', () => openNewGroup())
  $('#me-btn').addEventListener('click', openProfile)
  $('#main-menu-btn').addEventListener('click', (e) => { e.stopPropagation(); const m = $('#main-menu'); m.hidden = !m.hidden })
  $('#main-menu').addEventListener('click', (e) => {
    const item = e.target.closest('[data-menu]')
    if (!item) return
    $('#main-menu').hidden = true
    const action = item.dataset.menu
    if (action === 'profile') openProfile()
    else if (action === 'group') openNewGroup()
    else if (action === 'theme') toggleTheme()
    else if (action === 'logout') logout()
  })
  $('#search-input').addEventListener('input', (e) => { state.filter = e.target.value; renderChats() })
  $('#search-input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    const q = e.target.value.trim()
    if (!q) return
    const first = $('#chat-list .chat-item')
    if (q.startsWith('@')) { openChatWithTag(q); return }
    if (first) first.click()
  })
  const messagesBox = $('#messages')
  messagesBox.addEventListener('scroll', () => {
    const box = messagesBox
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 60) { state.awayCount = 0 }
    updateScrollButton()
  }, { passive: true })
  $('#scroll-bottom').addEventListener('click', () => { scrollToBottom(false); markReadIfVisible() })
  $('#messages').addEventListener('click', (e) => { if (e.target === messagesBox || e.target.id === 'msgs-inner') closeAllPopups() })

  $('#tab-login').addEventListener('click', () => showAuth('login'))
  $('#tab-register').addEventListener('click', () => showAuth('register'))
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => showAuth(b.dataset.goto)))
  $('#login-form').addEventListener('submit', submitLogin)
  $('#register-form').addEventListener('submit', submitRegister)
  $('#reg-tag').addEventListener('input', (e) => { const v = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, ''); if (v !== e.target.value) e.target.value = v })
  $('#login-tag').addEventListener('input', (e) => { const v = e.target.value.toLowerCase().replace(/[^a-z0-9._@]/g, ''); if (v !== e.target.value) e.target.value = v })

  window.addEventListener('hashchange', () => {
    if (!state.me) return
    const id = parseHash()
    if (id && id !== state.activeId) openChat(id, { fromHash: true })
    else if (!id && state.activeId) closeChat({ fromHash: true })
  })

  // keep "online" dot fresh even when the chat list is quiet
  setInterval(() => {
    if (!state.me) return
    const chat = state.chat
    const peer = chat?.members.find((m) => m.id !== state.me.id)
    const avWrap = $('#chat-avatar-wrap')
    if (peer && chat.type === 'dm') avWrap.classList.toggle('is-online', isOnline(peer.lastSeen))
    renderHeader()
    renderChats()
  }, 20000)

  /* ============================== boot ============================== */
  function boot() {
    applyTheme(stored.theme)
    updateSendIcon()
    if (!state.token) { showAuth('login'); return }
    api('/api/me', { silent401: true }).then((data) => {
      state.me = data.user
      enterApp()
    }).catch(() => {
      state.token = ''
      stored.token = ''
      showAuth('login')
    })
  }
  boot()
})()


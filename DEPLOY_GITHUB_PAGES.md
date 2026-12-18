# Pubblicare su GitHub Pages (frontend) + Cloudflare Workers (backend)

GitHub Pages ospita solo file statici: l'interfaccia (`public/`) va lì, mentre il backend
(`worker.js` + database D1) gira su Cloudflare Workers, che è gratuito per un uso personale.

```
┌────────────────────────────┐        HTTPS + CORS        ┌──────────────────────────────┐
│  GitHub Pages              │  ───────────────────────▶  │  Cloudflare Worker           │
│  https://utente.github.io/ │   /api/register, /api/sync │  /api/*  +  database D1 (DB) │
│  repo/  (cartella public/) │  ◀───────────────────────  │  dati: utenti, chat, messaggi│
└────────────────────────────┘        JSON + token        └──────────────────────────────┘
```

Il Worker serve anche l'interfaccia: l'URL `https://<worker>.workers.dev` è già l'app completa
funzionante. GitHub Pages è il frontend "pubblico"; il backend resta lo stesso.

---

## Metodo rapido (consigliato, funziona anche dal telefono)

Non serve il terminale e non serve scompattare lo ZIP: **lo fa il workflow GitHub Actions**
(`.github/workflows/pages.yml`).

### Cosa deve esserci nel repository
- `README.md` (qualsiasi contenuto)
- **lo ZIP del progetto scaricato da Freecode** (es. `freecode-73abba3e-….zip`) nella cartella principale,
  uno solo. Il workflow lo apre, prende `public/` per GitHub Pages e `worker.js` per il backend.
  In alternativa vanno bene anche i file già scompattati (`public/index.html`, `worker.js`, …).
- `.github/workflows/pages.yml` con il contenuto di questo progetto (vedi fondo della guida).
  Se manca: nel repository *Add file → Create new file*, nome `.github/workflows/pages.yml`, incolla il YAML e
  *Commit changes → Commit directly to the main branch*.

### Passaggi
1. **Attiva Pages**: Settings → Pages → Build and deployment → Source = **GitHub Actions**.
   Non premere *Configure* sui modelli suggeriti (Jekyll / Static HTML): ignora quella schermata.
2. **Prima pubblicazione** (senza backend): al primo push su `main` (o da *Actions → Pubblica su GitHub Pages →
   Run workflow*) il workflow pubblica `public/` in ~1 minuto. Apri
   `https://<utente>.github.io/<nome-repo>/`: vedrai l'avviso giallo "Frontend pubblicato senza backend collegato".
3. **Crea il backend automaticamente** con due secret GitHub. Prepara su Cloudflare (account gratuito):
   - **Account ID**: apri dash.cloudflare.com → *Compute (Workers)* / *Workers & Pages*. È la stringa lunga
     nell'indirizzo della pagina, subito dopo `dash.cloudflare.com/` (oppure *Account settings → Account ID*).
   - **API token**: dash.cloudflare.com → icona profilo → *My Profile → API Tokens → Create Token →
     Create Custom Token*. Nome: `whatsapp-tag-deploy`. Permessi (**Account**):
     - `Workers Scripts` → **Edit**
     - `Cloudflare D1` → **Edit**
     - `Account Settings` → **Read** (opzionale, evita errori di verifica account)

     *Continue → Create token* e copia il valore (si vede una sola volta).
   - Nel repository GitHub: **Settings → Secrets and variables → Actions → Secrets → New repository secret**:
     - `CLOUDFLARE_API_TOKEN` = il token
     - `CLOUDFLARE_ACCOUNT_ID` = l'Account ID
4. **Rilancia il workflow**: Actions → *Pubblica su GitHub Pages (e backend Cloudflare)* → *Run workflow*
   (oppure *Re-run all jobs* sull'ultima esecuzione).
5. Dopo 1–2 minuti apri il link del sito (in *Settings → Pages* o nel riepilogo dell'esecuzione):
   l'avviso giallo sparisce e l'app funziona. Nel riepilogo trovi anche l'URL del backend
   (`https://whatsapp-tag.<tuo-sottodominio>.workers.dev`), che da solo è già l'app completa.

Cosa fa il workflow a ogni push: estrae lo ZIP → crea (se non esiste) il database D1 `whatsapp-tag-db` →
pubblica il Worker `whatsapp-tag` → scrive l'URL del Worker in `apiBase` dentro `public/config.js` →
pubblica `public/` su GitHub Pages. Se i secret mancano, il sito viene pubblicato lo stesso (senza backend).
Se cambi il backend a mano, puoi forzare l'indirizzo con la variabile del repository
*Settings → Secrets and variables → Actions → Variables → `API_BASE`* (ha la precedenza).

---

## Metodo manuale (da terminale, in alternativa)

## 1. Backend su Cloudflare Workers (una volta sola, ~5 minuti)

Serve un account Cloudflare gratuito (nessuna carta di credito richiesta per il piano free).

Nel terminale, nella cartella del progetto:

```bash
npm install -D wrangler
npx wrangler login                                  # apre il browser per autorizzare
npx wrangler d1 create whatsapp-tag-db             # crea il database; stampa un "database_id"
```

Copia il `database_id` che viene stampato e incollalo in `wrangler.jsonc`, nella voce `d1_databases`:

```jsonc
{
  "name": "whatsapp-tag",                 // puoi scegliere il nome che vuoi
  "main": "worker.js",
  "compatibility_date": "2026-01-01",
  "assets": { "directory": "./public", "run_worker_first": ["/api/*"] },
  "d1_databases": [{ "binding": "DB", "database_name": "whatsapp-tag-db", "database_id": "INCOLLA_QUI" }]
}
```

Poi pubblica il backend:

```bash
npx wrangler deploy
```

Verrà stampato un indirizzo tipo `https://whatsapp-tag.tuonome.workers.dev`: **quello è il tuo backend**.
Le tabelle vengono create automaticamente al primo accesso (non serve eseguire SQL).
Se prima di pubblicare vuoi provarlo in locale: `npx wrangler dev` (le tabelle si creano da sole).

> Senza terminale? Dal dashboard Cloudflare puoi creare il database D1 (menu *Storage & Databases → D1*)
> e il Worker (*Workers & Pages → Create → Worker*), ma il deploy da file (`wrangler deploy`) è la via più semplice.

---

## 2. Frontend su GitHub Pages

1. Crea un repository **pubblico** su GitHub, per esempio `whatsapp-tag` (niente README, per evitare conflitti).
2. Carica tutti i file di questo progetto nel repository, **inclusa la cartella `.github/workflows/pages.yml`**
   (dal ZIP di Freecode: `git init && git add . && git commit -m "prima versione" && git branch -M main && git remote add origin https://github.com/TUO_UTENTE/whatsapp-tag.git && git push -u origin main`).
   Se carichi dalla pagina web di GitHub trascinando i file, verifica che `.github/workflows/pages.yml` sia presente:
   se manca, crealo con *Add file → Create new file* e incolla il contenuto indicato in fondo a questa guida.
3. Nel repository apri **Settings → Pages → Build and deployment → Source** e scegli **GitHub Actions**.
4. Il push su `main` avvia il workflow *Deploy frontend su GitHub Pages*, che pubblica la cartella `public/`.
   In 1–2 minuti il sito è su `https://TUO_UTENTE.github.io/whatsapp-tag/`
   (lo trovi anche in *Settings → Pages* e nella scheda *Actions*).
5. Apri l'indirizzo: vedrai l'avviso giallo "Frontend pubblicato su GitHub Pages senza backend collegato".

---

## 3. Collegare frontend e backend

Nel repository GitHub apri `public/config.js` (icona matita *Edit*), imposta il tuo Worker e fai commit:

```js
window.WA_CONFIG = {
  apiBase: 'https://whatsapp-tag.tuonome.workers.dev',
}
```

GitHub Pages si riaggiorna da solo in circa un minuto. Ricarica il sito: l'avviso sparisce e
l'app è operativa. Il Worker accetta richieste da qualsiasi origine (CORS `*`), quindi
`https://TUO_UTENTE.github.io` può chiamarlo; l'autenticazione resta protetta dal token
`Authorization: Bearer …` e nessun segreto è salvato nei file del repository.

### Verifica finale
- Crea un account con un `@tag` (es. `mario.rossi`). Dovresti vedere la chat di benvenuto di "WhatsApp".
- Icona ✏️ → cerca il `@tag` di un'altra persona (crea un secondo account in un'altra finestra) → scrivete in tempo reale.
- Icona 👥 → crea un gruppo, invia foto/emoji/risposte, controlla le spunte blu.

---

## Domande frequenti

- **Le preview Freecode continuano a funzionare?** Sì: in `public/config.js` `apiBase` è vuoto, quindi la preview
  usa il suo backend sulla stessa origine. Non modificare `config.js` nella preview: imposta `apiBase` solo nel repository GitHub.
- **Devo rifare il deploy del Worker se cambio `config.js`?** No, `config.js` è servito da GitHub Pages: basta il commit.
  Se invece modifichi `worker.js` o lo schema, rilancia `npx wrangler deploy`.
- **I dati sono condivisi tra GitHub Pages e l'URL del Worker?** Sì: entrambi usano lo stesso backend e lo stesso database D1.
- **Limiti del piano gratuito:** Cloudflare Workers e D1 hanno quote giornaliere generose per uso personale/demo
  (circa 100.000 richieste Worker al giorno; D1: 5 GB di storage e 5 milioni di righe lette al giorno). Il polling
  dell'app fa una richiesta ogni ~1 s quando la scheda è aperta e si ferma quando è in background.
- **Sicurezza:** le password sono salvate solo come hash PBKDF2; il `@tag` è unico nel database; il repository
  pubblico contiene solo il codice. Per un uso reale servirebbero rate limiting e verifica email, qui non presenti.

---

## Se carichi i file dal browser (telefono o sito GitHub)

Il trascinamento dei file dalla pagina web di GitHub di solito **salta le cartelle che iniziano con un punto**,
quindi può mancare `.github/workflows/pages.yml`. In quel caso in *Settings → Pages → Source = GitHub Actions*
vedrai solo i modelli suggeriti ("GitHub Pages Jekyll", "Static HTML"): **non premere Configure** su quelli,
perché pubblicherebbero la cartella sbagliata. Fai così:

1. Nel repository, in alto, *Add file → Create new file*.
2. Nel campo del nome (accanto a `/<nome-repo>`) scrivi esattamente: `.github/workflows/pages.yml`
   (GitHub crea da solo le cartelle `.github` e `workflows`).
3. Incolla il contenuto YAML qui sotto e premi *Commit changes → Commit directly to the main branch*.
4. La scheda **Actions** mostrerà il workflow *Deploy frontend su GitHub Pages* in esecuzione: verde = pubblicato
   (il sito è su `https://<utente>.github.io/<nome-repo>/`, il link esatto in *Settings → Pages*).

---

## Contenuto di `.github/workflows/pages.yml` (se devi ricrearlo a mano)

```yaml
name: Deploy frontend su GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: public
      - uses: actions/deploy-pages@v4
        id: deployment
```

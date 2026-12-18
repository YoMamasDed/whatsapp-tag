/*
 * Configurazione del frontend.
 *
 * apiBase = indirizzo del backend (Cloudflare Worker).
 *   - Vuoto (''): il frontend chiama le API sulla stessa origine. Va bene per la
 *     preview/pubblicazione Freecode o se apri direttamente l'indirizzo del Worker.
 *   - Su GitHub Pages: metti qui l'URL del tuo Worker, per esempio
 *       apiBase: 'https://whatsapp-tag.mioutente.workers.dev'
 *     (senza barra finale). Dopo il salvataggio fai commit: GitHub Pages si aggiorna da solo.
 */
window.WA_CONFIG = {
  apiBase: 'https://whatsapp-tag.robloxhunter70.workers.dev',
}

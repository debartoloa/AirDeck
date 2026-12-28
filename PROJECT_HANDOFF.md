# Project Handoff — AirDeck

## 1. Stato attuale & Versione
- **Versione attiva:** `v0.9.1` (tag Git `v0.9.1`, ultimo commit `9c04b04` su `main`)
- **Repository GitHub:** https://github.com/debartoloa/AirDeck
- **Deploy Live (GitHub Pages):** https://debartoloa.github.io/AirDeck/
- **Stack / Architettura:** PWA multipiattaforma Zero-Build in Vanilla HTML5 / CSS3 / ES6+ Modules (nessun framework, `PeerJS 1.5.5` + `qrcode-generator 1.4.4` MIT via CDN). Scope isolato `/AirDeck/` in `manifest.json` e Service Worker `airdeck-v0.9.1` Network-First con precache completo offline.

## 2. Completato nell'ultima sessione
- **Autocontrollo nuove versioni (`v0.7.0`):** `createUpdateController()` in `js/app.js` con `reg.update()` automatico (avvio, `visibilitychange` throttle 5m, intervallo 30m), listener `updatefound` / `controllerchange`, banner non bloccante *"Nuova versione disponibile — Aggiorna ora"* e pulsante manuale **"Verifica aggiornamenti"** nella scheda **Tecnico**.
- **Refactor UI a 2 modalità + credenziali TURN in `localStorage` (`v0.6.0`–`v0.6.1`):** modalità semplificate **Vicino** (*Stesso Wi-Fi o Hotspot*) e **A distanza** (*Reti diverse o 4G/5G*), STUN Cloudflare gratuito di default (`stun:stun.cloudflare.com:3478` + fallback Google STUN), nessuna chiave TURN hardcoded e nessun log in chiaro delle credenziali.
- **Modale multi-provider TURN (`v0.8.0`–`v0.9.1`):** Home ripulita con riga compatta (badge stato + **`Configura accesso remoto`**) e modale con **2 tab simmetrici indipendenti**:
  - **Cloudflare Worker** (placeholder `https://airdeck-turn.debartoloa.workers.dev`, pulsante **Testa endpoint**, fetch automatica con normalizzazione `data.iceServers ?? data`, deduplica STUN, fallback automatico su `Metered.ca`/STUN e badge verde **`TURN: Cloudflare Worker`**).
  - **Metered.ca** (`turns:a.relay.metered.ca:443?transport=tcp`, Username/Password indipendenti in `airdeck_turn_profiles`).
- **Header fisso (`v0.8.1`):** `.app-header` convertita a `position: fixed; top: 0; left: 0; right: 0; z-index: 30` con compensazione `padding-top` su `.main-content`.
- **Verifica CLI:** `bash tests/run_all.sh` superato integralmente (`ALL CHECKS PASSED`, **26/26 unit test**).

## 3. Problemi noti / Attenzioni operative
- **Riconnessione e mirroring su iOS:** il background keep-alive VoIP via microfono e il PiP Keep-Alive (`160x32` sincrono) sono implementati e attivi; su browser iOS diversi da Safari (`WKWebView`) lo screen mirroring in background resta limitato dal sistema operativo (banner informativo già presente).
- **Modalità Offline Diretta (`js/offlinePeer.js`):** il modulo e la logica sono presenti e testati negli unit test, ma sono stati nascosti dalla UI principale per mantenere la schermata **Connetti** pulita con le sole 2 modalità (**Vicino** / **A distanza**).
- **Worker TURN:** l'URL di default del Worker Cloudflare (`https://airdeck-turn.debartoloa.workers.dev`) è solo un placeholder; verificare che il Worker sia online e con CORS abilitato durante i test reali su 4G/5G.

## 4. Prossimi passi prioritari
1. **Test end-to-end su rete mobile reale (4G/5G ↔ Wi-Fi):** verificare la connessione **A distanza** usando l'endpoint **Cloudflare Worker** (pulsante **Testa endpoint**, stato `Cloud Relay (TURN)` e RTT nel pannello **Tecnico**).
2. **Test trasferimento file di grandi dimensioni & Screen Mirroring su iOS Safari:** confermare la tenuta di `bufferedAmount` backpressure, del PiP Keep-Alive `160x32` e del banner **Nuova versione disponibile** al deploy della release successiva.
3. **Valutare promozione o rifinitura `v1.0.0`:** dopo i test reali dell'utente, decidere se mantenere nascosta la modalità **Offline Diretta** o esporla in un sottomenu/scheda dedicata prima del rilascio `v1.0.0`.

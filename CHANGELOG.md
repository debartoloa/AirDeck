# Changelog

Tutte le modifiche rilevanti a **AirDeck** sono documentate in questo file.
Il formato segue [Keep a Changelog](https://keepachangelog.com/it/1.1.0/) e il progetto aderisce al [Semantic Versioning](https://semver.org/lang/it/).

## [0.10.0] - 2026-12-28

### Added
- **Schermo intero (Fullscreen) con un solo click per chi guarda:**
  - Click diretto sul video remoto (`#screen-video`) per entrare o uscire immediatamente da **Tutto schermo**.
  - Nuovo pulsante flottante **`Tutto schermo` / `Esci`** in basso a destra dentro il player (`#btn-screen-fs-overlay`, area touch ≥ 44px, icone SVG espandi/comprimi, compatibile con `safe-area-inset-*` in fullscreen).
  - Sincronizzazione automatica di icona e stato tra overlay e pulsante **`Schermo Intero` / `Esci da Schermo Intero`** sugli eventi `fullscreenchange`, `webkitfullscreenchange`, `webkitbeginfullscreen`/`webkitendfullscreen` e tasto `Esc`.
  - Fallback adattivo CSS **pseudo-fullscreen** (`.is-pseudo-fullscreen`) se l'API nativa Fullscreen è bloccata o non disponibile (es. alcune WebView / iOS Standalone), con uscita automatica alla chiusura dello stream.

## [0.9.1] - 2026-12-28

### Changed
- **Modale TURN semplificato a 2 soli tab:** rinominato `"Automatico (Worker)"` in **`"Cloudflare Worker"`** (badge **`TURN: Cloudflare Worker`**) e rimosso il tab manuale ridondante `"Cloudflare"`, lasciando solo **Cloudflare Worker** e **Metered.ca** in griglia simmetrica.

## [0.9.0] - 2026-12-28

### Added
- **Integrazione Cloudflare Worker per credenziali TURN automatiche:**
  - Nuovo 3° tab **`Automatico (Worker URL)`** nel modale TURN (placeholder `https://airdeck-turn.debartoloa.workers.dev`), con pulsanti **Salva e usa questo**, **Testa endpoint** (mostra solo `"OK — credenziali ricevute"` o l'errore HTTP/rete) e **Cancella dati**.
  - Persistenza in `localStorage` dentro `airdeck_turn_profiles.workerUrl`, lasciando intatti i profili manuali **Metered.ca** e **Cloudflare TURN**.
  - Prima di inizializzare PeerJS in modalità **A distanza** con Worker attivo, `ConnectionManager` esegue `fetch(workerUrl)`, normalizza `data.iceServers ?? data` (sia oggetto singolo che array), unisce gli STUN di default senza duplicati e logga solo `"Credenziali TURN recuperate da Worker"` (zero credenziali in chiaro).
  - Fallback automatico sul profilo manuale salvato o sugli STUN di default con avviso chiaro se il Worker non è raggiungibile.
  - Badge verde in Home: **`TURN: Automatico (Worker)`**.

## [0.8.1] - 2026-12-28

### Fixed
- **Barra superiore fissa (`position: fixed`):** convertita `.app-header` da `sticky` a `fixed` (`top: 0; left: 0; right: 0; z-index: 30`) con compensazione `padding-top` su `.main-content` e spostamento di `#insecure-banner` all'interno del flusso principale, così l'header resta sempre bloccato in alto durante lo scorrimento su desktop, Android e iOS Standalone.

## [0.8.0] - 2026-12-28

### Changed
- **Modale multi-provider TURN (`Metered.ca` & `Cloudflare TURN`) in `localStorage`:**
  - Pulita la Home (modalità **A distanza**): rimosso il form espanso e sostituito con una singola riga compatta con badge di stato (*"TURN non configurato"* / *"Attivo: Metered.ca"* / *"Attivo: Cloudflare"*) e pulsante **`Configura accesso remoto`**.
  - Aggiunto modale con 2 tab indipendenti (**Metered.ca** pre-compilato con `turns:a.relay.metered.ca:443?transport=tcp` e **Cloudflare TURN** pre-compilato con `turns:turn.cloudflare.com:5349?transport=tcp`), pulsanti **Salva e usa questo** e **Cancella dati**, persistenza separata in `airdeck_turn_profiles` e `airdeck_turn_active`.
  - Quando entrambi i profili sono salvati, consente il cambio provider con un solo clic sia nel modale che nella Home.
  - Migrazione automatica delle credenziali TURN legacy nel profilo corrispondente e privacy nei log della scheda **Tecnico** (loggato solo `"TURN attivo: Metered.ca"` / `"TURN attivo: Cloudflare"`).

## [0.7.0] - 2026-12-28

### Added
- **Autocontrollo automatico delle nuove versioni:**
  - `createUpdateController()` in `js/app.js` monitora `updatefound`, `controllerchange` e `reg.update()` all'avvio, al ritorno in primo piano (`visibilitychange`, throttle 5 min) e ogni 30 minuti, confrontando anche la versione remota di `CACHE_NAME` in `sw.js` (`cache: 'no-store'`).
  - Banner non bloccante **"Nuova versione disponibile — Aggiorna ora"** (nessun reload forzato durante trasferimenti file o screen mirroring).
  - Pulsante manuale **"Verifica aggiornamenti"** con stato esplicito nella scheda **Tecnico**.
  - Helper puri `extractCacheVersion()` e `isNewerVersion()` in `js/config.js` e gestore `SKIP_WAITING` in `sw.js`.

## [0.6.1] - 2026-12-28

### Changed
- **Cloudflare STUN gratuito di default:** aggiunto `stun:stun.cloudflare.com:3478` come server STUN primario nella lista `DEFAULT_STUN_SERVERS` (con `stun:stun.l.google.com:19302` e `stun1.l.google.com:19302` come ridondanza secondaria, attivo sia in modalità **Vicino** che **A distanza**).
- **Placeholder TURN TLS consigliato:** aggiornato il placeholder del campo URL Server TURN a `turns:turn.cloudflare.com:5349?transport=tcp` con nota di suggerimento per reti restrittive/4G/5G (TLS porta 5349 o 443).

## [0.6.0] - 2026-12-28

### Changed
- **UI semplificata a 2 sole modalità di connessione:**
  - **Vicino** (*"Stesso Wi-Fi o Hotspot"*): WebRTC P2P diretto / STUN standard, pronto all'uso senza configurazione.
  - **A distanza** (*"Reti diverse o 4G/5G"*): WebRTC + server TURN dell'utente salvato in `localStorage`, con fallback P2P automatico e avviso esplicito se le credenziali TURN non sono ancora configurate.
- **Pannello compatto credenziali TURN (`localStorage`):** mostrato quando **"A distanza"** è attiva (espandibile/chiudibile, auto-aperto se vuoto) con campi URL/Username/Credential, pulsanti **Salva credenziali** e **Rimuovi**, e link rapidi a **Metered.ca Open Relay** e **Cloudflare Realtime TURN**.
- **Privacy nei log diagnostici:** rimossa ogni stampa in chiaro dei dettagli TURN nei log della modalità **Tecnico**; viene loggato unicamente `"TURN personalizzato attivo: sì/no"`.
- Migrazione automatica delle vecchie preferenze `auto`/`offline` salvate verso `direct` (**Vicino**).

## [0.5.1] - 2026-12-24

### Changed
- **Conformità skill PWA & isolamento GitHub Pages:**
  - Aggiornato `manifest.json` con `"id": "/AirDeck/"`, `"start_url": "/AirDeck/"` e `"scope": "/AirDeck/"` per evitare conflitti di scope con altre PWA sullo stesso dominio `github.io`.
  - Aggiunto `<meta name="mobile-web-app-capable" content="yes">` accanto a `<meta name="apple-mobile-web-app-capable" content="yes">` in `index.html`.
  - Pulsante **"Installa App"** sempre visibile in header quando l'app non è ancora in modalità `standalone`, con gestione `beforeinstallprompt` / `appinstalled` e guida fallback esplicita per iOS/iPadOS (*"Apri in Safari, tocca Condividi → Aggiungi alla schermata Home."*) e altri browser (*"Apri il menu del browser (⋮) → Installa app (no incognito)."*).
  - Aggiunto `console.warn('SW registration failed:', err)` esplicito nel fallimento della registrazione Service Worker in `js/app.js` e rimosse righe duplicate in `_bindInstallPrompt()`.
  - Aggiornato `CACHE_NAME` a `airdeck-v0.5.1` e allineata la versione `0.5.1` su tutto il repository.

## [0.5.0] - 2026-12-21

### Added
- **Modalità 100% Offline Diretta (Hotspot senza Internet):**
  - Nuovo modulo [`js/offlinePeer.js`](./js/offlinePeer.js) basato su `RTCPeerConnection({ iceServers: [] })` nativo senza STUN/TURN né server di signaling esterni (solo candidati `host` locali, attesa `iceGatheringState === 'complete'` con timeout di sicurezza 3s).
  - Compressione SDP leggera tramite `CompressionStream('gzip')` + Base64url (con fallback automatico a Base64url semplice e validazione `offer` / `answer`).
  - Flusso guidato a **3 passi** nella scheda **Connetti** (nuova card simmetrica **Offline Diretta** nella griglia 2×2): *Crea Offerta Offline (Host)* → *Genera Risposta (Guest)* → *Incolla Risposta (Host)* con QR Code a correzione errori `L` e pulsanti Copia/Incolla.
  - Integrazione completa in `ConnectionManager` (`attachOfflinePeer()` / `enterOfflineMode()` / `exitOfflineMode()`): il `RTCDataChannel` offline pilota direttamente `TransferManager` e gli appunti condivisi.
- **Precache offline completo nel Service Worker (`airdeck-v0.5.0`):** incluso `js/offlinePeer.js?v=0.5.0` e precache best-effort delle librerie CDN (`peerjs`, `qrcode-generator`) tramite `Promise.allSettled`.

## [0.4.2] - 2026-12-19

### Changed
- **PiP Keep-Alive ultra-compatto:** ridotto il `<canvas>` sorgente da `320x180` a pillola sottile **`160x32`** con sfondo `#0f1115`, piccolo pallino verde (`4px`) con leggera variazione di opacità ogni 2 secondi e testo compatto `"AirDeck"` (`#9aa0a6`), senza timer numerico. Logica di pre-inizializzazione e click sincrono invariata.

## [0.4.1] - 2026-12-19

### Fixed
- **PiP Keep-Alive su iOS (`The request is not triggered by a user activation`):**
  - Pre-inizializzazione automatica di `<canvas>` 320x180, `canvas.captureStream(15)` e `<video muted playsinline>` (`video.play()`) appena lo screen mirroring passa allo stato attivo (`sharing`), così il video è già pronto prima del tap dell'utente.
  - Rimosso `async`/`await` dall'handler di click del pulsante **"Mantieni attivo in background (PiP)"**: chiamata **sincrona** immediata a `webkitSetPresentationMode('picture-in-picture')` (WebKit/iOS) o `requestPictureInPicture().catch(...)` per preservare il *user gesture token*.

## [0.4.0] - 2026-12-19

### Added
- **Piano B Keep-Alive via Picture-in-Picture (PiP):** pulsante on-demand **"Mantieni attivo in background (PiP)"** visibile nella scheda **Schermo** solo mentre la trasmissione è attiva.
- **Stream Canvas → Video → PiP (`PipKeepAlive`):** genera un `<canvas>` 320x180 aggiornato ogni secondo (`"AirDeck • Mirroring attivo"` + timer `MM:SS`), catturato con `canvas.captureStream(15)` su `<video muted playsinline>`, con chiamata a `requestPictureInPicture()` e fallback Safari/WebKit `webkitSetPresentationMode('picture-in-picture')`.
- **Pulizia e diagnostica PiP:** uscita automatica dal PiP e stop del loop canvas quando lo screen mirroring si interrompe (pulsante **Ferma**, `videoTrack.onended`, cambio ruolo o disconnessione), con log timestampati di avvio, chiusura ed errori nel pannello **Tecnico**.

## [0.3.0] - 2026-12-19

### Added
- **Rilevamento browser non-Safari su iOS/iPadOS (`isNonSafariIOS()`):** rileva `CriOS`, `FxiOS`, `EdgiOS`, `OPiOS`, `DuckDuckGo`, `Brave` (sia da User-Agent che via `navigator.brave`) e l'assenza del token `Safari/` su iPhone/iPad (incluso iPadOS `MacIntel` con `maxTouchPoints > 1`).
- **Banner di avviso non bloccante:** informa che su iPhone/iPad la condivisione schermo in background richiede Safari, con pulsanti **Copia link** (copia `window.location.href` incluso `?room=...` con feedback *"Link copiato! Incollalo su Safari."*) e **Chiudi (`×`)**.
- **Log diagnostico ambiente:** il pannello **Tecnico** registra all'avvio `"Ambiente rilevato: iOS - Non-Safari"` / `"Ambiente rilevato: iOS - Safari"` (o la piattaforma desktop/Android corrente).

## [0.2.1] - 2026-12-19

### Changed
- **Keep-Alive VoIP via Microfono per background iOS:** sostituito il precedente loop `<audio>` silenzioso con uno stream combinato (`getDisplayMedia()` + `getUserMedia({ audio: true })` opzionale, attivo di default su iOS/iPadOS). La traccia microfono resta abilitata sul mittente per mantenere il privilegio VoIP di iOS WebKit in background, mentre il player `<video>` sul PC rimane `muted` di default con pulsante dedicato **Audio: Muto / Attivo**.
- **Rilascio immediato del microfono allo stop:** la chiusura della condivisione (dal pulsante in app o dall'indicatore rosso di iOS via `videoTrack.onended`) esegue `track.stop()` sia sulle tracce schermo che sul microfono per spegnere immediatamente il pallino arancione di iOS.
- **Fallback elegante:** se l'utente rifiuta il permesso microfono, lo screen mirroring prosegue normalmente in solo video senza errori bloccanti.

### Removed
- Rimosso il precedente hack `<audio loop>` WAV silenzioso (`SilentAudioKeepAlive` / `buildSilentWavDataUri`).

## [0.2.0] - 2026-12-19

### Added
- **Background Keep-Alive per Screen Mirroring su iOS:**
  - Generatore puro PCM WAV silenzioso (1 secondo, Base64 Data URI) riprodotto in `<audio loop playsinline>` (`volume = 0.01`) **solo durante la condivisione schermo** sul mittente, arrestato e ripulito automaticamente al termine.
  - Acquisizione attiva di **Screen Wake Lock** durante condivisione schermo e trasferimenti file.
  - **Tolleranza al freeze di 3 secondi** su `visibilitychange` e variazioni ICE della `MediaConnection`: non resetta immediatamente lo stream o la stanza al rientro in primo piano, intervenendo solo se `iceConnectionState` resta `disconnected`/`failed` oltre la soglia.
  - Nota informativa discreta nella scheda **Schermo** su iOS/iPadOS durante il mirroring.

## [0.1.2] - 2026-12-19

### Fixed
- **Screen Mirroring (player remoto dedicato & autoplay PC):** rimosso l'uso del player `#screen-video` come anteprima locale del mittente (elimina l'effetto specchio sull'iPhone); il tag `<video>` ora è riservato esclusivamente a `remoteStream`, dispone degli attributi `autoplay playsinline muted` e invoca esplicitamente `remoteVideo.play().catch(...)` con logging diagnostico.
- **Validazione `peer.call()` e tracce video attive:** `ScreenManager` verifica la presenza di tracce video attive (`getVideoTracks().length > 0`) e `remotePeerId` valido prima di invocare `peer.call(remotePeerId, localStream)`, tentando il ripristino del signaling se temporaneamente disconnesso.
- **Ricezione `MediaConnection` e diagnostica ICE dedicata:** `handleIncomingCall` registra i listener `stream`/`close`/`error` prima di `call.answer()`, monitora lo stato ICE della `MediaConnection` separatamente dal `DataChannel` e logga in console e nel pannello **Tecnico** ogni fase (`Avvio peer.call verso ...`, `Ricevuta chiamata media in ingresso da ...`, `Ricevuto remoteStream con X tracce video`, eventuali errori `call.on('error')` o `remoteVideo.play()`).

## [0.1.1] - 2026-12-19

### Fixed
- **Riconnessione automatica signaling su iOS/iPadOS dopo background:** aggiunti listener `visibilitychange` e `pageshow` in `ConnectionManager` che eseguono automaticamente `peer.reconnect()` al rientro in primo piano senza mostrare immediatamente il banner bloccante di errore.
- **Auto-retry con backoff esponenziale:** su `peer.on('disconnected')` ed errori temporanei di rete/WebSocket il client esegue fino a 4 tentativi automatici (`1s`, `2s`, `4s`, `8s`) con indicatore non bloccante `"Riconnessione al signaling in corso..."`, rimandando i tentativi mentre la scheda è sospesa in background e mostrando il banner di errore con `"Riprova"` solo se tutti i tentativi falliscono.
- **Disaccoppiamento P2P / Screen Mirroring dal signaling:** se `DataChannel` o `MediaConnection` sono già attivi, una caduta temporanea del server di signaling non resetta la stanza, non chiude lo stream e non interrompe l'interfaccia attiva.
- **Ripristino stato UI su `peer.on('open')`:** al rientro del signaling dopo riconnessione, la UI ripristina lo stato `"Connesso"` mantenendo lo stesso ID stanza ed evitando connessioni duplicate.

## [0.1.0] - 2026-12-19

### Added
- Prima release pre-release della PWA **AirDeck** in puro HTML5/CSS3/Vanilla ES6+ (Zero-Build).
- Accoppiamento rapido con generazione automatica codice stanza (6 caratteri), QR Code SVG, link diretto `?room=XXXXXX`, ingresso manuale e condivisione nativa.
- `ConnectionManager` ibrido switchabile con macchina a stati esplicita (`ConnectionFSM`): modalità **Auto (P2P → Relay)**, **Diretta / Locale** e **Cloud Relay (TURN)**.
- Trasferimento file bidirezionale su `RTCDataChannel` affidabile/ordinato con chunking configurabile (16/32/64 KB), backpressure (`bufferedAmount` / `bufferedAmountLowThreshold`), coda multi-file, Drag & Drop, progresso in tempo reale (%, MB/s), download automatico opzionale e manuale.
- Appunti condivisi per l'invio rapido di testo e link con cronologia di sessione.
- Screen mirroring unidirezionale (`getDisplayMedia()`) con cambio ruolo senza disconnessione, audio opzionale, player con Fullscreen / Picture-in-Picture e degradazione controllata su browser mobile non supportati.
- Pannello Diagnostico (**Tecnico**) con stato ICE/WebRTC, tipo di trasporto rilevato, latenza RTT, traffico TX/RX, log eventi in tempo reale e impostazioni per signaling custom, STUN/TURN e Wake Lock.
- Icone PWA tematiche (`192x192`, `512x512` `any` + `maskable`, `apple-touch-icon` inline Base64 `180x180`), screenshot manifest (`narrow` e `wide`), Service Worker Network-First (`airdeck-v0.1.0`), `.nojekyll` e `.well-known/assetlinks.json`.
- Script di avvio locale cross-platform (`start.bat`, `start.sh`), documentazione architetturale (`docs/ARCHITECTURE.md`), `THIRD_PARTY_LICENSES.md` e suite di test automatici CLI (`tests/`).

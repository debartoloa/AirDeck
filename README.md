# AirDeck (`v0.5.0`)

**AirDeck** è una **Progressive Web App (PWA)** multipiattaforma (Android, iOS, Windows, macOS, Linux, ChromeOS) progettata per il **trasferimento file bidirezionale**, gli **appunti condivisi** e lo **screen mirroring** tra dispositivi tramite **WebRTC**.

Zero build step, zero framework pesanti: puro HTML5, CSS3 e Vanilla ES6+ Modules, pronto per essere installato su desktop e mobile o servito direttamente da **GitHub Pages**.

🌐 **Demo Live:** [https://debartoloa.github.io/AirDeck/](https://debartoloa.github.io/AirDeck/)

---

## Funzionalità Principali

- **Accoppiamento Rapido (Pairing):** genera automaticamente un codice stanza breve di 6 caratteri e un QR Code SVG con link diretto `?room=XXXXXX`. Supporta anche ingresso manuale del codice e condivisione nativa.
- **Architettura di Connessione Ibrida (`ConnectionManager`):**
  - **Auto (P2P → Relay):** preferisce WebRTC P2P diretto; se la connessione fallisce o va in timeout e hai configurato un server TURN, attiva automaticamente il fallback su Cloud Relay. Include riconnessione automatica al signaling con backoff (1s → 2s → 4s → 8s) e ripristino trasparente al ritorno dal background su iOS/iPadOS senza interrompere trasferimenti o screen mirroring attivi.
  - **Diretta / Locale:** WebRTC P2P ad alta velocità sulla stessa Wi-Fi o via STUN.
  - **Cloud Relay (TURN):** instradamento forzato tramite server TURN personalizzabile per reti diverse o NAT restrittivi.
  - **Offline Diretta (Hotspot senza Internet):** connessione WebRTC nativa (`new RTCPeerConnection({ iceServers: [] })`) senza alcun server di signaling né STUN/TURN esterni. Flusso guidato a 3 passi con compressione SDP (`CompressionStream('gzip')` + Base64url con fallback Base64), QR Code **Offer/Answer** e piena integrazione con il `TransferManager`.
  - Supporto per server di signaling **PeerServer** personalizzato (`ws://` / `wss://`).
- **Trasferimento File Bidirezionale:**
  - `RTCDataChannel` affidabile e ordinato con **chunking configurabile (16 / 32 / 64 KB)** e **backpressure** (`bufferedAmount` + `bufferedAmountLowThreshold`).
  - Coda multi-file con Drag & Drop (desktop) e selezione multipla (mobile).
  - Barra di avanzamento in tempo reale con percentuale, velocità (`MB/s`), annullamento, download automatico opzionale e pulsante manuale.
  - Invio rapido di **testo e link** (appunti condivisi) con cronologia di sessione.
- **Screen Mirroring (Unidirezionale con cambio ruolo):**
  - Acquisizione schermo via `getDisplayMedia()` con audio di sistema opzionale.
  - Player dedicato con **Schermo Intero (Fullscreen)** e **Picture-in-Picture**.
  - Rilevazione automatica limiti mobile e browser iOS: se aperto su iPhone/iPad con un browser diverso da Safari (`CriOS`, `FxiOS`, `EdgiOS`, `OPiOS`, `DuckDuckGo`, `Brave` / `navigator.brave`), mostra un banner non bloccante con pulsante **Copia link** (incluso `?room=...`) e **Chiudi**, loggando l'ambiente nel pannello **Tecnico**. Quando la condivisione è attiva sul mittente, supporta **Keep-Alive VoIP via Microfono** (attivo di default su iOS/iPadOS con audio muto di default e pulsante Mute/Unmute sul PC), **Piano B PiP Keep-Alive** (pillola compatta 160x32 → `captureStream(15)` → Picture-in-Picture), **Screen Wake Lock** e tolleranza di **3 secondi** sugli stati ICE al rientro in primo piano.
- **Pannello Diagnostico (Modalità Tecnico):**
  - Stato FSM e ICE/WebRTC live, tipo di trasporto rilevato (`P2P Locale`, `P2P Diretto`, `Cloud Relay`), latenza RTT, candidati e traffico TX/RX.
  - Log degli eventi in tempo reale (copiabile/pulibile).
  - Impostazioni complete per nome dispositivo, chunk size, signaling custom, STUN/TURN, auto-download e **Screen Wake Lock**.

---

## Struttura del Repository

```text
AirDeck/
├── index.html                  # Shell PWA + meta iOS standalone + Base64 apple-touch-icon
├── manifest.json               # Web App Manifest (icone PNG any/maskable + screenshot)
├── sw.js                       # Service Worker Network-First con fallback cache
├── .nojekyll                   # Abilita la distribuzione di .well-known/ su GitHub Pages
├── .well-known/assetlinks.json # Predisposizione Android TWA
├── css/
│   └── style.css               # Design system 3-livelli + layout iOS-safe
├── js/
│   ├── app.js                  # Bootstrap PWA, SW, routing ?room=XXXXXX
│   ├── config.js               # Costanti, APP_VERSION, helper puri
│   ├── storage.js              # Persistenza localStorage con fallback in memoria
│   ├── fsm.js                  # ConnectionFSM & DiagnosticLogger
│   ├── wakeLock.js             # Screen Wake Lock con riattivazione automatica
│   ├── offlinePeer.js          # OfflinePeer (RTCPeerConnection iceServers:[] + gzip SDP)
│   ├── connection.js           # ConnectionManager (ibrido P2P / TURN Relay / Offline)
│   ├── transfer.js             # TransferManager (chunking, backpressure, clipboard)
│   ├── screen.js               # ScreenManager (mirroring, takeover, Fullscreen/PiP)
│   └── ui.js                   # Controller DOM, QR SVG e pannello diagnostico
├── assets/
│   ├── icons/                  # icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
│   └── img/                    # screenshot-narrow.png, screenshot-wide.png
├── docs/
│   └── ARCHITECTURE.md         # Diagramma FSM, protocollo binario e note architetturali
├── tests/
│   ├── README.md               # Guida ai test automatici CLI
│   ├── unit_tests.mjs          # Unit test ES modules (Node.js)
│   └── run_all.sh              # Runner completo integrità PWA, sintassi, CDN e server
├── start.bat                   # Avvio rapido server locale su Windows
├── start.sh                    # Avvio rapido server locale su Linux / macOS
├── THIRD_PARTY_LICENSES.md     # Attribuzioni open-source (PeerJS, qrcode-generator)
├── CHANGELOG.md                # Cronologia modifiche (Keep a Changelog)
└── README.md
```

---

## Avvio Locale

- **Windows:** doppio clic su `start.bat` (avvia Python HTTP server su `http://localhost:8080/` e chiede se aprire il browser).
- **Linux / macOS:**
  ```bash
  chmod +x start.sh
  ./start.sh
  ```

> **Nota HTTPS:** Service Worker, Wake Lock e `getDisplayMedia()` richiedono un *Secure Context* (`https://` oppure `http://localhost`).

---

## Server TURN & Signaling Personalizzati

Apri la scheda **Tecnico** per configurare:
- **Server Signaling:** imposta *Personalizzato (WS / WSS)* con host, porta, path (`/peerjs`) e TLS per usare la tua istanza PeerServer locale o self-hosted.
- **Server TURN:** inserisci URL (`turn:...` o `turns:...`), username e credenziale (es. Coturn self-hosted o servizio TURN cloud). In modalità **Auto**, AirDeck userà il Relay automaticamente se il collegamento diretto P2P fallisce.

---

## Test Automatici CLI

```bash
chmod +x tests/run_all.sh
./tests/run_all.sh
```

Verifica integrità file PWA, validità JSON/manifest, allineamento versione `0.5.0`, sintassi JS (`node --check`), unit test ES modules (`node tests/unit_tests.mjs`), raggiungibilità CDN e servibilità HTTP locale.

---

## Licenze

Le dipendenze esterne via CDN (`PeerJS 1.5.5` e `qrcode-generator 1.4.4`) sono distribuite sotto licenza **MIT**. Vedi [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md).

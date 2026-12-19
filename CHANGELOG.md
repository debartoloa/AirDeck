# Changelog

Tutte le modifiche rilevanti a **AirDeck** sono documentate in questo file.
Il formato segue [Keep a Changelog](https://keepachangelog.com/it/1.1.0/) e il progetto aderisce al [Semantic Versioning](https://semver.org/lang/it/).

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

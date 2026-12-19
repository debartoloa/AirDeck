# Architettura di AirDeck (`v0.1.0`)

AirDeck è una Progressive Web App (PWA) **Zero-Build** in puro HTML5, CSS3 e Vanilla ES6+ Modules.

## 1. Macchina a Stati (ConnectionFSM)

Il ciclo di vita della connessione WebRTC / PeerJS è governato da una **Finite State Machine** esplicita definita in [`js/fsm.js`](../js/fsm.js):

```mermaid
stateDiagram-v2
    [*] --> BOOTING
    BOOTING --> HOST_WAITING: Host stanza registrato
    BOOTING --> CONNECTING_DIRECT: Join in Auto / Direct
    BOOTING --> CONNECTING_RELAY: Join in Relay (TURN)
    BOOTING --> ERROR: Errore init / TURN mancante

    HOST_WAITING --> CONNECTED: DataChannel aperto
    HOST_WAITING --> ERROR: Errore signaling

    CONNECTING_DIRECT --> CONNECTED: P2P / STUN riuscito
    CONNECTING_DIRECT --> FALLBACK_RELAY: Timeout o ICE failed (Auto + TURN)
    CONNECTING_DIRECT --> ERROR: Fallback assente o errore fatale

    FALLBACK_RELAY --> CONNECTING_RELAY: Riavvio con iceTransportPolicy relay
    CONNECTING_RELAY --> CONNECTED: TURN Relay riuscito
    CONNECTING_RELAY --> ERROR: TURN fallito / timeout

    CONNECTED --> HOST_WAITING: Guest disconnesso (Host pronto)
    CONNECTED --> RECONNECTING: Caduta signaling
    CONNECTED --> ERROR: Peer disconnesso (Guest)

    ERROR --> BOOTING: Riprova / Nuova stanza
    ERROR --> HOST_WAITING: Reset Host
```

## 2. Connessione Ibrida (Direct P2P / Cloud Relay)

`ConnectionManager` (`js/connection.js`) astrae tre modalità selezionabili dall'utente:

| Modalità | `iceTransportPolicy` | Comportamento |
| :--- | :--- | :--- |
| **Auto (Default)** | `all` → fallback `relay` | Tenta prima P2P diretto (LAN/STUN). Se fallisce o va in timeout (12s), passa automaticamente a Cloud Relay se è configurato un server `turn:/turns:`; altrimenti mostra una diagnosi chiara. |
| **Diretta / Locale** | `all` | Usa solo WebRTC P2P con STUN. Ideale sulla stessa rete Wi-Fi per massima banda e latenza minima. |
| **Cloud Relay (TURN)** | `relay` | Forza il traffico attraverso il server TURN configurato nelle impostazioni tecniche (NAT simmetrici / firewall aziendali). |

### Signaling Personalizzato
Nelle impostazioni tecniche è possibile sostituire il server cloud gratuito di PeerJS con una propria istanza **PeerServer** (`ws://` o `wss://`, configurando `host`, `port`, `path`, `TLS`).

## 3. Protocollo di Trasferimento File & Backpressure

`TransferManager` (`js/transfer.js`) utilizza `RTCDataChannel` affidabile e ordinato (`reliable: true`, `serialization: 'raw'`).

- **Metadati (JSON):** `{ type: 'file-meta', id, numId, name, size, mimeType, totalChunks, chunkSize }`
- **Frame binari (chunk):** intestazione fissa da **8 byte** Big-Endian seguita dal payload:
  - Bytes `0..3`: `transferIdNum` (`Uint32`)
  - Bytes `4..7`: `chunkIndex` (`Uint32`)
  - Bytes `8..N`: dati grezzi del chunk (16 KB / 32 KB / 64 KB)
- **Backpressure:** il mittente monitora `dc.bufferedAmount` con `bufferedAmountLowThreshold = 256 KB` e attende l'evento `bufferedamountlow` ogni volta che raggiunge `1 MB`, prevenendo esaurimento di memoria su smartphone con file di grandi dimensioni.
- **Fine / Annullamento (JSON):** `file-done` / `file-cancel`
- **Appunti condivisi (JSON):** `{ type: 'clipboard', id, text, ts }`

## 4. Screen Mirroring Unidirezionale con Cambio Ruolo

`ScreenManager` (`js/screen.js`) acquisisce lo schermo tramite `navigator.mediaDevices.getDisplayMedia()`.

- Verifica preventivamente il supporto dell'API (`iOS Safari` e browser mobile privi di `getDisplayMedia()` disabilitano la trasmissione mantenendo attiva la ricezione).
- Un solo dispositivo trasmette alla volta: quando il dispositivo in ricezione avvia la propria condivisione, invia `{ type: 'screen-takeover' }` per liberare pulitamente lo stream precedente senza interrompere il `DataChannel`.
- Supporta **Fullscreen** (con fallback `webkitEnterFullscreen`) e **Picture-in-Picture**.

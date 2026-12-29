# AirDeck Architecture (`v0.12.0`)

AirDeck is a **Zero-Build Progressive Web App (PWA)** written in pure HTML5, CSS3, and Vanilla ES6+ Modules. It runs directly in any modern browser or GitHub Pages subpath with no compilation step or bundler.

---

## 1. High-Level Module Architecture

```mermaid
flowchart TD
    APP["js/app.js\nBootstrap & Update Controller"] --> UI["js/ui.js\nDOM Controller & Diagnostics"]
    APP --> CM["js/connection.js\nConnectionManager"]
    APP --> TM["js/transfer.js\nTransferManager"]
    APP --> SM["js/screen.js\nScreenManager + PipKeepAlive"]
    APP --> WL["js/wakeLock.js\nWakeLockManager"]

    CM --> FSM["js/fsm.js\nConnectionFSM & DiagnosticLogger"]
    CM --> ST["js/storage.js\nSettings & TURN Profiles"]
    CM -.-> OFFLINE["js/offlinePeer.js\nServer-less SDP/QR Peer"]
    TM --> CM
    SM --> CM
    SM --> WL
    UI --> ST
    UI --> CFG["js/config.js\nConstants & Pure Helpers"]
```

---

## 2. Connection Finite State Machine (`ConnectionFSM`)

The WebRTC / PeerJS connection lifecycle is governed by an explicit **Finite State Machine** defined in [`js/fsm.js`](../js/fsm.js):

```mermaid
stateDiagram-v2
    [*] --> BOOTING
    BOOTING --> HOST_WAITING: Host room registered on signaling
    BOOTING --> CONNECTING_DIRECT: Guest join (Nearby / Direct)
    BOOTING --> CONNECTING_RELAY: Guest join (Remote / TURN)
    BOOTING --> ERROR: Init error / fatal failure

    HOST_WAITING --> CONNECTED: RTCDataChannel open
    HOST_WAITING --> RECONNECTING: Transient signaling drop
    HOST_WAITING --> ERROR: Signaling retries exhausted

    CONNECTING_DIRECT --> CONNECTED: P2P / STUN succeeded
    CONNECTING_DIRECT --> FALLBACK_RELAY: Timeout or ICE failed (TURN available)
    CONNECTING_DIRECT --> ERROR: Fatal error / timeout

    FALLBACK_RELAY --> CONNECTING_RELAY: Restart with TURN ICE servers
    CONNECTING_RELAY --> CONNECTED: TURN Relay succeeded
    CONNECTING_RELAY --> ERROR: TURN failed / timeout

    CONNECTED --> RECONNECTING: Signaling socket dropped (P2P stays alive)
    RECONNECTING --> CONNECTED: Signaling restored (same room ID)
    CONNECTED --> HOST_WAITING: Guest left (Host stays ready)
    CONNECTED --> ERROR: Peer disconnected (Guest)

    ERROR --> BOOTING: Retry / New room
    ERROR --> HOST_WAITING: Reset Host
```

### Signaling Resilience (iOS Background-Safe)
- `ConnectionManager` decouples active `DataChannel` and `MediaConnection` sessions from the signaling WebSocket.
- When signaling drops temporarily (common when iOS suspends a tab), it retries with exponential backoff (`1s`, `2s`, `4s`, `8s`) and calls `peer.reconnect()` on `visibilitychange` / `pageshow` without destroying active transfers or mirroring streams.

---

## 3. Hybrid Connection Layer & Multi-Provider TURN

`ConnectionManager` (`js/connection.js`) and `storage.js` expose three user-facing modes:

| Mode | Stored Key | `iceServers` Strategy |
| :--- | :--- | :--- |
| **Auto** *(default)* | `auto` | Host advertises STUN + TURN (`policy: 'all'`). Guest tries **local/P2P first** (STUN-only, `6s` timeout); on timeout or ICE failure, automatically transitions via `FALLBACK_RELAY -> CONNECTING_RELAY` (`policy: 'relay'`) using the active TURN profile. |
| **Nearby** | `direct` | Uses default public STUN servers (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`). |
| **Remote** | `relay` | Fetches dynamic ICE credentials from the active **Cloudflare Worker** URL or reads the saved **Metered.ca** profile from `localStorage`. Falls back cleanly to STUN if unavailable. |

### Cloudflare Worker ICE Fetch Pipeline
1. Calls `fetch(workerUrl)` with HTTPS validation and zero hardcoded secrets.
2. Normalizes both response shapes via `normalizeIceServersResponse()` (`data.iceServers ?? data`, single object or array).
3. Merges default STUN servers via `mergeIceServers()` with case-insensitive URL deduplication.
4. Logs only non-sensitive status labels (e.g., `"TURN active: Cloudflare Worker"`), never usernames, credentials, or relay hostnames.

### Legacy Offline Direct Module (`js/offlinePeer.js`)
- Implements server-less `RTCPeerConnection({ iceServers: [] })` with local host-candidate gathering (`3s` timeout) and gzip + Base64url SDP encoding (`CompressionStream('gzip')` with plain Base64url fallback).
- Kept decoupled and unit-tested while hidden from the main pairing view to keep the UI minimal.

---

## 4. Binary File Transfer Protocol & Backpressure

`TransferManager` (`js/transfer.js`) communicates over a reliable, ordered `RTCDataChannel` (`reliable: true`, `serialization: 'raw'`).

### Wire Format
- **Metadata (JSON):** `{ type: 'file-meta', id, numId, name, size, mimeType, totalChunks, chunkSize }`
- **Binary Chunk Frame:** fixed **8-byte Big-Endian header** followed by raw payload:

```text
 0                   1                   2                   3
 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                        transferIdNum (Uint32)                 |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                         chunkIndex (Uint32)                   |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                    Raw Payload Bytes (16 / 32 / 64 KB)        |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
```

- **Completion / Cancel (JSON):** `file-done` / `file-cancel`
- **Shared Clipboard (JSON):** `{ type: 'clipboard', id, text, ts }`

### Backpressure Control
- `dc.bufferedAmountLowThreshold` is set to **`256 KB`**.
- Sending pauses until `bufferedamountlow` fires whenever `dc.bufferedAmount` reaches **`1 MB`**, preventing memory exhaustion on mobile devices during large transfers.

---

## 5. Screen Mirroring, 1-Click Fullscreen & Keep-Alive

`ScreenManager` (`js/screen.js`) manages unidirectional screen sharing via `navigator.mediaDevices.getDisplayMedia()`.

### Seamless Role Swap & Dedicated Remote Player
- Only one peer transmits at a time. When the viewer starts sharing, AirDeck sends `{ type: 'screen-takeover' }` to stop the previous stream without dropping the `DataChannel`.
- `#screen-video` is strictly reserved for `remoteStream` (no local preview mirror loop), configured with `autoplay playsinline muted` and explicit `play().catch(...)` diagnostic logging.

### 1-Click Fullscreen Fallback Chain
Clicking directly on `#screen-video` or the floating `#btn-screen-fs-overlay` button (≥ 44px touch target) triggers `toggleFullscreen()` with automatic fallback:

1. **Standard container fullscreen:** `containerEl.requestFullscreen()` (keeps the floating **Exit** button visible).
2. **WebKit container fullscreen:** `containerEl.webkitRequestFullscreen()`.
3. **Native iOS video fullscreen:** `videoEl.webkitEnterFullscreen()`.
4. **Adaptive CSS pseudo-fullscreen:** toggles `.is-pseudo-fullscreen` (`position: fixed; inset: 0; z-index: 9999; background: #000`) when native APIs are unavailable or blocked (e.g., restricted WebViews / iOS Standalone). Exits on **Exit** button, `Escape`, or stream end.

Fullscreen state stays synchronized across both controls via `fullscreenchange`, `webkitfullscreenchange`, `webkitbeginfullscreen`, and `webkitendfullscreen`.

### iOS Background Resilience
- **Non-Safari iOS detection (`isNonSafariIOS()`):** flags `CriOS`, `FxiOS`, `EdgiOS`, `OPiOS`, `DuckDuckGo`, `Brave` (`navigator.brave`), and WKWebViews missing the `Safari/` token with a non-blocking warning banner.
- **VoIP Microphone Keep-Alive:** optionally combines `getDisplayMedia()` video with an active `getUserMedia({ audio: true })` track into one `MediaStream` (muted by default on the receiver). Immediately stops both tracks on stop / `videoTrack.ended`.
- **Plan B PiP Keep-Alive (`PipKeepAlive`):** pre-initializes a compact **`160x32` dark pill `<canvas>`** updated every 2 seconds → `canvas.captureStream(15)` → hidden `<video muted playsinline>`, entering PiP **synchronously** inside the user click handler to preserve the iOS WebKit user-activation token.
- **3-Second ICE Freeze Tolerance:** on `visibilitychange` resume or temporary `disconnected`/`failed` ICE states, waits `MEDIA_ICE_GRACE_MS` (`3000 ms`) before warning or restarting the media call.

---

## 6. PWA Shell & Automatic Update Controller

- **Isolated Scope:** `manifest.json` declares `"id": "/AirDeck/"`, `"start_url": "/AirDeck/"`, and `"scope": "/AirDeck/"` so multiple PWAs hosted on the same `github.io` origin never conflict.
- **Service Worker (`sw.js`):** Network-First strategy with version-locked `CACHE_NAME = 'airdeck-v0.12.0'`, offline app-shell precache (including best-effort CDN caching via `Promise.allSettled`), old-cache cleanup on `activate`, and explicit `SKIP_WAITING` message handling.
- **Update Controller (`createUpdateController()` in `js/app.js`):** checks `registration.update()` on load, on `visibilitychange` (5-minute throttle), and every 30 minutes, comparing remote `CACHE_NAME` (`cache: 'no-store'`) against `APP_VERSION`. Displays a non-blocking **"Update available — Update now"** banner (never forces a reload mid-transfer).

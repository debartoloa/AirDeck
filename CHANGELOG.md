# Changelog

All notable changes to **AirDeck** are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/lang/v2.0.0.html).

## [0.12.0] - 2026-12-29

### Added
- **Periodic connection watchdog (ping/pong heartbeat) & Disconnection modal:**
  - `ConnectionManager` sends lightweight `{ type: 'ping' }` / `{ type: 'pong' }` checks every `5s` while connected and monitors `DataChannel` + ICE health (`12s` inactivity timeout) to detect silent peer drops quickly.
  - Displays a dedicated **Connection lost** modal popup (`#disconnect-modal-backdrop`) with the specific cause; auto-closes if the peer reconnects.
  - **Host room code preserved:** on disconnection (whether detected by heartbeat, remote close, or local disconnect), the host device **never changes its room code** and stays ready in `HOST_WAITING` so the guest can reconnect immediately (only **Regenerate** creates a new code).

## [0.11.0] - 2026-12-29

### Added
- **AUTO connection mode (Local/P2P → automatic TURN fallback):**
  - Added **Auto (Recommended)** as the default mode in the pairing screen (full-width `span-2` card above **Nearby** and **Remote**).
  - When joining a room in **Auto** mode, AirDeck attempts a fast direct/local P2P connection first (`6s` timeout, STUN/LAN only); if it times out or ICE fails, it automatically falls back via `FALLBACK_RELAY -> CONNECTING_RELAY` using the configured **Cloudflare Worker** or **Metered.ca** TURN profile.
  - Shows the compact TURN status bar and **Configure remote access** modal trigger in both **Auto** and **Remote** modes.
- **Interactive Screen Wake Lock (always-on screen):**
  - Converted the header **`Wake` / `Wake off`** chip (`#wakelock-badge`) into a 1-tap toggle synced with `settings.wakeLockEnabled`.
  - Added automatic first-gesture (`pointerdown`) retry in `WakeLockManager` for browsers that block Wake Lock requests before user interaction.

### Fixed
- **Guest room code no longer overwritten before connecting:** entering a room code in **Join a Room** keeps the device's own room code unchanged while dialing or if the connection fails; `roomCode` and the displayed room badge/QR update **only** once the WebRTC `DataChannel` actually opens.

## [0.10.0] - 2026-12-28

### Added
- **1-click fullscreen viewer for shared screen:**
  - Click directly on the remote `<video>` element (`#screen-video`) to enter or exit fullscreen immediately.
  - Added floating **`Fullscreen` / `Exit`** overlay button in the bottom-right corner of the player (`#btn-screen-fs-overlay`, touch target ≥ 44px, expand/compress SVG icons, `safe-area-inset-*` aware).
  - Kept icon, label, and `aria-pressed` state synchronized across the overlay and **`Schermo Intero` / `Esci da Schermo Intero`** button via `fullscreenchange`, `webkitfullscreenchange`, `webkitbeginfullscreen`/`webkitendfullscreen`, and `Escape`.
  - Added adaptive CSS **pseudo-fullscreen** fallback (`.is-pseudo-fullscreen`) when native Fullscreen APIs are unavailable or restricted (e.g., WebViews / iOS Standalone), auto-exiting when the remote stream ends.
- **Documentation overhaul (English):** refreshed `README.md`, `docs/ARCHITECTURE.md`, `tests/README.md`, `THIRD_PARTY_LICENSES.md`, and `CHANGELOG.md` with badges, embedded screenshots, Mermaid diagrams, and updated `v0.10.0` details.

## [0.9.1] - 2026-12-28

### Changed
- Simplified the TURN modal to **2 symmetric tabs**: renamed `"Automatico (Worker)"` to **`Cloudflare Worker`** (badge **`TURN: Cloudflare Worker`**) and removed the redundant manual Cloudflare tab, keeping **Cloudflare Worker** and **Metered.ca**.

## [0.9.0] - 2026-12-28

### Added
- **Cloudflare Worker dynamic TURN integration:**
  - Added a dedicated Worker URL tab with **Save and use**, **Test endpoint**, and **Delete data** buttons.
  - Persists `workerUrl` independently in `localStorage` (`airdeck_turn_profiles`) without affecting manual profiles.
  - Fetches `iceServers` on demand in **Remote** mode, normalizes `data.iceServers ?? data` (single object or array), deduplicates default STUN URLs, logs no secrets, and falls back gracefully on failure.

## [0.8.1] - 2026-12-28

### Fixed
- Converted `.app-header` from `position: sticky` to `position: fixed` (`top: 0; left: 0; right: 0; z-index: 30`) with matching `padding-top` compensation on `.main-content` so the top bar stays anchored while scrolling on desktop, Android, and iOS Standalone.

## [0.8.0] - 2026-12-28

### Changed
- Replaced the expanded TURN form in the pairing screen with a compact status row (**`Configure remote access`**) and a **multi-provider TURN modal** storing independent profiles in `localStorage` (`airdeck_turn_profiles` / `airdeck_turn_active`).
- Added 1-click provider switching when both profiles are saved, automatic legacy credential migration, and privacy-safe logging (provider label only).

## [0.7.0] - 2026-12-28

### Added
- **Automatic PWA update detection (`createUpdateController()`):** checks `registration.update()` on load, `visibilitychange` (5-minute throttle), and every 30 minutes, comparing remote `CACHE_NAME` in `sw.js` (`cache: 'no-store'`).
- Non-blocking **"Update available — Update now"** banner and manual **"Check for updates"** button in the **Technical** tab.
- Pure helpers `extractCacheVersion()` and `isNewerVersion()` in `js/config.js`, plus `SKIP_WAITING` listener in `sw.js`.

## [0.6.1] - 2026-12-28

### Changed
- Added free **`stun:stun.cloudflare.com:3478`** as primary default STUN server in `DEFAULT_STUN_SERVERS` alongside Google STUN redundancy.
- Updated recommended TURN placeholder to TLS port 5349/443 for restrictive mobile networks.

## [0.6.0] - 2026-12-28

### Changed
- Simplified connection UI to **2 modes**: **Nearby** (*same Wi-Fi or Hotspot*) and **Remote** (*different networks or 4G/5G*).
- Stored TURN credentials strictly in `localStorage` with an explicit warning when unconfigured and zero secret logging.
- Migrated legacy `auto`/`offline` preferences cleanly to `direct`.

## [0.5.1] - 2026-12-24

### Changed
- Isolated PWA scope in `manifest.json` (`id`, `start_url`, `scope` set to `/AirDeck/`) for safe GitHub Pages hosting.
- Added `mobile-web-app-capable`, always-visible **Install App** flow with platform fallback guidance, and explicit `console.warn('SW registration failed:', err)`.

## [0.5.0] - 2026-12-21

### Added
- **Offline Direct mode (`js/offlinePeer.js`):** server-less `RTCPeerConnection({ iceServers: [] })` with `3s` ICE gathering timeout, gzip + Base64url SDP compression (`CompressionStream('gzip')`), and guided 3-step Offer/Answer QR flow.
- Full Service Worker offline precache including best-effort CDN asset caching via `Promise.allSettled`.

## [0.4.2] - 2026-12-19

### Changed
- Shrunk PiP Keep-Alive `<canvas>` to an ultra-compact **`160x32` dark pill** updated every 2 seconds (`"AirDeck"` + pulsing green status dot, no numeric timer).

## [0.4.1] - 2026-12-19

### Fixed
- Pre-initialized PiP Keep-Alive canvas/video as soon as sharing starts and called `webkitSetPresentationMode('picture-in-picture')` / `requestPictureInPicture()` **synchronously** inside the click handler to preserve the iOS WebKit user-activation token.

## [0.4.0] - 2026-12-19

### Added
- **Plan B PiP Keep-Alive (`PipKeepAlive`):** on-demand canvas → `captureStream(15)` → Picture-in-Picture toggle while sharing, with automatic cleanup on stop / `videoTrack.ended` / disconnect.

## [0.3.0] - 2026-12-19

### Added
- **Non-Safari iOS browser detection (`isNonSafariIOS()`):** flags `CriOS`, `FxiOS`, `EdgiOS`, `OPiOS`, `DuckDuckGo`, `Brave` (`navigator.brave`), and WKWebViews missing `Safari/`, displaying a non-blocking warning banner with **Copy link** and **Close**.

## [0.2.1] - 2026-12-19

### Changed
- Replaced the silent WAV loop with **VoIP Microphone Keep-Alive** (combines `getDisplayMedia()` video with optional `getUserMedia({ audio: true })`, muted by default on the receiver) and immediate track release on stop.

### Removed
- Removed `SilentAudioKeepAlive` / `buildSilentWavDataUri`.

## [0.2.0] - 2026-12-19

### Added
- Initial iOS background Keep-Alive, **Screen Wake Lock**, and **3-second ICE freeze tolerance** (`MEDIA_ICE_GRACE_MS = 3000`) on `visibilitychange` resume.

## [0.1.2] - 2026-12-19

### Fixed
- Reserved `#screen-video` strictly for `remoteStream` (no local mirror loop), validated active video tracks before `peer.call()`, and added dedicated `MediaConnection` ICE diagnostics.

## [0.1.1] - 2026-12-19

### Fixed
- Added automatic signaling reconnection with exponential backoff (`1s / 2s / 4s / 8s`) on `visibilitychange` / `pageshow`, decoupling active P2P and screen mirroring sessions from temporary signaling drops.

## [0.1.0] - 2026-12-19

### Added
- Initial pre-release of **AirDeck** (Zero-Build Vanilla HTML5/CSS3/ES6+ PWA) with QR pairing, hybrid `ConnectionFSM`, binary chunked file transfers with backpressure, shared clipboard, screen mirroring, Technical diagnostics panel, PWA icons/manifest/SW, cross-platform start scripts, documentation, and CLI test suite.

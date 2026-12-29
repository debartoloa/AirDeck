# CLI Test Suite — AirDeck

This directory contains the automated command-line verification suite for **AirDeck** (`v0.11.0`):

- **`unit_tests.mjs`** — Pure Node.js ES module unit tests (**29 tests**) covering:
  - Room code generation, normalization, and validation (`config.js`).
  - Binary 8-byte chunk packet encoding/decoding & truncation guards (`transfer.js`).
  - `ConnectionFSM` transition rules & `DiagnosticLogger` ring buffer (`fsm.js`).
  - `ConnectionManager` signaling backoff retries, active P2P preservation, deferred guest room code assignment (only on `DataChannel` open), **Auto** local-to-TURN fallback, and `OfflinePeer` integration (`connection.js`, `offlinePeer.js`).
  - `ScreenManager` incoming call handling, VoIP stream combination, stop cleanup, 3-second ICE grace tolerance, synchronous `PipKeepAlive` toggle, and `toggleFullscreen()` native + pseudo-fullscreen fallback (`screen.js`).
  - `isNonSafariIOS()` browser detection (`config.js`).
  - Independent Cloudflare Worker & Metered.ca TURN profiles in `localStorage`, credential log privacy, `normalizeIceServersResponse()`, and `mergeIceServers()` deduplication (`storage.js`, `config.js`).
  - `extractCacheVersion()` and `isNewerVersion()` SemVer update detection (`config.js`).
- **`run_all.sh`** — Single end-to-end runner executing:
  1. Required PWA file presence check.
  2. `manifest.json` and `.well-known/assetlinks.json` validation (PNG-only icons, separate `any`/`maskable` entries, isolated `/AirDeck/` scope, narrow/wide screenshots).
  3. Inline Base64 `apple-touch-icon`, `mobile-web-app-capable`, explicit SW error logging, and `v0.11.0` version alignment across project files.
  4. JavaScript syntax verification (`node --check`) on all `js/*.js` files and `sw.js`.
  5. Full `unit_tests.mjs` run.
  6. CDN HTTP `200` reachability checks (`peerjs@1.5.5`, `qrcode-generator@1.4.4`).
  7. Local Python HTTP server smoke test across core routes.

## Usage

```bash
chmod +x tests/run_all.sh
./tests/run_all.sh
```

The latest run log is written to `tests/output/last_run.log` (git-ignored via `.gitignore`).

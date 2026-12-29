<div align="center">

<img src="./assets/icons/icon-192.png" alt="AirDeck Logo" width="96" height="96" />

# AirDeck

**Cross-platform WebRTC PWA for instant P2P file transfer, shared clipboard, and 1-click fullscreen screen mirroring.**

*Zero build step · Zero frameworks · Pure HTML5, CSS3 & Vanilla ES6+ Modules*

<p>
  <a href="https://debartoloa.github.io/AirDeck/"><img src="https://img.shields.io/badge/Live_Demo-GitHub_Pages-2563eb?style=for-the-badge&logo=github&logoColor=white" alt="Live Demo" /></a>
  <img src="https://img.shields.io/badge/version-v0.12.0-0ea5e9?style=for-the-badge" alt="Version v0.12.0" />
  <img src="https://img.shields.io/badge/PWA-Zero--Build-16a34a?style=for-the-badge&logo=pwa&logoColor=white" alt="Zero-Build PWA" />
  <img src="https://img.shields.io/badge/WebRTC-P2P_%2F_TURN-6366f1?style=for-the-badge&logo=webrtc&logoColor=white" alt="WebRTC" />
  <img src="https://img.shields.io/badge/tests-30%2F30_passing-16a34a?style=for-the-badge" alt="30/30 Tests Passing" />
  <a href="./THIRD_PARTY_LICENSES.md"><img src="https://img.shields.io/badge/license-MIT-475569?style=for-the-badge" alt="MIT License" /></a>
</p>

<p>
  <a href="#-live-demo--screenshots">Screenshots</a> ·
  <a href="#-key-features">Features</a> ·
  <a href="#-architecture-at-a-glance">Architecture</a> ·
  <a href="#-connection-modes--turn">Connection Modes</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-cli-test-suite">Tests</a>
</p>

</div>

---

## Live Demo & Screenshots

> **Open AirDeck directly in your browser:** **[https://debartoloa.github.io/AirDeck/](https://debartoloa.github.io/AirDeck/)**  
> Works on Android, iOS/iPadOS, Windows, macOS, Linux, and ChromeOS. Install it as a standalone app from the in-app **Install App** button.

<table>
  <tr>
    <th align="center">Desktop View (Wide)</th>
    <th align="center">Mobile View (Narrow)</th>
  </tr>
  <tr>
    <td align="center" width="68%">
      <img src="./assets/img/screenshot-wide.png" alt="AirDeck Desktop Interface" width="100%" />
    </td>
    <td align="center" width="32%">
      <img src="./assets/img/screenshot-narrow.png" alt="AirDeck Mobile Interface" width="220" />
    </td>
  </tr>
</table>

---

## Key Features

| Area | Capabilities |
| :--- | :--- |
| **Instant Pairing** | Auto-generated 6-character room code, crisp inline **SVG QR Code**, direct shareable URL (`?room=XXXXXX`), manual code join, Web Share API, and periodic **ping/pong heartbeat watchdog** with disconnection alert modal (preserving the host's room code). |
| **Bidirectional File Transfer** | Reliable, ordered `RTCDataChannel` with configurable **16 / 32 / 64 KB** binary chunking, strict **backpressure** (`bufferedAmountLowThreshold = 256 KB`), drag & drop multi-file queue, live progress/speed (`MB/s`), cancel support, and optional auto-download. |
| **Shared Clipboard** | Send text snippets, notes, and links instantly in both directions with a session history and 1-click copy. |
| **Screen Mirroring** | Unidirectional `getDisplayMedia()` streaming with seamless role swap (`screen-takeover`), optional system audio, **Picture-in-Picture**, and **1-click fullscreen** (click directly on the video or the floating **Fullscreen / Exit** overlay button) with WebKit, iOS `<video>`, and adaptive CSS pseudo-fullscreen fallback. |
| **iOS Background Resilience** | Automatic detection of non-Safari iOS browsers (`WKWebView`), optional **VoIP Microphone Keep-Alive**, on-demand **160x32 PiP Keep-Alive** canvas pill, 1-tap header **Screen Wake Lock** toggle (`Wake` / `Wake off` with `visibilitychange` & first-gesture retry), signaling backoff retries (`1s / 2s / 4s / 8s`), and a **3-second ICE freeze tolerance**. |
| **Auto-Updating PWA** | Network-First Service Worker (`airdeck-v0.12.0`) with isolated `/AirDeck/` scope, full offline app-shell precache, automatic update checks (on load, `visibilitychange`, and every 30 min), non-blocking **Update Available** banner, and manual check button. |
| **Technical Diagnostics** | Live FSM & ICE state readout, detected transport type (`P2P Local`, `P2P Direct`, `Cloud Relay`), RTT latency, ICE candidates, TX/RX byte counters, timestamped event log (copy/clear), and custom signaling/STUN/TURN settings. |

---

## Architecture at a Glance

```mermaid
flowchart LR
    subgraph DeviceA["Device A (Host)"]
        UI_A["Vanilla UI + QR"]
        CM_A["ConnectionManager\n+ ConnectionFSM"]
        TM_A["TransferManager\n(8B header + backpressure)"]
        SM_A["ScreenManager\n(Mirroring + 1-Click FS)"]
    end

    subgraph Infra["Signaling & NAT Traversal"]
        SIG["PeerJS Signaling\n(Cloud or Self-Hosted)"]
        STUN["Cloudflare / Google STUN"]
        TURN["Optional User TURN\n(Cloudflare Worker / Metered.ca)"]
    end

    subgraph DeviceB["Device B (Guest)"]
        UI_B["Vanilla UI + QR"]
        CM_B["ConnectionManager\n+ ConnectionFSM"]
        TM_B["TransferManager"]
        SM_B["ScreenManager"]
    end

    CM_A <-->|"SDP / ICE"| SIG <-->|"SDP / ICE"| CM_B
    CM_A -.-> STUN -.-> CM_B
    TM_A <==>|"RTCDataChannel (Binary + JSON)"| TM_B
    SM_A ==>|"MediaConnection (Video + Audio)"| SM_B
    CM_A -.->|"Fallback on strict NAT / 4G/5G"| TURN -.-> CM_B
```

> For the complete state machine diagram, binary chunk packet layout, Keep-Alive pipeline, and Service Worker update flow, see **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)**.

---

## Connection Modes & TURN

AirDeck offers **three clear connection modes**:

| Mode | Best For | Transport Behavior |
| :--- | :--- | :--- |
| **Auto** *(default)* | Any network (LAN, Wi-Fi, or 4G/5G) | Tries **local/direct P2P first** (fast 6s timeout, STUN/LAN only). If unreachable, automatically falls back to your configured **TURN** provider (**Cloudflare Worker** or **Metered.ca**). |
| **Nearby** | Same Wi-Fi, LAN, or Hotspot | Direct WebRTC P2P using free default STUN (`stun:stun.cloudflare.com:3478` + Google STUN redundancy). Zero configuration required. |
| **Remote** | Different networks, 4G/5G, or strict firewalls | Uses WebRTC with your own TURN credentials stored locally in `localStorage`. Falls back to direct P2P with a clear warning if no TURN profile is configured. |

### Multi-Provider TURN Modal (Privacy-First)

When **Auto** or **Remote** is selected, click **Configure remote access** to manage two **independent** profiles saved strictly in your browser (`localStorage`):

1. **Cloudflare Worker** — Fetches short-lived ICE credentials dynamically at connection time (`data.iceServers ?? data`), deduplicates STUN entries, includes a **Test endpoint** button, and falls back gracefully if unreachable.
2. **Metered.ca** — Standard `turns:a.relay.metered.ca:443?transport=tcp` profile with username/password fields.

- **Zero hardcoded secrets:** no TURN credentials are shipped in the repository.
- **One-click switching:** when both profiles are saved, switch directly from the home bar or the modal.
- **Log privacy:** diagnostic logs only record the active provider label (e.g., `TURN active: Cloudflare Worker`) — never usernames, passwords, or relay URLs.

<details>
<summary><strong>How to create credentials — Option 1: Cloudflare Worker (Recommended)</strong></summary>

Cloudflare Realtime TURN generates short-lived ICE credentials on demand so no permanent password is ever stored in your browser.

1. **Create a TURN Key in Cloudflare**
   - Sign in to the [Cloudflare Dashboard](https://dash.cloudflare.com/).
   - Go to **Realtime → TURN Server** and click **Create** (free tier available).
   - Copy your **TURN Key ID** (`TURN_KEY_ID`) and **API Token** (`API_TOKEN`).

2. **Create a Cloudflare Worker**
   - Go to **Workers & Pages → Create → Create Worker**, give it a name (e.g. `airdeck-turn`), and deploy the starter code.
   - Open your Worker's **Settings → Variables and Secrets** and add:
     - `TURN_KEY_ID` *(Secret or Text)*
     - `API_TOKEN` *(Secret)*

3. **Paste the Worker Code**
   - Click **Edit code**, replace the default script with the snippet below, and click **Deploy**:

```js
export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*', // Restrict to https://<user>.github.io in production
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Content-Type': 'application/json'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.API_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ttl: 86400 })
    });

    const body = await res.text();
    return new Response(body, { status: res.status, headers: cors });
  }
};
```

4. **Connect it in AirDeck**
   - Copy your Worker URL (e.g. `https://airdeck-turn.<your-subdomain>.workers.dev`).
   - In AirDeck, select **Remote → Configure remote access → Cloudflare Worker**.
   - Paste the URL, click **Test endpoint** (expect `OK — credentials received`), then click **Save and use**.

</details>

<details>
<summary><strong>How to create credentials — Option 2: Metered.ca</strong></summary>

Metered.ca provides quick static TURN credentials with a free Open Relay tier — no Worker deployment needed.

1. **Create an account**
   - Sign up on [Metered.ca Open Relay](https://www.metered.ca/tools/openrelay/) and confirm your email.

2. **Copy your TURN credentials**
   - From the Metered dashboard, open the **TURN Server / Open Relay** credentials view.
   - Note the following values:
     - **Server URL:** `turns:a.relay.metered.ca:443?transport=tcp` *(recommended for 4G/5G and strict firewalls)*
     - **Username:** generated username string
     - **Credential / Password:** generated password string

3. **Connect it in AirDeck**
   - In AirDeck, select **Remote → Configure remote access → Metered.ca**.
   - Verify the **TURN Server URL**, paste your **Username** and **Credential / Password**, and click **Save and use**.

</details>

> **Note on Offline Direct Mode:** `js/offlinePeer.js` (100% server-less manual SDP/QR handshake over hotspot) remains included and covered by unit tests, while kept hidden from the main pairing view to keep the UX streamlined.

---

## Project Structure

```text
AirDeck/
├── index.html                  # PWA shell, iOS standalone meta, inline Base64 apple-touch-icon
├── manifest.json               # Web App Manifest (isolated /AirDeck/ scope, PNG icons + screenshots)
├── sw.js                       # Network-First Service Worker (airdeck-v0.12.0) with offline precache
├── .nojekyll                   # Enables serving .well-known/ on GitHub Pages
├── .well-known/assetlinks.json # Android TWA Digital Asset Links placeholder
├── css/
│   └── style.css               # 3-level semantic design system & iOS-safe layout
├── js/
│   ├── app.js                  # App bootstrap, SW registration & automatic update controller
│   ├── config.js               # Constants, APP_VERSION, STUN defaults & pure utility helpers
│   ├── storage.js              # localStorage persistence (settings + multi-provider TURN profiles)
│   ├── fsm.js                  # Explicit ConnectionFSM & DiagnosticLogger ring buffer
│   ├── wakeLock.js             # Screen Wake Lock with visibilitychange re-acquisition
│   ├── offlinePeer.js          # Server-less RTCPeerConnection (iceServers: [] + gzip SDP)
│   ├── connection.js           # ConnectionManager (Nearby / Remote TURN / Signaling backoff)
│   ├── transfer.js             # TransferManager (8B binary framing, backpressure, clipboard)
│   ├── screen.js               # ScreenManager (mirroring, 1-click FS, PiP/VoIP keep-alive)
│   └── ui.js                   # DOM controller, SVG QR renderer & Technical diagnostics panel
├── assets/
│   ├── icons/                  # icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
│   └── img/                    # screenshot-wide.png, screenshot-narrow.png
├── docs/
│   └── ARCHITECTURE.md         # FSM diagram, wire protocol, mirroring & PWA update internals
├── tests/
│   ├── README.md               # CLI test suite documentation
│   ├── unit_tests.mjs          # Node.js ES module unit tests (30 tests)
│   └── run_all.sh              # End-to-end static, syntax, CDN & HTTP smoke test runner
├── start.bat                   # Local dev server launcher (Windows)
├── start.sh                    # Local dev server launcher (Linux / macOS)
├── THIRD_PARTY_LICENSES.md     # Open-source license attributions (MIT)
└── CHANGELOG.md                # Release history (Keep a Changelog / SemVer)
```

---

## Quick Start

No build tools or `npm install` are required. Serve the repository over HTTP/HTTPS locally:

- **Windows:** double-click `start.bat` (starts Python HTTP server on `http://localhost:8080/` and prompts to open the browser).
- **Linux / macOS:**
  ```bash
  chmod +x start.sh
  ./start.sh
  ```

> **Secure Context Notice:** Service Worker registration, Screen Wake Lock, and `getDisplayMedia()` require `https://` or `http://localhost`.

### Custom PeerServer Signaling

Open the **Technical** tab to switch signaling from the default PeerJS Cloud server to your own **PeerServer** instance (`ws://` or `wss://`) by setting host, port, path (`/peerjs`), and TLS.

---

## CLI Test Suite

Run the full automated verification suite from the repository root:

```bash
chmod +x tests/run_all.sh
./tests/run_all.sh
```

The runner checks required PWA files, `manifest.json` & `.well-known/assetlinks.json` compliance, inline Base64 `apple-touch-icon`, `v0.12.0` version alignment, `node --check` syntax on all JS files, all **30 unit tests**, CDN HTTP 200 reachability, and local HTTP smoke routes. See **[`tests/README.md`](./tests/README.md)** for details.

---

## Documentation & License

- **[Architecture Guide](./docs/ARCHITECTURE.md)** — FSM lifecycle, wire protocol, mirroring keep-alive & fullscreen fallback, PWA update flow.
- **[CLI Test Suite](./tests/README.md)** — Verification checks and unit test coverage.
- **[Changelog](./CHANGELOG.md)** — Full version history following *Keep a Changelog* and *SemVer*.
- **[Third-Party Licenses](./THIRD_PARTY_LICENSES.md)** — External CDN dependencies (`PeerJS 1.5.5` and `qrcode-generator 1.4.4`), both **MIT-licensed**.

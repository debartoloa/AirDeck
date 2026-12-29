/**
 * AirDeck core configuration and pure utility helpers.
 * Version must remain aligned across sw.js, index.html, CHANGELOG.md, README.md, and Git tag.
 */
export const APP_VERSION = '0.12.0';
export const APP_NAME = 'AirDeck';

export const ROOM_PREFIX = 'airdeck-room-';
export const GUEST_PREFIX = 'airdeck-guest-';

// Unambiguous uppercase alphanumeric alphabet (excludes I, O, 0, 1)
export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

// Transfer defaults (16KB - 64KB chunking range with strict backpressure)
export const CHUNK_SIZE_BYTES = 32 * 1024;
export const BUFFER_LOW_THRESHOLD = 256 * 1024;
export const BUFFER_HIGH_WATERMARK = 1024 * 1024;

// Connection timeouts, heartbeat watchdog, signaling backoff retries, ICE grace period, and stats polling
export const AUTO_DIRECT_TIMEOUT_MS = 6000;
export const DIRECT_CONNECT_TIMEOUT_MS = 12000;
export const RELAY_CONNECT_TIMEOUT_MS = 15000;
export const HEARTBEAT_INTERVAL_MS = 5000;
export const HEARTBEAT_TIMEOUT_MS = 12000;
export const STATS_POLL_INTERVAL_MS = 2000;
export const SIGNALING_RETRY_DELAYS_MS = Object.freeze([1000, 2000, 4000, 8000]);
export const MEDIA_ICE_GRACE_MS = 3000;

export const DEFAULT_STUN_SERVERS = Object.freeze([
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302'
]);

/**
 * Generates a readable 6-character room code.
 * Uses crypto.getRandomValues when available, falling back to Math.random.
 */
export function generateRoomCode(length = ROOM_CODE_LENGTH) {
  const chars = [];
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) {
      chars.push(ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length]);
    }
  } else {
    for (let i = 0; i < length; i += 1) {
      chars.push(ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)]);
    }
  }
  return chars.join('');
}

/**
 * Normalizes user-typed or URL-extracted room codes.
 */
export function normalizeRoomCode(input) {
  if (typeof input !== 'string') return '';
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

/**
 * Validates whether a normalized room code matches the expected format.
 */
export function isValidRoomCode(code) {
  if (typeof code !== 'string' || code.length !== ROOM_CODE_LENGTH) return false;
  for (let i = 0; i < code.length; i += 1) {
    if (!ROOM_ALPHABET.includes(code[i])) return false;
  }
  return true;
}

/**
 * Builds a clean shareable room URL compatible with GitHub Pages subpaths and localhost.
 */
export function buildRoomUrl(roomCode) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', normalizeRoomCode(roomCode));
  return url.toString();
}

/**
 * Detects a friendly device label and platform descriptor.
 */
export function detectDeviceProfile() {
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  let platform = 'Web';
  let type = 'desktop';

  if (/iPad/i.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    platform = 'iPadOS';
    type = 'tablet';
  } else if (/iPhone|iPod/i.test(ua)) {
    platform = 'iOS';
    type = 'mobile';
  } else if (/Android/i.test(ua)) {
    platform = 'Android';
    type = /Mobile/i.test(ua) ? 'mobile' : 'tablet';
  } else if (/CrOS/i.test(ua)) {
    platform = 'ChromeOS';
  } else if (/Windows/i.test(ua)) {
    platform = 'Windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    platform = 'macOS';
  } else if (/Linux/i.test(ua)) {
    platform = 'Linux';
  }

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return {
    name: `${platform} (${browser})`,
    platform,
    browser,
    type
  };
}

const IOS_THIRD_PARTY_BROWSER_RE = /(CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Brave)/i;

/**
 * Returns true when running on iOS/iPadOS inside a non-Safari browser (WKWebView).
 * Handles third-party UA tokens, missing `Safari/` token, and Brave's `navigator.brave`.
 */
export function isNonSafariIOS(nav = (typeof navigator !== 'undefined' ? navigator : null)) {
  if (!nav) return false;
  const ua = String(nav.userAgent || '');
  const platform = String(nav.platform || '');
  const maxTouchPoints = Number(nav.maxTouchPoints) || 0;

  const isIOS = /iP(hone|ad|od)/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  if (!isIOS) return false;

  const hasBraveObject = Boolean(nav.brave);
  const hasThirdPartyToken = IOS_THIRD_PARTY_BROWSER_RE.test(ua);
  const missingSafariToken = !/Safari\//i.test(ua);

  return hasBraveObject || hasThirdPartyToken || missingSafariToken;
}

/**
 * Returns a human-readable diagnostic descriptor for the current browser environment.
 */
export function detectIOSBrowserStatus(nav = (typeof navigator !== 'undefined' ? navigator : null)) {
  if (!nav) return 'Web (sconosciuto)';
  const ua = String(nav.userAgent || '');
  const platform = String(nav.platform || '');
  const maxTouchPoints = Number(nav.maxTouchPoints) || 0;
  const isIOS = /iP(hone|ad|od)/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);

  if (isIOS) {
    return isNonSafariIOS(nav) ? 'iOS - Non-Safari' : 'iOS - Safari';
  }
  const profile = detectDeviceProfile();
  return `${profile.platform} - ${profile.browser}`;
}

/**
 * Formats byte counts into compact human-readable Italian-friendly units.
 */
export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const scaled = value / (1024 ** idx);
  const decimals = idx === 0 ? 0 : (scaled >= 100 ? 0 : 1);
  return `${scaled.toFixed(decimals)} ${units[idx]}`;
}

/**
 * Formats transfer throughput in MB/s or KB/s.
 */
export function formatSpeed(bytesPerSec) {
  const value = Number(bytesPerSec);
  if (!Number.isFinite(value) || value <= 0) return '0 KB/s';
  if (value >= 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${(value / 1024).toFixed(0)} KB/s`;
}

/**
 * Extracts semantic version string from Service Worker CACHE_NAME declaration.
 * Pure helper exported for unit testing.
 */
export function extractCacheVersion(swSource) {
  const match = String(swSource || '').match(/CACHE_NAME\s*=\s*['"]airdeck-v(\d+\.\d+\.\d+)['"]/);
  return match ? match[1] : null;
}

/**
 * Returns true if `remoteVersion` is strictly newer than `currentVersion` (SemVer X.Y.Z).
 * Pure helper exported for unit testing.
 */
export function isNewerVersion(remoteVersion, currentVersion = APP_VERSION) {
  const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10));
  const r = parse(remoteVersion);
  const c = parse(currentVersion);
  if (r.length !== 3 || c.length !== 3 || r.some(Number.isNaN) || c.some(Number.isNaN)) {
    return false;
  }
  for (let i = 0; i < 3; i += 1) {
    if (r[i] > c[i]) return true;
    if (r[i] < c[i]) return false;
  }
  return false;
}

/**
 * Normalizes a Worker JSON response containing ICE servers (single object or array).
 * Pure helper exported for unit testing.
 */
export function normalizeIceServersResponse(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Risposta JSON ICE server non valida.');
  }
  const raw = data.iceServers ?? data;
  const list = Array.isArray(raw) ? raw : [raw];
  const valid = list.filter((entry) => entry && typeof entry === 'object' && entry.urls);
  if (valid.length === 0) {
    throw new Error('Nessun ICE server valido nella risposta del Worker.');
  }
  return valid;
}

/**
 * Merges default STUN URLs with Worker-provided ICE servers, avoiding duplicate STUN URLs.
 * Pure helper exported for unit testing.
 */
export function mergeIceServers(defaultStunUrls, fetchedServers = []) {
  const seenUrls = new Set();
  const collectUrl = (u) => String(u || '').trim().toLowerCase();

  for (const srv of fetchedServers) {
    const urls = Array.isArray(srv?.urls) ? srv.urls : [srv?.urls];
    for (const u of urls) {
      if (u) seenUrls.add(collectUrl(u));
    }
  }

  const dedupedStun = (Array.isArray(defaultStunUrls) ? defaultStunUrls : [])
    .map((u) => String(u || '').trim())
    .filter((u) => u && !seenUrls.has(collectUrl(u)));

  const result = [];
  if (dedupedStun.length > 0) {
    result.push({ urls: dedupedStun });
  }
  for (const srv of fetchedServers) {
    result.push(srv);
  }
  return result;
}

/**
 * Escapes HTML special characters for safe text rendering (fallback helper).
 */
export function safeText(value) {
  return String(value ?? '');
}

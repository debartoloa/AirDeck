/**
 * Persistent settings storage with safe fallback when localStorage is unavailable.
 */
import { DEFAULT_STUN_SERVERS, detectDeviceProfile } from './config.js';

const STORAGE_KEY = 'airdeck_settings_v1';

let memoryFallback = null;

function createDefaultSettings() {
  const profile = detectDeviceProfile();
  return {
    deviceName: profile.name,
    connectionMode: 'direct',    // 'direct' (Vicino) | 'relay' (A distanza)
    signalingMode: 'default',    // 'default' | 'custom'
    signalingHost: '',
    signalingPort: 443,
    signalingPath: '/peerjs',
    signalingSecure: true,
    stunUrls: [...DEFAULT_STUN_SERVERS],
    turnUrl: '',
    turnUsername: '',
    turnCredential: '',
    autoDownload: true,
    wakeLockEnabled: true,
    chunkSizeKb: 32              // 16 | 32 | 64
  };
}

function normalizeSettings(raw) {
  const defaults = createDefaultSettings();
  const merged = { ...defaults, ...(raw && typeof raw === 'object' ? raw : {}) };

  // Migrate legacy modes ('auto', 'offline') cleanly to 'direct' (Vicino)
  if (merged.connectionMode === 'auto' || merged.connectionMode === 'offline') {
    merged.connectionMode = 'direct';
  }
  if (!['direct', 'relay'].includes(merged.connectionMode)) {
    merged.connectionMode = 'direct';
  }
  if (!['default', 'custom'].includes(merged.signalingMode)) {
    merged.signalingMode = 'default';
  }

  merged.deviceName = String(merged.deviceName || defaults.deviceName).trim().slice(0, 48) || defaults.deviceName;
  merged.signalingHost = String(merged.signalingHost || '').trim();
  const parsedPort = Number(merged.signalingPort);
  merged.signalingPort = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 443;
  merged.signalingPath = String(merged.signalingPath || '/peerjs').trim() || '/peerjs';
  if (!merged.signalingPath.startsWith('/')) {
    merged.signalingPath = `/${merged.signalingPath}`;
  }
  merged.signalingSecure = Boolean(merged.signalingSecure);

  if (Array.isArray(merged.stunUrls)) {
    merged.stunUrls = merged.stunUrls.map((u) => String(u).trim()).filter((u) => /^stuns?:/i.test(u));
  } else if (typeof merged.stunUrls === 'string') {
    merged.stunUrls = merged.stunUrls
      .split(/[\n,;]+/)
      .map((u) => u.trim())
      .filter((u) => /^stuns?:/i.test(u));
  } else {
    merged.stunUrls = [...DEFAULT_STUN_SERVERS];
  }
  if (merged.stunUrls.length === 0) {
    merged.stunUrls = [...DEFAULT_STUN_SERVERS];
  }

  merged.turnUrl = String(merged.turnUrl || '').trim();
  merged.turnUsername = String(merged.turnUsername || '').trim();
  merged.turnCredential = String(merged.turnCredential || '').trim();

  merged.autoDownload = Boolean(merged.autoDownload);
  merged.wakeLockEnabled = Boolean(merged.wakeLockEnabled);

  const chunkKb = Number(merged.chunkSizeKb);
  merged.chunkSizeKb = [16, 32, 64].includes(chunkKb) ? chunkKb : 32;

  return merged;
}

export function loadSettings() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return normalizeSettings(JSON.parse(raw));
      }
    }
  } catch {
    // Fallback to memory storage when localStorage is blocked (e.g., strict privacy mode)
  }
  return normalizeSettings(memoryFallback);
}

export function saveSettings(partial) {
  const next = normalizeSettings({ ...loadSettings(), ...(partial || {}) });
  memoryFallback = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Non-fatal: keep settings in memory for the current session
  }
  return next;
}

export function resetSettings() {
  const defaults = createDefaultSettings();
  memoryFallback = defaults;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return defaults;
}

/**
 * Removes saved TURN credentials from localStorage while keeping other settings intact.
 */
export function clearTurnCredentials() {
  return saveSettings({
    turnUrl: '',
    turnUsername: '',
    turnCredential: ''
  });
}

/**
 * Checks whether a TURN relay configuration is present and syntactically valid.
 */
export function hasValidTurnConfig(settings) {
  if (!settings || typeof settings !== 'object') return false;
  const url = String(settings.turnUrl || '').trim();
  return /^turns?:.+/i.test(url);
}

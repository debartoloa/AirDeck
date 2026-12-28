/**
 * Persistent settings and multi-provider TURN profile storage
 * (Worker URL, Metered.ca, Cloudflare TURN) with automatic legacy migration
 * and safe memory fallback when localStorage is blocked.
 */
import { DEFAULT_STUN_SERVERS, detectDeviceProfile } from './config.js';

const STORAGE_KEY = 'airdeck_settings_v1';
const TURN_PROFILES_KEY = 'airdeck_turn_profiles';
const TURN_ACTIVE_KEY = 'airdeck_turn_active';

export const TURN_PROVIDERS = Object.freeze({
  worker: Object.freeze({
    id: 'worker',
    label: 'Automatico (Worker)',
    badgeLabel: 'TURN: Automatico (Worker)',
    defaultUrl: 'https://airdeck-turn.debartoloa.workers.dev',
    docsUrl: 'https://developers.cloudflare.com/realtime/turn/'
  }),
  metered: Object.freeze({
    id: 'metered',
    label: 'Metered.ca',
    badgeLabel: 'Attivo: Metered.ca',
    defaultUrl: 'turns:a.relay.metered.ca:443?transport=tcp',
    docsUrl: 'https://www.metered.ca/tools/openrelay/'
  }),
  cloudflare: Object.freeze({
    id: 'cloudflare',
    label: 'Cloudflare',
    badgeLabel: 'Attivo: Cloudflare',
    defaultUrl: 'turns:turn.cloudflare.com:5349?transport=tcp',
    docsUrl: 'https://developers.cloudflare.com/realtime/turn/'
  })
});

let memoryFallback = null;
let memoryTurnProfiles = null;
let memoryTurnActive = null;

function emptyProfile() {
  return { url: '', username: '', credential: '' };
}

function normalizeProfile(raw) {
  if (!raw || typeof raw !== 'object') return emptyProfile();
  return {
    url: String(raw.url || raw.turnUrl || '').trim(),
    username: String(raw.username || raw.turnUsername || '').trim(),
    credential: String(raw.credential || raw.turnCredential || '').trim()
  };
}

function isProfileConfigured(profile) {
  return Boolean(profile && /^turns?:.+/i.test(String(profile.url || '').trim()));
}

function isValidWorkerUrl(url) {
  return /^https?:\/\/.+/i.test(String(url || '').trim());
}

function readStorageItem(key) {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function writeStorageItem(key, value) {
  try {
    if (typeof localStorage !== 'undefined') {
      if (value === null || value === undefined) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, value);
      }
    }
  } catch {
    // Keep state in memory fallback
  }
}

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

function migrateLegacyTurnIfNeeded(profiles, active) {
  const hasAny = isValidWorkerUrl(profiles.workerUrl)
    || isProfileConfigured(profiles.metered)
    || isProfileConfigured(profiles.cloudflare);
  if (hasAny) return { profiles, active, migrated: false };

  const rawSettings = readStorageItem(STORAGE_KEY);
  if (!rawSettings) return { profiles, active, migrated: false };

  try {
    const parsed = JSON.parse(rawSettings);
    const legacy = normalizeProfile({
      url: parsed?.turnUrl,
      username: parsed?.turnUsername,
      credential: parsed?.turnCredential
    });
    if (!isProfileConfigured(legacy)) {
      return { profiles, active, migrated: false };
    }
    const targetId = /cloudflare/i.test(legacy.url) ? 'cloudflare' : 'metered';
    const nextProfiles = {
      ...profiles,
      [targetId]: legacy
    };
    writeStorageItem(TURN_PROFILES_KEY, JSON.stringify(nextProfiles));
    writeStorageItem(TURN_ACTIVE_KEY, targetId);
    memoryTurnProfiles = nextProfiles;
    memoryTurnActive = targetId;
    return { profiles: nextProfiles, active: targetId, migrated: true };
  } catch {
    return { profiles, active, migrated: false };
  }
}

function pickFallbackProvider(profiles) {
  if (isValidWorkerUrl(profiles.workerUrl)) return 'worker';
  if (isProfileConfigured(profiles.metered)) return 'metered';
  if (isProfileConfigured(profiles.cloudflare)) return 'cloudflare';
  return null;
}

function isProviderConfigured(profiles, providerId) {
  if (providerId === 'worker') return isValidWorkerUrl(profiles.workerUrl);
  if (providerId === 'metered') return isProfileConfigured(profiles.metered);
  if (providerId === 'cloudflare') return isProfileConfigured(profiles.cloudflare);
  return false;
}

/**
 * Loads independent Worker URL, Metered.ca, and Cloudflare TURN profiles plus active provider ID.
 */
export function loadTurnState() {
  let profiles = {
    workerUrl: '',
    metered: emptyProfile(),
    cloudflare: emptyProfile()
  };
  let active = null;

  const rawProfiles = readStorageItem(TURN_PROFILES_KEY);
  if (rawProfiles) {
    try {
      const parsed = JSON.parse(rawProfiles);
      profiles = {
        workerUrl: String(parsed?.workerUrl || '').trim(),
        metered: normalizeProfile(parsed?.metered),
        cloudflare: normalizeProfile(parsed?.cloudflare)
      };
    } catch {
      // Keep empty profiles on malformed JSON
    }
  } else if (memoryTurnProfiles) {
    profiles = {
      workerUrl: String(memoryTurnProfiles.workerUrl || '').trim(),
      metered: normalizeProfile(memoryTurnProfiles.metered),
      cloudflare: normalizeProfile(memoryTurnProfiles.cloudflare)
    };
  }

  const rawActive = readStorageItem(TURN_ACTIVE_KEY) ?? memoryTurnActive;
  if (rawActive === 'worker' || rawActive === 'metered' || rawActive === 'cloudflare') {
    active = rawActive;
  }

  const migrated = migrateLegacyTurnIfNeeded(profiles, active);
  profiles = migrated.profiles;
  active = migrated.active;

  if (!active || !isProviderConfigured(profiles, active)) {
    active = pickFallbackProvider(profiles);
  }

  memoryTurnProfiles = profiles;
  memoryTurnActive = active;

  return {
    profiles,
    active,
    configured: {
      worker: isValidWorkerUrl(profiles.workerUrl),
      metered: isProfileConfigured(profiles.metered),
      cloudflare: isProfileConfigured(profiles.cloudflare)
    }
  };
}

/**
 * Saves Cloudflare Worker TURN URL independently inside `airdeck_turn_profiles.workerUrl`.
 */
export function saveWorkerUrl(workerUrl, activate = true) {
  const cleanUrl = String(workerUrl || '').trim();
  const current = loadTurnState();
  const nextProfiles = {
    ...current.profiles,
    workerUrl: cleanUrl
  };

  let nextActive = current.active;
  if (activate && isValidWorkerUrl(cleanUrl)) {
    nextActive = 'worker';
  } else if (nextActive === 'worker' && !isValidWorkerUrl(cleanUrl)) {
    nextActive = pickFallbackProvider(nextProfiles);
  }

  memoryTurnProfiles = nextProfiles;
  memoryTurnActive = nextActive;
  writeStorageItem(TURN_PROFILES_KEY, JSON.stringify(nextProfiles));
  writeStorageItem(TURN_ACTIVE_KEY, nextActive);

  return loadTurnState();
}

/**
 * Saves credentials for a manual TURN provider without touching other profiles.
 */
export function saveTurnProfile(providerId, profileData, activate = true) {
  if (providerId !== 'metered' && providerId !== 'cloudflare') {
    throw new Error(`Provider TURN non valido: ${providerId}`);
  }
  const current = loadTurnState();
  const nextProfile = normalizeProfile(profileData);
  const nextProfiles = {
    ...current.profiles,
    [providerId]: nextProfile
  };

  let nextActive = current.active;
  if (activate && isProfileConfigured(nextProfile)) {
    nextActive = providerId;
  } else if (nextActive === providerId && !isProfileConfigured(nextProfile)) {
    nextActive = pickFallbackProvider(nextProfiles);
  }

  memoryTurnProfiles = nextProfiles;
  memoryTurnActive = nextActive;
  writeStorageItem(TURN_PROFILES_KEY, JSON.stringify(nextProfiles));
  writeStorageItem(TURN_ACTIVE_KEY, nextActive);

  return loadTurnState();
}

/**
 * Deletes credentials for a single provider (worker / metered / cloudflare) while keeping others intact.
 */
export function deleteTurnProfile(providerId) {
  if (providerId !== 'worker' && providerId !== 'metered' && providerId !== 'cloudflare') {
    return loadTurnState();
  }
  const current = loadTurnState();
  const nextProfiles = providerId === 'worker'
    ? { ...current.profiles, workerUrl: '' }
    : { ...current.profiles, [providerId]: emptyProfile() };

  let nextActive = current.active;
  if (nextActive === providerId) {
    nextActive = pickFallbackProvider(nextProfiles);
  }

  memoryTurnProfiles = nextProfiles;
  memoryTurnActive = nextActive;
  writeStorageItem(TURN_PROFILES_KEY, JSON.stringify(nextProfiles));
  writeStorageItem(TURN_ACTIVE_KEY, nextActive);

  return loadTurnState();
}

/**
 * Switches active TURN provider between saved profiles.
 */
export function setActiveTurnProvider(providerId) {
  const current = loadTurnState();
  if (providerId !== 'worker' && providerId !== 'metered' && providerId !== 'cloudflare') {
    memoryTurnActive = null;
    writeStorageItem(TURN_ACTIVE_KEY, null);
    return loadTurnState();
  }
  if (!isProviderConfigured(current.profiles, providerId)) {
    return current;
  }
  memoryTurnActive = providerId;
  writeStorageItem(TURN_ACTIVE_KEY, providerId);
  return loadTurnState();
}

/**
 * Returns the active TURN configuration object or null if none is active/configured.
 */
export function getActiveTurnConfig(fallbackSettings = null) {
  const state = loadTurnState();
  if (state.active === 'worker' && isValidWorkerUrl(state.profiles.workerUrl)) {
    return {
      providerId: 'worker',
      label: TURN_PROVIDERS.worker.label,
      badgeLabel: TURN_PROVIDERS.worker.badgeLabel,
      workerUrl: state.profiles.workerUrl
    };
  }
  if (state.active && isProfileConfigured(state.profiles[state.active])) {
    const profile = state.profiles[state.active];
    return {
      providerId: state.active,
      label: TURN_PROVIDERS[state.active].label,
      badgeLabel: TURN_PROVIDERS[state.active].badgeLabel,
      url: profile.url,
      username: profile.username,
      credential: profile.credential
    };
  }

  if (fallbackSettings && /^turns?:.+/i.test(String(fallbackSettings.turnUrl || '').trim())) {
    const url = String(fallbackSettings.turnUrl).trim();
    const providerId = /cloudflare/i.test(url) ? 'cloudflare' : 'metered';
    return {
      providerId,
      label: TURN_PROVIDERS[providerId].label,
      badgeLabel: TURN_PROVIDERS[providerId].badgeLabel,
      url,
      username: String(fallbackSettings.turnUsername || '').trim(),
      credential: String(fallbackSettings.turnCredential || '').trim()
    };
  }
  return null;
}

/**
 * Returns the first configured manual TURN profile (used as fallback when Worker fetch fails).
 */
export function getFallbackManualTurnConfig() {
  const state = loadTurnState();
  for (const id of ['cloudflare', 'metered']) {
    if (isProfileConfigured(state.profiles[id])) {
      return {
        providerId: id,
        label: TURN_PROVIDERS[id].label,
        url: state.profiles[id].url,
        username: state.profiles[id].username,
        credential: state.profiles[id].credential
      };
    }
  }
  return null;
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
  writeStorageItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function resetSettings() {
  const defaults = createDefaultSettings();
  memoryFallback = defaults;
  writeStorageItem(STORAGE_KEY, null);
  return defaults;
}

/**
 * Removes saved TURN credentials from legacy settings AND all provider profiles.
 */
export function clearTurnCredentials() {
  memoryTurnProfiles = { workerUrl: '', metered: emptyProfile(), cloudflare: emptyProfile() };
  memoryTurnActive = null;
  writeStorageItem(TURN_PROFILES_KEY, null);
  writeStorageItem(TURN_ACTIVE_KEY, null);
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

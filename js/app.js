/**
 * AirDeck Main Entrypoint (v0.9.1).
 * Wires Service Worker (with auto-update check), WakeLock, FSM, ConnectionManager, TransferManager, ScreenManager, and UI.
 */
import {
  APP_VERSION,
  detectIOSBrowserStatus,
  extractCacheVersion,
  isNewerVersion,
  isValidRoomCode,
  normalizeRoomCode
} from './config.js';
import { ConnectionManager } from './connection.js';
import { ConnectionFSM, DiagnosticLogger } from './fsm.js';
import { ScreenManager } from './screen.js';
import { loadSettings, resetSettings, saveSettings } from './storage.js';
import { TransferManager } from './transfer.js';
import { AirDeckUI } from './ui.js';
import { WakeLockManager } from './wakeLock.js';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const UPDATE_CHECK_THROTTLE_MS = 5 * 60 * 1000;

function createUpdateController(logger, onUpdateAvailable) {
  let registration = null;
  let updateNotified = false;
  let lastCheckAt = 0;
  const hadController = typeof navigator !== 'undefined'
    && 'serviceWorker' in navigator
    && Boolean(navigator.serviceWorker.controller);

  const notifyUpdate = (version = null) => {
    if (updateNotified) return;
    updateNotified = true;
    const detail = version ? `v${version}` : 'nuova build';
    logger.info('PWA', `Aggiornamento disponibile (${detail})`);
    if (typeof onUpdateAvailable === 'function') {
      onUpdateAvailable(version);
    }
  };

  const checkForUpdates = async ({ manual = false } = {}) => {
    const now = Date.now();
    if (!manual && now - lastCheckAt < UPDATE_CHECK_THROTTLE_MS) {
      return { ok: true, skipped: true };
    }
    lastCheckAt = now;

    if (!window.isSecureContext) {
      return { ok: false, message: 'Verifica aggiornamenti disponibile solo su HTTPS o localhost.' };
    }

    try {
      if (registration && typeof registration.update === 'function') {
        await registration.update();
      }
      const res = await fetch(`./sw.js?check=${now}`, { cache: 'no-store' });
      if (!res.ok) {
        return { ok: false, message: `Controllo non riuscito (HTTP ${res.status}).` };
      }
      const text = await res.text();
      const remoteVersion = extractCacheVersion(text);
      if (remoteVersion && isNewerVersion(remoteVersion, APP_VERSION)) {
        notifyUpdate(remoteVersion);
        return { ok: true, updateAvailable: true, version: remoteVersion, message: `Nuova versione disponibile: v${remoteVersion}` };
      }
      return { ok: true, updateAvailable: false, version: APP_VERSION, message: `AirDeck è già aggiornato (v${APP_VERSION}).` };
    } catch (err) {
      const detail = err?.message || String(err);
      logger.warn('PWA', 'Errore verifica aggiornamenti', detail);
      return { ok: false, message: `Impossibile verificare aggiornamenti (offline o errore rete).` };
    }
  };

  const register = () => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        notifyUpdate(null);
      }
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          registration = reg;
          logger.info('PWA', `Service Worker attivo (v${APP_VERSION})`, reg.scope);

          if (reg.waiting && hadController) {
            notifyUpdate(null);
          }

          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                notifyUpdate(null);
              }
            });
          });

          // Initial background check shortly after load
          checkForUpdates({ manual: true });
        })
        .catch((err) => {
          console.warn('SW registration failed:', err);
          logger.warn('PWA', 'Registrazione Service Worker non riuscita', err?.message || String(err));
        });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForUpdates({ manual: false });
      }
    });

    setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkForUpdates({ manual: false });
      }
    }, UPDATE_CHECK_INTERVAL_MS);
  };

  const applyUpdate = () => {
    if (registration && registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    window.location.reload();
  };

  return { register, checkForUpdates, applyUpdate };
}

function bootstrap() {
  const logger = new DiagnosticLogger(250);
  const fsm = new ConnectionFSM(logger);
  let settings = loadSettings();
  let ui = null;

  const wakeLockManager = new WakeLockManager({
    enabled: settings.wakeLockEnabled,
    logger,
    onStatusChange: (status) => {
      if (ui) ui.renderWakeLockStatus(status);
    }
  });

  let transferManager = null;
  let screenManager = null;
  const updateController = createUpdateController(logger, (version) => {
    if (ui) ui.showUpdateBanner(version);
  });

  const connectionManager = new ConnectionManager({
    fsm,
    logger,
    settings,
    onEvent: (eventType, payload) => {
      if (eventType === 'room' && ui) {
        ui.renderRoom(payload.roomCode);
      } else if (eventType === 'diagnostics' && ui) {
        ui.renderDiagnostics(payload);
      } else if (eventType === 'signaling-status' && ui) {
        ui.renderSignalingStatus(payload);
      } else if (eventType === 'turn-worker-status' && ui) {
        ui.renderTurnWorkerStatus(payload);
      } else if (eventType === 'control') {
        const handledByTransfer = transferManager ? transferManager.handleControlMessage(payload) : false;
        if (!handledByTransfer && screenManager) {
          screenManager.handleControlMessage(payload);
        }
      } else if (eventType === 'binary' && transferManager) {
        transferManager.handleBinaryData(payload);
      } else if (eventType === 'incoming-call' && screenManager) {
        screenManager.handleIncomingCall(payload.call);
      } else if (eventType === 'disconnected') {
        if (screenManager) {
          screenManager.resetOnDisconnect();
        }
        if (ui && !payload.offline) {
          ui.showDisconnectModal(payload);
        }
      } else if ((eventType === 'peer-info' || eventType === 'connected') && ui) {
        ui.renderState({
          state: fsm.getState(),
          label: 'Connesso',
          context: fsm.getContext()
        });
      }
    }
  });

  transferManager = new TransferManager({
    connectionManager,
    logger,
    settings,
    wakeLockManager,
    onUpdate: (items) => {
      if (ui) ui.renderTransfers(items);
    },
    onClipboard: (history) => {
      if (ui) ui.renderClipboard(history);
    }
  });

  screenManager = new ScreenManager({
    connectionManager,
    logger,
    wakeLockManager,
    onStateChange: (snapshot) => {
      if (ui) ui.renderScreenState(snapshot);
    }
  });

  ui = new AirDeckUI({
    logger,
    connectionManager,
    transferManager,
    screenManager,
    wakeLockManager,
    settings,
    onSaveSettings: (partial) => {
      settings = saveSettings(partial);
      connectionManager.updateSettings(settings);
      transferManager.updateSettings(settings);
      return settings;
    },
    onResetSettings: () => {
      settings = resetSettings();
      connectionManager.updateSettings(settings);
      transferManager.updateSettings(settings);
      return settings;
    },
    onCheckUpdates: () => updateController.checkForUpdates({ manual: true }),
    onApplyUpdate: () => updateController.applyUpdate()
  });

  fsm.subscribe((snapshot) => ui.renderState(snapshot));
  logger.subscribe((_, allEntries) => ui.renderLogs(allEntries));

  logger.info('App', `Avvio AirDeck v${APP_VERSION}`);
  logger.info('Browser', `Ambiente rilevato: ${detectIOSBrowserStatus()}`);
  updateController.register();
  if (settings.wakeLockEnabled) {
    wakeLockManager.request();
  }

  // Auto-join room from ?room=XXXXXX query param, enter offline mode if saved, or host a fresh room
  const params = new URLSearchParams(window.location.search);
  const urlRoom = normalizeRoomCode(params.get('room') || '');
  if (isValidRoomCode(urlRoom)) {
    logger.info('Pairing', `Codice stanza rilevato da URL: ${urlRoom}`);
    connectionManager.joinRoom(urlRoom);
  } else if (settings.connectionMode === 'offline') {
    connectionManager.enterOfflineMode();
  } else {
    connectionManager.startHost();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}

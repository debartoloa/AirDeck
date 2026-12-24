/**
 * AirDeck Main Entrypoint (v0.5.1).
 * Wires Service Worker, WakeLock, FSM, ConnectionManager, TransferManager, ScreenManager, and UI.
 */
import { APP_VERSION, detectIOSBrowserStatus, isValidRoomCode, normalizeRoomCode } from './config.js';
import { ConnectionManager } from './connection.js';
import { ConnectionFSM, DiagnosticLogger } from './fsm.js';
import { ScreenManager } from './screen.js';
import { loadSettings, resetSettings, saveSettings } from './storage.js';
import { TransferManager } from './transfer.js';
import { AirDeckUI } from './ui.js';
import { WakeLockManager } from './wakeLock.js';

function registerServiceWorker(logger) {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          logger.info('PWA', `Service Worker attivo (v${APP_VERSION})`, reg.scope);
        })
        .catch((err) => {
          console.warn('SW registration failed:', err);
          logger.warn('PWA', 'Registrazione Service Worker non riuscita', err?.message || String(err));
        });
    });
  }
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
      } else if (eventType === 'control') {
        const handledByTransfer = transferManager ? transferManager.handleControlMessage(payload) : false;
        if (!handledByTransfer && screenManager) {
          screenManager.handleControlMessage(payload);
        }
      } else if (eventType === 'binary' && transferManager) {
        transferManager.handleBinaryData(payload);
      } else if (eventType === 'incoming-call' && screenManager) {
        screenManager.handleIncomingCall(payload.call);
      } else if (eventType === 'disconnected' && screenManager) {
        screenManager.resetOnDisconnect();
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
    }
  });

  fsm.subscribe((snapshot) => ui.renderState(snapshot));
  logger.subscribe((_, allEntries) => ui.renderLogs(allEntries));

  logger.info('App', `Avvio AirDeck v${APP_VERSION}`);
  logger.info('Browser', `Ambiente rilevato: ${detectIOSBrowserStatus()}`);
  registerServiceWorker(logger);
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

/**
 * AirDeck ConnectionManager — Hybrid switchable WebRTC + PeerJS abstraction.
 * Supports:
 * - 'auto': Direct P2P first, automatic fallback to TURN Relay if configured (or explicit diagnostic error).
 * - 'direct': Direct P2P / STUN only.
 * - 'relay': Cloud Relay (TURN) enforced (`iceTransportPolicy: 'relay'`).
 *
 * iOS / Mobile Resilience:
 * - Listens to `visibilitychange` and `pageshow` to silently run `peer.reconnect()` on foreground return.
 * - Retries signaling with exponential backoff (1s, 2s, 4s, 8s) before surfacing a blocking error.
 * - Decouples active WebRTC DataChannel / MediaConnection sessions from transient signaling drops.
 */
import {
  APP_VERSION,
  AUTO_DIRECT_TIMEOUT_MS,
  DIRECT_CONNECT_TIMEOUT_MS,
  GUEST_PREFIX,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  RELAY_CONNECT_TIMEOUT_MS,
  ROOM_PREFIX,
  SIGNALING_RETRY_DELAYS_MS,
  STATS_POLL_INTERVAL_MS,
  detectDeviceProfile,
  generateRoomCode,
  mergeIceServers,
  normalizeIceServersResponse,
  normalizeRoomCode
} from './config.js';
import { ConnectionState } from './fsm.js';
import { getActiveTurnConfig, getFallbackManualTurnConfig } from './storage.js';

/**
 * Fetches and normalizes ICE servers from a Cloudflare Worker TURN endpoint.
 * Never exposes username/credential in returned error messages.
 */
export async function fetchWorkerIceServers(workerUrl, timeoutMs = 8000) {
  const cleanUrl = String(workerUrl || '').trim();
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    throw new Error('URL Worker non valido (deve iniziare con https://).');
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(cleanUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    return normalizeIceServersResponse(data);
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Timeout risposta Worker.');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const TRANSIENT_SIGNALING_ERROR_TYPES = new Set([
  'network',
  'disconnected',
  'server-error',
  'socket-error',
  'socket-closed'
]);

function isTransientSignalingError(err) {
  return Boolean(err && TRANSIENT_SIGNALING_ERROR_TYPES.has(err.type));
}

function classifyPeerError(err, mode) {
  const type = err?.type || '';
  const message = err?.message || String(err || '');

  if (type === 'peer-unavailable') {
    return {
      code: 'PEER_UNAVAILABLE',
      title: 'Stanza non trovata',
      detail: 'Nessun dispositivo host risulta connesso con questo codice stanza.',
      hint: 'Verifica che il codice sia esatto e che la pagina AirDeck sia aperta sul dispositivo principale.'
    };
  }
  if (type === 'unavailable-id') {
    return {
      code: 'UNAVAILABLE_ID',
      title: 'Codice stanza già in uso',
      detail: 'Un altro dispositivo sta già utilizzando questo ID stanza sul server di signaling.',
      hint: 'Premi "Riprova" o genera un nuovo codice stanza.'
    };
  }
  if (type === 'browser-incompatible') {
    return {
      code: 'BROWSER_INCOMPATIBLE',
      title: 'Browser non compatibile con WebRTC',
      detail: message || 'WebRTC non è disponibile in questo browser.',
      hint: 'Aggiorna il browser o usa Chrome, Safari, Firefox o Edge.'
    };
  }
  if (isTransientSignalingError(err)) {
    return {
      code: 'SIGNALING_ERROR',
      title: 'Server di signaling non raggiungibile',
      detail: message || `Errore di rete/signaling (${type}).`,
      hint: 'Controlla la connessione Internet, eventuale firewall/VPN oppure configura un server di signaling personalizzato nella scheda Tecnico.'
    };
  }
  if (type === 'webrtc') {
    return {
      code: 'WEBRTC_ERROR',
      title: 'Negoziazione WebRTC fallita',
      detail: message || 'Impossibile stabilire il canale P2P tra i dispositivi.',
      hint: mode === 'relay'
        ? 'Verifica URL, username e password del server TURN nella scheda Tecnico.'
        : 'Se i dispositivi sono su reti diverse o dietro NAT restrittivo, configura un server TURN nella scheda Tecnico.'
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    title: 'Errore di connessione',
    detail: message || 'Si è verificato un problema imprevisto durante la connessione.',
    hint: 'Premi "Riprova" e consulta i log nella scheda Tecnico per i dettagli.'
  };
}

export class ConnectionManager {
  constructor({
    fsm,
    logger,
    settings,
    onEvent,
    retryDelaysMs = SIGNALING_RETRY_DELAYS_MS,
    autoDirectTimeoutMs = AUTO_DIRECT_TIMEOUT_MS,
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS
  }) {
    this.fsm = fsm;
    this.logger = logger;
    this.settings = settings;
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this.retryDelaysMs = Array.isArray(retryDelaysMs) && retryDelaysMs.length > 0
      ? retryDelaysMs
      : SIGNALING_RETRY_DELAYS_MS;
    this.autoDirectTimeoutMs = typeof autoDirectTimeoutMs === 'number' && autoDirectTimeoutMs > 0
      ? autoDirectTimeoutMs
      : AUTO_DIRECT_TIMEOUT_MS;
    this.heartbeatIntervalMs = typeof heartbeatIntervalMs === 'number' && heartbeatIntervalMs > 0
      ? heartbeatIntervalMs
      : HEARTBEAT_INTERVAL_MS;
    this.heartbeatTimeoutMs = typeof heartbeatTimeoutMs === 'number' && heartbeatTimeoutMs > 0
      ? heartbeatTimeoutMs
      : HEARTBEAT_TIMEOUT_MS;

    this.peer = null;
    this.dataConn = null;
    this.mediaCall = null;
    this.offlinePeer = null;
    this.offlineModeActive = false;
    this.roomCode = '';
    this.hostRoomCode = '';
    this.pendingJoinCode = '';
    this.role = 'host'; // 'host' | 'guest'
    this.activeTransportPolicy = 'all'; // 'all' | 'relay'
    this.remotePeerInfo = null;
    this.lastError = null;
    this.connectTimer = null;
    this.statsTimer = null;
    this.heartbeatTimer = null;
    this.lastActivityAt = 0;
    this.disconnectNotified = false;
    this.signalingRetryTimer = null;
    this.signalingRetryCount = 0;
    this.signalingDeferredInBackground = false;
    this.pendingSignalingError = null;
    this.guestDialed = false;
    this.sessionToken = 0;

    this.diagnostics = {
      iceConnectionState: 'new',
      peerConnectionState: 'new',
      signalingState: 'closed',
      transportKind: 'Non connesso',
      localCandidateType: '-',
      remoteCandidateType: '-',
      rttMs: null,
      bytesSent: 0,
      bytesReceived: 0,
      signalingServer: 'PeerJS Cloud (default)',
      activePolicy: 'all'
    };

    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this.handleAppResume('visibilitychange');
      }
    };
    this._onPageShow = () => {
      this.handleAppResume('pageshow');
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', this._onPageShow);
    }
  }

  _emit(type, payload = {}) {
    this.onEvent(type, payload);
  }

  _emitSignalingStatus(status, message = '', extra = {}) {
    this._emit('signaling-status', { status, message, ...extra });
  }

  _isPageHidden() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  getRoomCode() {
    return this.roomCode;
  }

  getRole() {
    return this.role;
  }

  getRemotePeerInfo() {
    return this.remotePeerInfo ? { ...this.remotePeerInfo } : null;
  }

  getDiagnostics() {
    return { ...this.diagnostics };
  }

  getDataChannel() {
    if (this.offlinePeer) {
      return this.offlinePeer.getDataChannel();
    }
    return this.dataConn && this.dataConn.dataChannel ? this.dataConn.dataChannel : null;
  }

  getRemotePeerId() {
    if (this.offlinePeer) return null;
    const id = this.dataConn?.peer;
    return typeof id === 'string' && id.trim().length > 0 ? id.trim() : null;
  }

  isSignalingConnected() {
    if (this.offlineModeActive) return false;
    return Boolean(this.peer && !this.peer.destroyed && !this.peer.disconnected);
  }

  isConnected() {
    if (this.offlinePeer && this.offlinePeer.isConnected()) return true;
    return Boolean(this.dataConn && this.dataConn.open);
  }

  isOfflineMode() {
    return this.offlineModeActive;
  }

  /**
   * Returns true if a screen mirroring MediaConnection is currently active.
   */
  isMediaActive() {
    if (!this.mediaCall) return false;
    if (this.mediaCall.open) return true;
    const pc = this.mediaCall.peerConnection;
    if (pc && (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed')) {
      return true;
    }
    return false;
  }

  /**
   * True whenever DataChannel or Screen Mirroring is active and must not be disrupted by signaling drops.
   */
  hasActiveSession() {
    return this.isConnected() || this.isMediaActive();
  }

  updateSettings(newSettings) {
    this.settings = newSettings;
    this.diagnostics.signalingServer = this._describeSignaling();
    this._emit('diagnostics', this.getDiagnostics());
  }

  _describeSignaling() {
    if (this.settings.signalingMode === 'custom' && this.settings.signalingHost) {
      const proto = this.settings.signalingSecure ? 'wss' : 'ws';
      return `${proto}://${this.settings.signalingHost}:${this.settings.signalingPort}${this.settings.signalingPath}`;
    }
    return 'PeerJS Cloud (default)';
  }

  _buildIceServers(policy, includeTurn = true) {
    const servers = [];
    if (policy !== 'relay') {
      const stunUrls = Array.isArray(this.settings.stunUrls) ? this.settings.stunUrls : [];
      if (stunUrls.length > 0) {
        servers.push({ urls: stunUrls });
      }
    }
    const modeAllowsTurn = this.settings.connectionMode === 'relay' || this.settings.connectionMode === 'auto';
    if (includeTurn && modeAllowsTurn) {
      const activeTurn = getActiveTurnConfig(this.settings);
      if (activeTurn && activeTurn.providerId !== 'worker' && activeTurn.url) {
        const turnEntry = { urls: activeTurn.url };
        if (activeTurn.username) turnEntry.username = activeTurn.username;
        if (activeTurn.credential) turnEntry.credential = activeTurn.credential;
        servers.push(turnEntry);
      }
    }
    return servers;
  }

  /**
   * Resolves final iceServers list, fetching automatically from Worker when selected.
   * Falls back cleanly to a saved manual TURN profile or default STUN on Worker error.
   */
  async _resolveIceServersAsync(policy, includeTurn = true) {
    const defaultStunUrls = policy !== 'relay' && Array.isArray(this.settings.stunUrls)
      ? this.settings.stunUrls
      : [];

    const modeAllowsTurn = this.settings.connectionMode === 'relay' || this.settings.connectionMode === 'auto';
    if (!includeTurn || !modeAllowsTurn) {
      return defaultStunUrls.length > 0 ? [{ urls: defaultStunUrls }] : [];
    }

    const activeTurn = getActiveTurnConfig(this.settings);
    if (!activeTurn) {
      return defaultStunUrls.length > 0 ? [{ urls: defaultStunUrls }] : [];
    }

    if (activeTurn.providerId === 'worker' && activeTurn.workerUrl) {
      try {
        const fetchedServers = await fetchWorkerIceServers(activeTurn.workerUrl);
        this.logger.info('TURN', 'Credenziali TURN recuperate da Worker');
        this._emit('turn-worker-status', { ok: true, message: '' });
        return mergeIceServers(defaultStunUrls, fetchedServers);
      } catch (err) {
        const detail = err?.message || 'errore rete';
        const fallbackManual = getFallbackManualTurnConfig();
        const fallbackText = fallbackManual
          ? `Fallback automatico su profilo manuale (${fallbackManual.label}).`
          : 'Fallback su STUN di default (la connessione su 4G/5G potrebbe non riuscire).';
        const warning = `Worker TURN non raggiungibile (${detail}). ${fallbackText}`;
        this.logger.warn('TURN', warning);
        this._emit('turn-worker-status', { ok: false, message: warning });

        const servers = defaultStunUrls.length > 0 ? [{ urls: defaultStunUrls }] : [];
        if (fallbackManual) {
          const turnEntry = { urls: fallbackManual.url };
          if (fallbackManual.username) turnEntry.username = fallbackManual.username;
          if (fallbackManual.credential) turnEntry.credential = fallbackManual.credential;
          servers.push(turnEntry);
        }
        return servers;
      }
    }

    this._emit('turn-worker-status', { ok: true, message: '' });
    return this._buildIceServers(policy, true);
  }

  _buildPeerOptions(policy, iceServersOverride = null) {
    const iceServers = Array.isArray(iceServersOverride)
      ? iceServersOverride
      : this._buildIceServers(policy);
    const opts = {
      debug: 1,
      config: {
        iceServers,
        iceTransportPolicy: policy
      }
    };

    if (this.settings.signalingMode === 'custom' && this.settings.signalingHost) {
      opts.host = this.settings.signalingHost;
      opts.port = Number(this.settings.signalingPort) || 443;
      opts.path = this.settings.signalingPath || '/peerjs';
      opts.secure = Boolean(this.settings.signalingSecure);
    }

    return opts;
  }

  _checkPeerJsAvailable() {
    if (typeof globalThis.Peer !== 'function') {
      const err = {
        code: 'PEERJS_MISSING',
        title: 'Libreria PeerJS non caricata',
        detail: 'Impossibile trovare PeerJS (CDN non raggiungibile o bloccato).',
        hint: 'Verifica la connessione Internet o la disponibilità di cdn.jsdelivr.net e premi "Riprova".'
      };
      this._setError(err);
      return false;
    }
    return true;
  }

  _clearSignalingRetryTimer() {
    if (this.signalingRetryTimer) {
      clearTimeout(this.signalingRetryTimer);
      this.signalingRetryTimer = null;
    }
  }

  _resetSignalingRetryState() {
    this._clearSignalingRetryTimer();
    this.signalingRetryCount = 0;
    this.signalingDeferredInBackground = false;
    this.pendingSignalingError = null;
  }

  _clearTimers() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this._stopHeartbeat();
    this._clearSignalingRetryTimer();
  }

  _startHeartbeat(token) {
    this._stopHeartbeat();
    this.lastActivityAt = Date.now();
    this.disconnectNotified = false;

    this.heartbeatTimer = setInterval(() => {
      if (token !== this.sessionToken) {
        this._stopHeartbeat();
        return;
      }

      const dc = this.getDataChannel();
      const dcClosed = !this.isConnected() || Boolean(dc && dc.readyState && dc.readyState !== 'open');
      const pc = this.offlinePeer
        ? this.offlinePeer.getPeerConnection()
        : this.dataConn?.peerConnection;
      const iceDead = Boolean(pc && (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed'));
      const elapsed = Date.now() - this.lastActivityAt;
      const timedOut = elapsed >= this.heartbeatTimeoutMs;

      if (dcClosed || iceDead || timedOut) {
        const reason = timedOut
          ? 'Nessuna risposta dal dispositivo remoto (timeout verifica connessione)'
          : (iceDead ? 'Collegamento di rete interrotto (ICE)' : 'Canale dati chiuso');
        this._handleUnexpectedDisconnect(token, reason);
        return;
      }

      this.sendControl({ type: 'ping', ts: Date.now() });
    }, this.heartbeatIntervalMs);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _handleUnexpectedDisconnect(token, reason = 'Connessione interrotta') {
    if (token !== this.sessionToken || this.disconnectNotified) return;
    this.disconnectNotified = true;

    this._stopHeartbeat();
    this._stopStatsPolling();

    const prevRemoteName = this.remotePeerInfo?.deviceName || 'Dispositivo remoto';
    this.remotePeerInfo = null;

    if (this.dataConn) {
      const staleConn = this.dataConn;
      this.dataConn = null;
      try {
        staleConn.close();
      } catch {
        // Ignore close errors
      }
    }

    this.logger.warn('Conn', `Disconnessione rilevata: ${reason}`);

    if (this.role === 'host') {
      // Preserve the host's room code — NEVER regenerate it on disconnect
      const preservedCode = this.hostRoomCode || this.roomCode;
      this.roomCode = preservedCode;
      this._emit('disconnected', {
        roomCode: preservedCode,
        role: 'host',
        reason,
        remoteName: prevRemoteName,
        hostPreserved: true
      });

      if (this.peer && !this.peer.destroyed) {
        this.fsm.transitionTo(ConnectionState.HOST_WAITING, {
          roomCode: preservedCode,
          role: 'host',
          message: `Dispositivo disconnesso. Codice stanza ${preservedCode} invariato: in attesa di riconnessione...`
        });
      } else {
        this.startHost(preservedCode);
      }
    } else {
      const targetCode = this.roomCode || this.pendingJoinCode;
      if (targetCode) {
        this.pendingJoinCode = targetCode;
      }
      this._emit('disconnected', {
        roomCode: targetCode,
        role: 'guest',
        reason,
        remoteName: prevRemoteName,
        hostPreserved: false
      });
      this._setError({
        code: 'PEER_DISCONNECTED',
        title: 'Dispositivo disconnesso',
        detail: reason,
        hint: 'Premi "Riprova" per riconnetterti alla stanza oppure inserisci un altro codice.'
      });
    }
  }

  _teardownPeer() {
    this._clearTimers();
    this._resetSignalingRetryState();
    this.guestDialed = false;
    if (this.mediaCall) {
      try {
        this.mediaCall.close();
      } catch {
        // Ignore close errors
      }
      this.mediaCall = null;
    }
    if (this.dataConn) {
      try {
        this.dataConn.close();
      } catch {
        // Ignore close errors
      }
      this.dataConn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore destroy errors
      }
      this.peer = null;
    }
    if (this.offlinePeer) {
      try {
        this.offlinePeer.close();
      } catch {
        // Ignore close errors
      }
      this.offlinePeer = null;
    }
    this.remotePeerInfo = null;
    this.diagnostics.iceConnectionState = 'closed';
    this.diagnostics.peerConnectionState = 'closed';
    this.diagnostics.signalingState = 'closed';
    this.diagnostics.transportKind = 'Non connesso';
    this.diagnostics.localCandidateType = '-';
    this.diagnostics.remoteCandidateType = '-';
    this.diagnostics.rttMs = null;
    this._emitSignalingStatus('idle', '');
    this._emit('diagnostics', this.getDiagnostics());
  }

  _setError(errorObj) {
    this._clearTimers();
    this._resetSignalingRetryState();
    this._emitSignalingStatus('idle', '');
    this.lastError = errorObj;
    this.logger.error('Conn', errorObj.title, errorObj.detail);
    this.fsm.transitionTo(ConnectionState.ERROR, { error: errorObj });
    this._emit('error', errorObj);
  }

  /**
   * Called on `visibilitychange` (visible) and `pageshow` (e.g. returning to PWA on iOS).
   * Silently reconnects signaling if disconnected, preserving any active room / P2P / mirroring session.
   */
  handleAppResume(source = 'visibilitychange') {
    if (!this.peer || this.peer.destroyed) return false;
    if (!this.peer.disconnected && !this.signalingDeferredInBackground) return false;

    const token = this.sessionToken;
    this.logger.info('Signaling', `Ripristino app (${source}): riconnessione automatica al signaling...`);
    this._clearSignalingRetryTimer();
    this.signalingDeferredInBackground = false;
    this.signalingRetryCount = 0;

    this._emitSignalingStatus('reconnecting', 'Riconnessione al signaling in corso...', {
      attempt: 1,
      maxAttempts: this.retryDelaysMs.length
    });

    try {
      this.peer.reconnect();
      return true;
    } catch (err) {
      this.logger.warn('Signaling', 'Tentativo immediato di riconnessione fallito, avvio backoff', err?.message || String(err));
      this._scheduleSignalingReconnect(token, 'resume-failed', classifyPeerError(err, this.settings.connectionMode));
      return false;
    }
  }

  /**
   * Handles PeerJS `disconnected` and transient signaling/WebSocket errors with exponential backoff.
   * Never disrupts an active P2P DataChannel or Screen Mirroring session.
   */
  _scheduleSignalingReconnect(token, reason, errorObj = null) {
    if (token !== this.sessionToken || !this.peer || this.peer.destroyed) return;

    if (errorObj) {
      this.pendingSignalingError = errorObj;
    }

    // If app is suspended in background (iOS), defer retry until foreground resume
    if (this._isPageHidden()) {
      this.signalingDeferredInBackground = true;
      this.logger.info('Signaling', `App in background (${reason}): riconnessione rimandata al ritorno in primo piano`);
      return;
    }

    // Avoid scheduling duplicate parallel backoff timers
    if (this.signalingRetryTimer) return;

    const maxAttempts = this.retryDelaysMs.length;
    if (this.signalingRetryCount >= maxAttempts) {
      if (this.hasActiveSession()) {
        this.logger.warn(
          'Signaling',
          `Signaling non raggiungibile dopo ${maxAttempts} tentativi, ma la sessione P2P/Mirroring resta attiva`
        );
        this._emitSignalingStatus('degraded', 'Signaling offline (sessione P2P attiva)', {
          attempt: maxAttempts,
          maxAttempts
        });
        return;
      }

      const finalError = this.pendingSignalingError || {
        code: 'SIGNALING_ERROR',
        title: 'Server di signaling non raggiungibile',
        detail: `Impossibile ristabilire la connessione al signaling dopo ${maxAttempts} tentativi automatici.`,
        hint: 'Controlla la connessione Internet e premi "Riprova", oppure configura un server di signaling personalizzato nella scheda Tecnico.'
      };
      this._setError(finalError);
      return;
    }

    const delayMs = this.retryDelaysMs[this.signalingRetryCount];
    this.signalingRetryCount += 1;
    const attempt = this.signalingRetryCount;

    this.logger.warn(
      'Signaling',
      `Riconnessione al signaling (${attempt}/${maxAttempts}) tra ${Math.round(delayMs / 1000)}s...`,
      reason
    );

    this._emitSignalingStatus('reconnecting', `Riconnessione al signaling in corso... (${attempt}/${maxAttempts})`, {
      attempt,
      maxAttempts
    });

    this.signalingRetryTimer = setTimeout(() => {
      this.signalingRetryTimer = null;
      if (token !== this.sessionToken || !this.peer || this.peer.destroyed) return;

      if (this._isPageHidden()) {
        this.signalingDeferredInBackground = true;
        return;
      }

      if (!this.peer.disconnected) {
        this._handleSignalingRecovered(token);
        return;
      }

      try {
        this.peer.reconnect();
      } catch (err) {
        this.logger.warn('Signaling', `Errore durante peer.reconnect() (${attempt}/${maxAttempts})`, err?.message || String(err));
        this._scheduleSignalingReconnect(token, 'reconnect-throw', classifyPeerError(err, this.settings.connectionMode));
      }
    }, delayMs);
  }

  /**
   * Restores clean UI state after signaling reconnects without regenerating room ID or breaking P2P.
   */
  _handleSignalingRecovered(token) {
    if (token !== this.sessionToken) return;
    const hadRetries = this.signalingRetryCount > 0 || this.signalingDeferredInBackground || Boolean(this.pendingSignalingError);
    this._resetSignalingRetryState();
    this._emitSignalingStatus('connected', '');

    if (this.hasActiveSession()) {
      if (hadRetries) {
        this.logger.info('Signaling', 'Signaling ripristinato (sessione P2P/Mirroring mantenuta attiva)');
      }
      if (this.fsm.getState() !== ConnectionState.CONNECTED) {
        this.fsm.transitionTo(ConnectionState.CONNECTED, {
          roomCode: this.roomCode,
          remote: this.remotePeerInfo,
          policy: this.activeTransportPolicy
        });
      } else {
        // Trigger UI refresh to ensure "Connesso" banner and error card are clean
        this._emit('connected', { remote: this.remotePeerInfo, roomCode: this.roomCode });
      }
      return true;
    }
    return false;
  }

  _resolveRequestedPolicy() {
    const mode = this.settings.connectionMode;
    if (mode === 'relay' || mode === 'auto') {
      const activeTurn = getActiveTurnConfig(this.settings);
      const hasTurn = Boolean(activeTurn);
      this.logger.info(
        'TURN',
        hasTurn
          ? `TURN attivo: ${activeTurn.label}${mode === 'auto' ? ' (fallback automatico)' : ''}`
          : `TURN attivo: nessun provider configurato${mode === 'auto' ? ' (Auto solo rete locale)' : ''}`
      );
      return { ok: true, policy: 'all', hasTurn };
    }
    this.logger.info('TURN', 'TURN attivo: disattivato (modalità Vicino)');
    return { ok: true, policy: 'all', hasTurn: false };
  }

  _needsAsyncWorkerFetch(includeTurn = true) {
    if (!includeTurn) return false;
    if (this.settings.connectionMode !== 'relay' && this.settings.connectionMode !== 'auto') return false;
    const activeTurn = getActiveTurnConfig(this.settings);
    return Boolean(activeTurn && activeTurn.providerId === 'worker' && activeTurn.workerUrl);
  }

  /**
   * Starts hosting a room identified by a 6-char room code.
   * Uses async Worker fetch only when the Cloudflare Worker TURN profile is active.
   */
  startHost(roomCode = generateRoomCode()) {
    if (!this._checkPeerJsAvailable()) return;
    const resolved = this._resolveRequestedPolicy();
    if (!resolved.ok) {
      this._teardownPeer();
      this._setError(resolved.error);
      return;
    }

    const token = ++this.sessionToken;
    this._teardownPeer();

    this.role = 'host';
    this.pendingJoinCode = '';
    this.hostRoomCode = normalizeRoomCode(roomCode) || generateRoomCode();
    this.roomCode = this.hostRoomCode;
    this.activeTransportPolicy = resolved.policy;
    this.lastError = null;
    this.diagnostics.signalingServer = this._describeSignaling();
    this.diagnostics.activePolicy = resolved.policy;

    this.fsm.transitionTo(ConnectionState.BOOTING, { roomCode: this.roomCode, role: 'host' });
    this._emit('room', { roomCode: this.roomCode, role: 'host' });

    const bootPeer = (iceServers) => {
      if (token !== this.sessionToken) return;
      const peerId = `${ROOM_PREFIX}${this.roomCode}`;
      const opts = this._buildPeerOptions(resolved.policy, iceServers);
      const modeLabel = this.settings.connectionMode === 'auto'
        ? (resolved.hasTurn ? 'Auto (Locale/P2P + fallback TURN)' : 'Auto (Locale/P2P)')
        : (this.settings.connectionMode === 'relay'
          ? (resolved.hasTurn ? 'A distanza (STUN + TURN)' : 'A distanza (fallback P2P diretto)')
          : 'Vicino (P2P locale / STUN)');
      this.logger.info('Conn', `Creazione stanza ${this.roomCode} (${modeLabel})`, this.diagnostics.signalingServer);

      try {
        const peer = new globalThis.Peer(peerId, opts);
        this.peer = peer;

        peer.on('open', (id) => {
          if (token !== this.sessionToken) return;
          if (this._handleSignalingRecovered(token)) {
            return;
          }
          this.logger.info('Signaling', 'Stanza pronta sul server di signaling', id);
          this.fsm.transitionTo(ConnectionState.HOST_WAITING, {
            roomCode: this.roomCode,
            role: 'host',
            policy: resolved.policy
          });
          this._emit('room', { roomCode: this.roomCode, role: 'host' });
        });

        peer.on('connection', (conn) => {
          if (token !== this.sessionToken) {
            conn.close();
            return;
          }
          this.logger.info('Conn', 'Richiesta di connessione in arrivo', conn.peer);
          if (this.dataConn && this.dataConn.open) {
            this.logger.warn('Conn', 'Sostituzione connessione precedente con nuovo dispositivo');
            try {
              this.dataConn.close();
            } catch {
              // Ignore
            }
          }
          this._attachDataConnection(conn, token);
        });

        peer.on('call', (call) => {
          if (token !== this.sessionToken) {
            call.close();
            return;
          }
          const callerId = call?.peer || 'sconosciuto';
          console.info(`[AirDeck Screen] Ricevuta chiamata media in ingresso da ${callerId}`);
          this.logger.info('Screen', `Ricevuta chiamata media in ingresso da ${callerId}`);
          this.mediaCall = call;
          this._emit('incoming-call', { call });
        });

        peer.on('disconnected', () => {
          if (token !== this.sessionToken) return;
          this.logger.warn('Signaling', 'Disconnesso dal server di signaling');
          this._scheduleSignalingReconnect(token, 'peer-disconnected');
        });

        peer.on('error', (err) => {
          if (token !== this.sessionToken) return;
          const classified = classifyPeerError(err, this.settings.connectionMode);
          if (isTransientSignalingError(err)) {
            this._scheduleSignalingReconnect(token, err.type || 'signaling-error', classified);
            return;
          }
          if (this.hasActiveSession() && err?.type !== 'browser-incompatible') {
            this.logger.warn('Signaling', `Errore secondario ignorato con sessione P2P attiva: ${classified.title}`, classified.detail);
            return;
          }
          this._setError(classified);
        });
      } catch (err) {
        this._setError(classifyPeerError(err, this.settings.connectionMode));
      }
    };

    if (this._needsAsyncWorkerFetch()) {
      this._resolveIceServersAsync(resolved.policy).then(bootPeer);
    } else {
      bootPeer(this._buildIceServers(resolved.policy));
    }
  }

  /**
   * Joins an existing room as a guest. Supports automatic Worker TURN fetch when selected.
   */
  joinRoom(rawCode, forcePolicy = null) {
    if (!this._checkPeerJsAvailable()) return;
    const targetCode = normalizeRoomCode(rawCode);
    if (targetCode.length !== 6) {
      this._setError({
        code: 'INVALID_ROOM_CODE',
        title: 'Codice stanza non valido',
        detail: `Il codice "${rawCode || ''}" non contiene 6 caratteri alfanumerici validi.`,
        hint: 'Inserisci esattamente le 6 lettere/numeri visualizzati sull’altro dispositivo.'
      });
      return;
    }

    let policy = forcePolicy;
    if (!policy) {
      const resolved = this._resolveRequestedPolicy();
      if (!resolved.ok) {
        this._teardownPeer();
        this._setError(resolved.error);
        return;
      }
      policy = resolved.policy;
    }

    const token = ++this.sessionToken;
    this._teardownPeer();

    // Keep `this.roomCode` unchanged until the connection actually opens
    this.role = 'guest';
    this.pendingJoinCode = targetCode;
    this.activeTransportPolicy = policy;
    this.lastError = null;
    this.guestDialed = false;
    this.diagnostics.signalingServer = this._describeSignaling();
    this.diagnostics.activePolicy = policy;

    const isAutoDirectPhase = this.settings.connectionMode === 'auto' && !forcePolicy;
    const includeTurn = !isAutoDirectPhase && (
      policy === 'relay'
      || this.settings.connectionMode === 'relay'
    );

    const nextState = policy === 'relay' ? ConnectionState.CONNECTING_RELAY : ConnectionState.CONNECTING_DIRECT;
    const statusMessage = policy === 'relay'
      ? `Connessione tramite TURN alla stanza ${targetCode}...`
      : (isAutoDirectPhase
        ? `Tentativo locale/P2P verso la stanza ${targetCode}...`
        : `Connessione alla stanza ${targetCode}...`);
    this.fsm.transitionTo(nextState, { roomCode: targetCode, role: 'guest', policy, message: statusMessage });

    const dialPeer = (iceServers) => {
      if (token !== this.sessionToken) return;
      const guestId = `${GUEST_PREFIX}${generateRoomCode(6).toLowerCase()}-${Date.now().toString(36).slice(-4)}`;
      const hostPeerId = `${ROOM_PREFIX}${targetCode}`;
      const opts = this._buildPeerOptions(policy, iceServers);

      this.logger.info('Conn', `Connessione a stanza ${targetCode} (${policy === 'relay' ? 'Relay TURN' : 'P2P Locale/Diretto'})`, this.diagnostics.signalingServer);

      const timeoutMs = policy === 'relay'
        ? RELAY_CONNECT_TIMEOUT_MS
        : (isAutoDirectPhase ? this.autoDirectTimeoutMs : DIRECT_CONNECT_TIMEOUT_MS);
      this.connectTimer = setTimeout(() => {
        if (token !== this.sessionToken || this.isConnected()) return;
        this._handleDialFailure(targetCode, policy, {
          code: 'TIMEOUT',
          title: policy === 'relay' ? 'Timeout connessione Cloud Relay (TURN)' : 'Timeout connessione P2P diretta',
          detail: `Nessuna risposta WebRTC entro ${Math.round(timeoutMs / 1000)} secondi.`,
          hint: policy === 'relay'
            ? 'Controlla la raggiungibilità e le credenziali del server TURN.'
            : 'I due dispositivi potrebbero trovarsi su reti diverse o dietro un NAT restrittivo. Configura un server TURN tramite "Configura accesso remoto".'
        });
      }, timeoutMs);

      try {
        const peer = new globalThis.Peer(guestId, opts);
        this.peer = peer;

        peer.on('open', () => {
          if (token !== this.sessionToken) return;
          if (this._handleSignalingRecovered(token)) {
            return;
          }
          if (this.guestDialed && this.dataConn) {
            return;
          }
          this.guestDialed = true;
          const profile = detectDeviceProfile();
          const conn = peer.connect(hostPeerId, {
            reliable: true,
            serialization: 'raw',
            metadata: {
              deviceName: this.settings.deviceName || profile.name,
              platform: profile.platform,
              version: APP_VERSION
            }
          });
          this._attachDataConnection(conn, token);
        });

        peer.on('call', (call) => {
          if (token !== this.sessionToken) {
            call.close();
            return;
          }
          const callerId = call?.peer || 'sconosciuto';
          console.info(`[AirDeck Screen] Ricevuta chiamata media in ingresso da ${callerId}`);
          this.logger.info('Screen', `Ricevuta chiamata media in ingresso da ${callerId}`);
          this.mediaCall = call;
          this._emit('incoming-call', { call });
        });

        peer.on('disconnected', () => {
          if (token !== this.sessionToken) return;
          this.logger.warn('Signaling', 'Disconnesso dal server di signaling');
          this._scheduleSignalingReconnect(token, 'peer-disconnected');
        });

        peer.on('error', (err) => {
          if (token !== this.sessionToken) return;
          const classified = classifyPeerError(err, this.settings.connectionMode);
          if (isTransientSignalingError(err)) {
            this._scheduleSignalingReconnect(token, err.type || 'signaling-error', classified);
            return;
          }
          if (this.hasActiveSession()) {
            this.logger.warn('Signaling', `Errore secondario ignorato con sessione P2P attiva: ${classified.title}`, classified.detail);
            return;
          }
          if (err?.type === 'webrtc') {
            this._handleDialFailure(targetCode, policy, classified);
          } else {
            this._setError(classified);
          }
        });
      } catch (err) {
        this._setError(classifyPeerError(err, this.settings.connectionMode));
      }
    };

    if (this._needsAsyncWorkerFetch(includeTurn)) {
      this._resolveIceServersAsync(policy, includeTurn).then(dialPeer);
    } else {
      dialPeer(this._buildIceServers(policy, includeTurn));
    }
  }

  _handleDialFailure(targetCode, currentPolicy, errorObj) {
    if (this.settings.connectionMode === 'auto' && currentPolicy === 'all') {
      const activeTurn = getActiveTurnConfig(this.settings);
      if (activeTurn) {
        this.logger.warn(
          'Conn',
          `Connessione locale/P2P non riuscita: passaggio automatico a TURN (${activeTurn.label})...`,
          errorObj.detail
        );
        this.fsm.transitionTo(ConnectionState.FALLBACK_RELAY, {
          roomCode: targetCode,
          message: `Rete locale non riuscita: tentativo automatico con TURN (${activeTurn.label})...`
        });
        this.joinRoom(targetCode, 'relay');
        return;
      }
      this._setError({
        ...errorObj,
        hint: 'Fallback automatico su TURN non disponibile perché nessun server TURN è configurato. Configura un provider tramite "Configura accesso remoto" oppure verifica che entrambi i dispositivi siano sulla stessa rete Wi-Fi.'
      });
      return;
    }
    this._setError(errorObj);
  }

  _attachDataConnection(conn, token) {
    this.dataConn = conn;
    const pc = conn.peerConnection;
    if (pc) {
      this._bindPeerConnectionEvents(pc, token);
    }

    conn.on('open', () => {
      if (token !== this.sessionToken) return;
      if (this.connectTimer) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      if (conn.peerConnection) {
        this._bindPeerConnectionEvents(conn.peerConnection, token);
      }

      if (this.role === 'guest' && this.pendingJoinCode) {
        this.roomCode = this.pendingJoinCode;
        this.pendingJoinCode = '';
        this._emit('room', { roomCode: this.roomCode, role: 'guest' });
      }

      const profile = detectDeviceProfile();
      this.remotePeerInfo = {
        deviceName: conn.metadata?.deviceName || 'Dispositivo AirDeck',
        platform: conn.metadata?.platform || 'Web',
        supportsScreenShare: true
      };

      this.logger.info('Conn', `Canale dati WebRTC aperto con ${this.remotePeerInfo.deviceName}`);
      this.fsm.transitionTo(ConnectionState.CONNECTED, {
        roomCode: this.roomCode,
        remote: this.remotePeerInfo,
        policy: this.activeTransportPolicy
      });

      this.sendControl({
        type: 'hello',
        deviceName: this.settings.deviceName || profile.name,
        platform: profile.platform,
        supportsScreenShare: Boolean(
          typeof navigator !== 'undefined'
          && navigator.mediaDevices
          && typeof navigator.mediaDevices.getDisplayMedia === 'function'
        ),
        version: APP_VERSION
      });

      this._startStatsPolling(token);
      this._startHeartbeat(token);
      this._emit('connected', { remote: this.remotePeerInfo, roomCode: this.roomCode });
    });

    conn.on('data', (data) => {
      if (token !== this.sessionToken) return;
      this._handleIncomingData(data);
    });

    conn.on('close', () => {
      if (token !== this.sessionToken) return;
      this._handleUnexpectedDisconnect(token, 'Connessione chiusa dal dispositivo remoto');
    });

    conn.on('error', (err) => {
      if (token !== this.sessionToken) return;
      const classified = classifyPeerError(err, this.settings.connectionMode);
      this.logger.error('DataChannel', classified.title, classified.detail);
    });
  }

  _bindPeerConnectionEvents(pc, token) {
    if (pc.__airdeckBound) return;
    pc.__airdeckBound = true;

    const updateStates = () => {
      if (token !== this.sessionToken) return;
      this.diagnostics.iceConnectionState = pc.iceConnectionState || 'unknown';
      this.diagnostics.peerConnectionState = pc.connectionState || 'unknown';
      this.diagnostics.signalingState = pc.signalingState || 'unknown';
      this._emit('diagnostics', this.getDiagnostics());
    };

    pc.addEventListener('iceconnectionstatechange', () => {
      updateStates();
      this.logger.info('ICE', `Stato ICE: ${pc.iceConnectionState}`);
      if (pc.iceConnectionState === 'failed' && this.role === 'guest' && !this.isConnected()) {
        const dialTarget = this.pendingJoinCode || this.roomCode;
        this._handleDialFailure(dialTarget, this.activeTransportPolicy, {
          code: 'ICE_FAILED',
          title: 'Connessione ICE fallita',
          detail: 'Impossibile trovare un percorso di rete utilizzabile tra i due dispositivi.',
          hint: 'Verifica di essere sulla stessa Wi-Fi o configura un server TURN tramite "Configura accesso remoto".'
        });
      }
    });
    pc.addEventListener('connectionstatechange', updateStates);
    pc.addEventListener('signalingstatechange', updateStates);
    updateStates();
  }

  _handleIncomingData(data) {
    this.lastActivityAt = Date.now();

    if (typeof data === 'string') {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        this.logger.warn('Data', 'Ricevuto messaggio JSON non valido');
        return;
      }
      if (msg.type === 'ping') {
        this.sendControl({ type: 'pong', ts: msg.ts || Date.now() });
        return;
      }
      if (msg.type === 'pong') {
        return;
      }
      if (msg.type === 'hello') {
        this.remotePeerInfo = {
          deviceName: String(msg.deviceName || 'Dispositivo AirDeck').slice(0, 48),
          platform: String(msg.platform || 'Web'),
          supportsScreenShare: Boolean(msg.supportsScreenShare),
          version: String(msg.version || '')
        };
        this.logger.info('Conn', `Handshake completato con ${this.remotePeerInfo.deviceName} (${this.remotePeerInfo.platform})`);
        this._emit('peer-info', this.remotePeerInfo);
        return;
      }
      this._emit('control', msg);
      return;
    }

    // Binary file chunk frame (ArrayBuffer, TypedArray, or Blob)
    this._emit('binary', data);
  }

  _startStatsPolling(token) {
    this._stopStatsPolling();
    const poll = async () => {
      if (token !== this.sessionToken) return;
      const pc = this.offlinePeer
        ? this.offlinePeer.getPeerConnection()
        : this.dataConn?.peerConnection;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let activePair = null;
        const candidates = new Map();

        stats.forEach((report) => {
          if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
            candidates.set(report.id, report);
          }
          if (report.type === 'candidate-pair' && (report.selected || (report.nominated && report.state === 'succeeded'))) {
            activePair = report;
          }
        });

        if (!activePair) {
          stats.forEach((report) => {
            if (report.type === 'transport' && report.selectedCandidatePairId) {
              activePair = stats.get(report.selectedCandidatePairId) || null;
            }
          });
        }

        if (activePair) {
          const local = candidates.get(activePair.localCandidateId);
          const remote = candidates.get(activePair.remoteCandidateId);
          const localType = local?.candidateType || 'unknown';
          const remoteType = remote?.candidateType || 'unknown';

          let transportKind = 'P2P Diretto';
          if (localType === 'relay' || remoteType === 'relay') {
            transportKind = 'Cloud Relay (TURN)';
          } else if (localType === 'host' && remoteType === 'host') {
            transportKind = 'P2P Locale (LAN)';
          } else if (localType === 'srflx' || localType === 'prflx' || remoteType === 'srflx' || remoteType === 'prflx') {
            transportKind = 'P2P Diretto (STUN)';
          }

          this.diagnostics.localCandidateType = localType;
          this.diagnostics.remoteCandidateType = remoteType;
          this.diagnostics.transportKind = transportKind;
          this.diagnostics.rttMs = typeof activePair.currentRoundTripTime === 'number'
            ? Math.round(activePair.currentRoundTripTime * 1000)
            : null;
          this.diagnostics.bytesSent = activePair.bytesSent ?? this.diagnostics.bytesSent;
          this.diagnostics.bytesReceived = activePair.bytesReceived ?? this.diagnostics.bytesReceived;
        }

        this.diagnostics.iceConnectionState = pc.iceConnectionState || this.diagnostics.iceConnectionState;
        this.diagnostics.peerConnectionState = pc.connectionState || this.diagnostics.peerConnectionState;
        this.diagnostics.signalingState = pc.signalingState || this.diagnostics.signalingState;
        this._emit('diagnostics', this.getDiagnostics());
      } catch {
        // Ignore transient stats errors
      }
    };

    poll();
    this.statsTimer = setInterval(poll, STATS_POLL_INTERVAL_MS);
  }

  _stopStatsPolling() {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  sendControl(obj) {
    if (!this.isConnected()) return false;
    if (this.offlinePeer && this.offlinePeer.isConnected()) {
      return this.offlinePeer.sendControl(obj);
    }
    try {
      this.dataConn.send(JSON.stringify(obj));
      return true;
    } catch (err) {
      this.logger.error('Send', 'Errore invio messaggio di controllo', err?.message || String(err));
      return false;
    }
  }

  sendBinary(buffer) {
    if (!this.isConnected()) return false;
    if (this.offlinePeer && this.offlinePeer.isConnected()) {
      return this.offlinePeer.sendBinary(buffer);
    }
    this.dataConn.send(buffer);
    return true;
  }

  /**
   * Switches ConnectionManager into 100% offline hotspot mode (no PeerJS / no Internet).
   */
  enterOfflineMode() {
    this.sessionToken += 1;
    this._teardownPeer();
    this.offlineModeActive = true;
    this.roomCode = 'OFFLIN';
    this.lastError = null;
    this.diagnostics.signalingServer = 'Nessuno (Offline QR / SDP)';
    this.diagnostics.activePolicy = 'offline';
    this.diagnostics.transportKind = 'Offline Locale';
    this._emit('diagnostics', this.getDiagnostics());
    this.logger.info('Offline', 'Modalità Offline Diretta attiva (nessun server di signaling esterno)');
    this.fsm.transitionTo(ConnectionState.HOST_WAITING, {
      roomCode: this.roomCode,
      role: 'host',
      offline: true,
      message: 'Modalità Offline Diretta: genera un’Offerta o incolla quella dell’altro dispositivo.'
    });
  }

  /**
   * Attaches a native OfflinePeer instance so its RTCDataChannel drives TransferManager identically.
   */
  attachOfflinePeer(offlinePeer) {
    if (!offlinePeer) return;
    if (this.offlinePeer && this.offlinePeer !== offlinePeer) {
      try {
        this.offlinePeer.close();
      } catch {
        // Ignore
      }
    }
    const token = ++this.sessionToken;
    this.offlineModeActive = true;
    this.offlinePeer = offlinePeer;
    this.role = offlinePeer.role || 'host';
    this.diagnostics.signalingServer = 'Nessuno (Offline QR / SDP)';
    this.diagnostics.activePolicy = 'offline';

    offlinePeer.onOpen = () => {
      if (token !== this.sessionToken) return;
      const profile = detectDeviceProfile();
      this.remotePeerInfo = {
        deviceName: 'Dispositivo Locale (Offline)',
        platform: 'LAN / Hotspot',
        supportsScreenShare: false
      };
      this.diagnostics.transportKind = 'P2P Offline (LAN)';
      this.fsm.transitionTo(ConnectionState.CONNECTED, {
        roomCode: 'OFFLINE',
        remote: this.remotePeerInfo,
        policy: 'offline',
        offline: true
      });
      this.sendControl({
        type: 'hello',
        deviceName: this.settings.deviceName || profile.name,
        platform: profile.platform,
        supportsScreenShare: false,
        version: APP_VERSION
      });
      this._startStatsPolling(token);
      this._startHeartbeat(token);
      this._emit('connected', { remote: this.remotePeerInfo, roomCode: 'OFFLINE', offline: true });
    };

    offlinePeer.onData = (data) => {
      if (token !== this.sessionToken) return;
      this._handleIncomingData(data);
    };

    offlinePeer.onClose = () => {
      if (token !== this.sessionToken) return;
      this._stopStatsPolling();
      this.remotePeerInfo = null;
      this.diagnostics.transportKind = 'Offline Locale';
      this._emit('disconnected', { roomCode: 'OFFLINE', role: this.role, offline: true });
      this.fsm.transitionTo(ConnectionState.HOST_WAITING, {
        roomCode: 'OFFLINE',
        role: this.role,
        offline: true,
        message: 'Connessione offline chiusa. Puoi avviare un nuovo scambio Offer/Answer.'
      });
    };

    offlinePeer.onError = (err) => {
      if (token !== this.sessionToken) return;
      this._setError({
        code: 'OFFLINE_ERROR',
        title: 'Errore connessione offline',
        detail: err?.message || 'Impossibile completare la connessione P2P locale.',
        hint: 'Verifica che entrambi i dispositivi siano sullo stesso Wi-Fi o Hotspot e ripeti lo scambio Offer/Answer.'
      });
    };
  }

  exitOfflineMode() {
    if (!this.offlineModeActive && !this.offlinePeer) return;
    this.offlineModeActive = false;
    this.sessionToken += 1;
    this._teardownPeer();
    this.diagnostics.signalingServer = this._describeSignaling();
    this.startHost(generateRoomCode());
  }

  callPeer(stream, metadata = { kind: 'screen' }) {
    const remotePeerId = this.getRemotePeerId();
    if (!this.peer || this.peer.destroyed || !remotePeerId) {
      console.error('[AirDeck Screen] Impossibile avviare peer.call: peer o remotePeerId non valido', { remotePeerId });
      this.logger.error('Screen', 'Impossibile avviare peer.call: peer o remotePeerId non valido');
      return null;
    }

    if (this.peer.disconnected) {
      console.warn('[AirDeck Screen] Signaling disconnesso prima di peer.call: tentativo peer.reconnect()');
      this.logger.warn('Screen', 'Signaling disconnesso prima di peer.call: avvio riconnessione');
      try {
        this.peer.reconnect();
      } catch {
        // Ignore reconnect race
      }
    }

    const videoTracks = typeof stream?.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
    console.info(`[AirDeck Screen] Avvio peer.call verso ${remotePeerId} con ${videoTracks.length} tracce video`);
    this.logger.info('Screen', `Avvio peer.call verso ${remotePeerId} con ${videoTracks.length} tracce video`);

    const call = this.peer.call(remotePeerId, stream, { metadata });
    this.mediaCall = call;
    return call;
  }

  retry() {
    if (this.settings.connectionMode === 'offline' || this.offlineModeActive) {
      this.enterOfflineMode();
      return;
    }
    const guestTarget = this.pendingJoinCode || this.roomCode;
    if (this.role === 'guest' && guestTarget) {
      this.joinRoom(guestTarget);
    } else {
      this.startHost(this.hostRoomCode || this.roomCode || generateRoomCode());
    }
  }

  newRoom() {
    this.pendingJoinCode = '';
    if (this.settings.connectionMode === 'offline' || this.offlineModeActive) {
      this.enterOfflineMode();
      return;
    }
    this.startHost(generateRoomCode());
  }

  disconnect() {
    const keepHostCode = this.role === 'host' ? (this.hostRoomCode || this.roomCode) : '';
    this.pendingJoinCode = '';
    this.disconnectNotified = true;
    this.sessionToken += 1;
    this._teardownPeer();
    if (this.settings.connectionMode === 'offline' || this.offlineModeActive) {
      this.enterOfflineMode();
      return;
    }
    this.startHost(keepHostCode || generateRoomCode());
  }

  reinitializeWithSettings(newSettings) {
    this.settings = newSettings;
    if (newSettings.connectionMode === 'offline') {
      this.enterOfflineMode();
      return;
    }
    this.offlineModeActive = false;
    this.diagnostics.signalingServer = this._describeSignaling();
    this.logger.info('Settings', 'Applicazione nuove impostazioni di connessione...');
    this.retry();
  }

  destroy() {
    this.sessionToken += 1;
    this._teardownPeer();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pageshow', this._onPageShow);
    }
  }
}

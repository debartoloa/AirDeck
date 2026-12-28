/**
 * AirDeck ScreenManager — Unidirectional screen mirroring with seamless role swap.
 * - iOS Background Keep-Alive (VoIP strategy): combines `getDisplayMedia()` video tracks
 *   with an active `getUserMedia({ audio: true })` microphone track into a single `MediaStream`
 *   passed to `peer.call()`, keeping mic tracks enabled on sender (muted by default on PC receiver).
 * - Plan B Keep-Alive via Picture-in-Picture (PiP): on-demand ultra-compact 160x32 `<canvas>`
 *   pill updated every 2s → `canvas.captureStream(15)` → dedicated `<video muted playsinline>` → PiP
 *   (with WebKit `webkitSetPresentationMode('picture-in-picture')` fallback for iOS Safari).
 * - Immediately stops screen, microphone, and PiP Keep-Alive on stop / `videoTrack.ended`.
 * - 3-second ICE freeze tolerance on `visibilitychange` so foreground resume never resets
 *   an active MediaConnection or room prematurely.
 */
import { MEDIA_ICE_GRACE_MS, detectDeviceProfile } from './config.js';

/**
 * Formats elapsed seconds as `MM:SS` (pure helper exported for unit testing).
 */
export function formatElapsedTimer(seconds) {
  const safeSec = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Combines screen video tracks and microphone (or system) audio tracks into one stream.
 * Pure helper exported for unit testing.
 */
export function combineMediaStreams(screenStream, micStream = null) {
  const videoTracks = screenStream && typeof screenStream.getVideoTracks === 'function'
    ? screenStream.getVideoTracks()
    : [];
  const micTracks = micStream && typeof micStream.getAudioTracks === 'function'
    ? micStream.getAudioTracks()
    : [];
  const systemAudioTracks = screenStream && typeof screenStream.getAudioTracks === 'function'
    ? screenStream.getAudioTracks()
    : [];

  // Keep microphone tracks enabled (required for iOS VoIP background privilege)
  const audioTracks = micTracks.length > 0 ? micTracks : systemAudioTracks;
  const combinedTracks = [...videoTracks, ...audioTracks];

  if (typeof globalThis.MediaStream === 'function') {
    return new globalThis.MediaStream(combinedTracks);
  }
  // Lightweight fallback for non-browser unit test environments
  return {
    getTracks: () => [...combinedTracks],
    getVideoTracks: () => [...videoTracks],
    getAudioTracks: () => [...audioTracks]
  };
}

/**
 * On-demand Picture-in-Picture (PiP) Keep-Alive using a 320x180 `<canvas>` stream.
 */
export class PipKeepAlive {
  constructor({ logger = null, onChange = null } = {}) {
    this.logger = logger;
    this.onChange = typeof onChange === 'function' ? onChange : () => {};

    this.canvas = null;
    this.ctx = null;
    this.videoEl = null;
    this.stream = null;
    this.drawTimer = null;
    this.startedAt = 0;
    this.pulseToggle = false;
    this.active = false;
    this.lastError = null;
  }

  isSupported() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return false;
    }
    const probeVideo = this.videoEl || document.createElement('video');
    const hasStandardPiP = Boolean(document.pictureInPictureEnabled && typeof probeVideo.requestPictureInPicture === 'function');
    const hasWebkitPiP = typeof probeVideo.webkitSupportsPresentationMode === 'function'
      && typeof probeVideo.webkitSetPresentationMode === 'function';
    const hasCapture = typeof HTMLCanvasElement !== 'undefined'
      && typeof HTMLCanvasElement.prototype.captureStream === 'function';
    return hasCapture && (hasStandardPiP || hasWebkitPiP);
  }

  isActive() {
    return this.active;
  }

  getLastError() {
    return this.lastError;
  }

  _emit() {
    this.onChange({
      active: this.active,
      error: this.lastError
    });
  }

  _ensureElements() {
    if (!this.canvas) {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 32;
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
    }

    if (!this.videoEl) {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('aria-hidden', 'true');
      video.className = 'pip-keepalive-video';

      video.addEventListener('leavepictureinpicture', () => {
        if (this.active) {
          this.stop('uscita manuale dal PiP');
        }
      });

      video.addEventListener('webkitpresentationmodechanged', () => {
        if (this.active && video.webkitPresentationMode !== 'picture-in-picture') {
          this.stop('uscita manuale dal PiP WebKit');
        }
      });

      document.body.appendChild(video);
      this.videoEl = video;
    }
  }

  _drawFrame() {
    if (!this.ctx || !this.canvas) return;
    const { width, height } = this.canvas;
    this.pulseToggle = !this.pulseToggle;

    // Ultra-compact dark pill frame
    this.ctx.fillStyle = '#0f1115';
    this.ctx.fillRect(0, 0, width, height);

    // Subtle green status dot (slight opacity pulse keeps stream alive for WebKit)
    this.ctx.save();
    this.ctx.globalAlpha = this.pulseToggle ? 0.95 : 0.65;
    this.ctx.fillStyle = '#22c55e';
    this.ctx.beginPath();
    this.ctx.arc(width / 2 - 36, height / 2, 4, 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.restore();

    this.ctx.fillStyle = '#9aa0a6';
    this.ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    this.ctx.textAlign = 'left';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText('AirDeck', width / 2 - 24, height / 2 + 0.5);
  }

  _handlePiPError(err) {
    const detail = err?.message || err?.name || String(err || 'errore sconosciuto');
    const userMsg = `Impossibile attivare il Picture-in-Picture su questo browser (${detail}).`;
    this.lastError = userMsg;
    this.active = false;
    if (this.logger) {
      this.logger.error('PiP', 'Errore avvio PiP Keep-Alive', detail);
    }
    this._emit();
  }

  /**
   * Pre-initializes the 320x180 canvas draw loop and hidden `<video muted playsinline>`
   * as soon as screen mirroring becomes active, so the video is already playing before user tap.
   */
  prepare() {
    if (!this.isSupported()) return false;
    try {
      this._ensureElements();
      if (!this.startedAt) {
        this.startedAt = Date.now();
      }
      this._drawFrame();

      if (!this.drawTimer) {
        this.drawTimer = setInterval(() => this._drawFrame(), 2000);
      }

      if (!this.stream) {
        this.stream = this.canvas.captureStream(15);
      }
      if (this.videoEl.srcObject !== this.stream) {
        this.videoEl.srcObject = this.stream;
      }

      const playPromise = this.videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          if (this.logger) {
            this.logger.warn('PiP', 'Pre-riproduzione video PiP non riuscita', err?.message || String(err));
          }
        });
      }
      if (this.logger) {
        this.logger.info('PiP', 'Canvas e video PiP Keep-Alive pre-inizializzati');
      }
      return true;
    } catch (err) {
      if (this.logger) {
        this.logger.warn('PiP', 'Errore pre-inizializzazione PiP Keep-Alive', err?.message || String(err));
      }
      return false;
    }
  }

  /**
   * SYNCHRONOUS entry into Picture-in-Picture inside the user click handler.
   * Must NOT use async/await before calling webkitSetPresentationMode / requestPictureInPicture,
   * otherwise iOS WebKit invalidates the user activation token.
   */
  start() {
    this.lastError = null;
    if (this.active) return { ok: true };

    if (!this.isSupported()) {
      const msg = 'Picture-in-Picture su stream canvas non supportato da questo browser.';
      this.lastError = msg;
      if (this.logger) {
        this.logger.warn('PiP', 'Impossibile avviare PiP Keep-Alive', msg);
      }
      this._emit();
      return { ok: false, error: msg };
    }

    if (!this.videoEl || !this.stream) {
      this.prepare();
    }

    const pipVideo = this.videoEl;
    if (!pipVideo) {
      const msg = 'Elemento video PiP non pronto. Riprova tra un istante.';
      this.lastError = msg;
      this._emit();
      return { ok: false, error: msg };
    }

    try {
      if (typeof pipVideo.webkitSetPresentationMode === 'function') {
        pipVideo.webkitSetPresentationMode('picture-in-picture');
        this.active = true;
        if (this.logger) {
          this.logger.info('PiP', 'Modalità PiP Keep-Alive avviata (WebKit sincrono)');
        }
        this._emit();
        return { ok: true };
      }

      if (typeof pipVideo.requestPictureInPicture === 'function') {
        const promise = pipVideo.requestPictureInPicture();
        if (promise && typeof promise.then === 'function') {
          promise
            .then(() => {
              this.active = true;
              if (this.logger) {
                this.logger.info('PiP', 'Modalità PiP Keep-Alive avviata (standard sincrono)');
              }
              this._emit();
            })
            .catch((err) => this._handlePiPError(err));
        } else {
          this.active = true;
          this._emit();
        }
        return { ok: true, pending: true };
      }

      throw new Error('Modalità Picture-in-Picture non disponibile per questo elemento video.');
    } catch (err) {
      this._handlePiPError(err);
      return { ok: false, error: this.lastError };
    }
  }

  _cleanupStreamAndTimer() {
    if (this.drawTimer) {
      clearInterval(this.drawTimer);
      this.drawTimer = null;
    }
    if (this.stream) {
      if (typeof this.stream.getTracks === 'function') {
        this.stream.getTracks().forEach((t) => {
          try { t.stop(); } catch { /* ignore */ }
        });
      }
      this.stream = null;
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause();
        this.videoEl.srcObject = null;
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async stop(reason = 'stop condivisione') {
    const wasActive = this.active || Boolean(this.drawTimer) || Boolean(this.stream);
    this.active = false;

    if (typeof document !== 'undefined' && document.pictureInPictureElement === this.videoEl && this.videoEl) {
      try {
        await document.exitPictureInPicture();
      } catch {
        // Ignore exit errors
      }
    } else if (
      this.videoEl
      && this.videoEl.webkitPresentationMode === 'picture-in-picture'
      && typeof this.videoEl.webkitSetPresentationMode === 'function'
    ) {
      try {
        this.videoEl.webkitSetPresentationMode('inline');
      } catch {
        // Ignore exit errors
      }
    }

    this._cleanupStreamAndTimer();

    if (wasActive && this.logger) {
      this.logger.info('PiP', `Modalità PiP Keep-Alive chiusa (${reason})`);
    }
    this._emit();
  }

  destroy() {
    this.stop('destroy');
    if (this.videoEl) {
      try {
        this.videoEl.remove();
      } catch {
        // Ignore
      }
      this.videoEl = null;
    }
    this.canvas = null;
    this.ctx = null;
  }
}

export class ScreenManager {
  constructor({ connectionManager, logger, wakeLockManager = null, onStateChange, iceGraceMs = MEDIA_ICE_GRACE_MS }) {
    this.connectionManager = connectionManager;
    this.logger = logger;
    this.wakeLockManager = wakeLockManager;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : () => {};
    this.iceGraceMs = typeof iceGraceMs === 'number' && iceGraceMs > 0 ? iceGraceMs : MEDIA_ICE_GRACE_MS;

    const profile = detectDeviceProfile();
    this.isAppleMobile = profile.platform === 'iOS' || profile.platform === 'iPadOS';

    this.state = 'idle'; // 'idle' | 'starting' | 'sharing' | 'receiving' | 'error'
    this.screenStream = null;
    this.micStream = null;
    this.localStream = null;
    this.remoteStream = null;
    this.activeCall = null;
    this.errorMessage = null;
    this.supported = this.isSupported();
    this.mediaIceState = 'new';
    this.iceGraceTimer = null;

    this.pipKeepAlive = new PipKeepAlive({
      logger: this.logger,
      onChange: () => this._emit()
    });

    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this.handleVisibilityResume();
      }
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  isSupported() {
    return typeof navigator !== 'undefined'
      && Boolean(navigator.mediaDevices)
      && typeof navigator.mediaDevices.getDisplayMedia === 'function'
      && typeof window !== 'undefined'
      && Boolean(window.isSecureContext);
  }

  getSnapshot() {
    const localVideoTracks = this.localStream && typeof this.localStream.getVideoTracks === 'function'
      ? this.localStream.getVideoTracks()
      : [];
    const micTracks = this.micStream && typeof this.micStream.getAudioTracks === 'function'
      ? this.micStream.getAudioTracks().filter((t) => t.readyState !== 'ended')
      : [];
    const remoteVideoTracks = this.remoteStream && typeof this.remoteStream.getVideoTracks === 'function'
      ? this.remoteStream.getVideoTracks()
      : [];
    const remoteAudioTracks = this.remoteStream && typeof this.remoteStream.getAudioTracks === 'function'
      ? this.remoteStream.getAudioTracks()
      : [];

    return {
      state: this.state,
      supported: this.supported,
      localStream: this.localStream,
      remoteStream: this.remoteStream,
      localVideoTrackCount: localVideoTracks.length,
      remoteVideoTrackCount: remoteVideoTracks.length,
      remoteHasAudio: remoteAudioTracks.length > 0,
      voipMicActive: micTracks.length > 0,
      pipKeepAliveSupported: this.pipKeepAlive.isSupported(),
      pipKeepAliveActive: this.pipKeepAlive.isActive(),
      pipKeepAliveError: this.pipKeepAlive.getLastError(),
      mediaIceState: this.mediaIceState,
      errorMessage: this.errorMessage
    };
  }

  _emit() {
    this.onStateChange(this.getSnapshot());
  }

  /**
   * Synchronous toggle to preserve iOS WebKit user activation token.
   */
  togglePipKeepAlive() {
    if (this.pipKeepAlive.isActive()) {
      this.pipKeepAlive.stop('disattivato dall’utente');
      return { ok: true, active: false };
    }
    if (this.state !== 'sharing') {
      return { ok: false, error: 'Avvia prima la condivisione schermo per attivare il PiP Keep-Alive.' };
    }
    const res = this.pipKeepAlive.start();
    return { ...res, active: this.pipKeepAlive.isActive() };
  }

  _clearIceGraceTimer() {
    if (this.iceGraceTimer) {
      clearTimeout(this.iceGraceTimer);
      this.iceGraceTimer = null;
    }
  }

  /**
   * 3-second freeze tolerance on foreground return: never resets MediaConnection or room immediately.
   * Only triggers recovery/warning if ICE remains disconnected/failed beyond `iceGraceMs`.
   */
  handleVisibilityResume() {
    if (!this.activeCall) return false;
    const pc = this.activeCall.peerConnection;
    if (!pc) return false;

    const ice = pc.iceConnectionState || 'unknown';
    this.mediaIceState = ice;

    if (ice === 'connected' || ice === 'completed') {
      this._clearIceGraceTimer();
      return false;
    }

    if (ice === 'disconnected' || ice === 'failed') {
      this._scheduleIceGraceCheck(this.activeCall, 'visibility-resume');
      return true;
    }
    return false;
  }

  _scheduleIceGraceCheck(call, reason) {
    if (this.iceGraceTimer || this.activeCall !== call) return;

    this.logger.info(
      'Screen',
      `Tolleranza freeze ICE attiva (${Math.round(this.iceGraceMs / 1000)}s) prima di intervenire`,
      reason
    );

    this.iceGraceTimer = setTimeout(() => {
      this.iceGraceTimer = null;
      if (this.activeCall !== call) return;

      const pc = call.peerConnection;
      const ice = pc?.iceConnectionState || this.mediaIceState;
      this.mediaIceState = ice;

      if (ice === 'connected' || ice === 'completed') {
        this.logger.info('Screen', `Flusso video ICE ristabilito entro la tolleranza (${ice})`);
        this.errorMessage = null;
        this._emit();
        return;
      }

      if (ice === 'disconnected' || ice === 'failed') {
        if (this.state === 'sharing' && this.localStream && this.connectionManager.isConnected()) {
          const liveTracks = this.localStream.getVideoTracks().filter((t) => t.readyState !== 'ended');
          if (liveTracks.length > 0) {
            this.logger.warn('Screen', `ICE video ancora ${ice} dopo ${Math.round(this.iceGraceMs / 1000)}s: riavvio stream verso peer...`);
            const newCall = this.connectionManager.callPeer(this.localStream, { kind: 'screen' });
            if (newCall) {
              try { call.close(); } catch { /* ignore */ }
              this.activeCall = newCall;
              this._attachOutgoingCallListeners(newCall);
              this._emit();
              return;
            }
          }
        }

        const msg = 'Connessione ICE del flusso video bloccata (NAT/Firewall o sospensione prolungata). Riprova la condivisione o configura un server TURN nella scheda Tecnico.';
        console.error('[AirDeck Screen]', msg);
        this.logger.error('Screen', `MediaConnection ICE ancora ${ice} dopo tolleranza`, msg);
        this.errorMessage = msg;
        this._emit();
      }
    }, this.iceGraceMs);
  }

  _bindMediaIceDiagnostics(call, roleLabel) {
    const attach = () => {
      const pc = call?.peerConnection;
      if (!pc || pc.__airdeckMediaBound) return Boolean(pc);
      pc.__airdeckMediaBound = true;

      const onIceChange = () => {
        if (this.activeCall !== call) return;
        const ice = pc.iceConnectionState || 'unknown';
        this.mediaIceState = ice;
        console.info(`[AirDeck Screen] MediaConnection ICE (${roleLabel}): ${ice}`);
        this.logger.info('Screen', `MediaConnection ICE (${roleLabel}): ${ice}`);

        if (ice === 'connected' || ice === 'completed') {
          this._clearIceGraceTimer();
          if (this.errorMessage) {
            this.errorMessage = null;
            this._emit();
          }
        } else if (ice === 'disconnected' || ice === 'failed') {
          this._scheduleIceGraceCheck(call, `ice-${ice}`);
        }
      };

      pc.addEventListener('iceconnectionstatechange', onIceChange);
      onIceChange();
      return true;
    };

    if (!attach()) {
      setTimeout(() => {
        if (this.activeCall === call) attach();
      }, 250);
    }
  }

  _attachOutgoingCallListeners(call) {
    this._bindMediaIceDiagnostics(call, 'mittente');

    call.on('close', () => {
      if (this.activeCall === call) {
        this._clearIceGraceTimer();
        this.pipKeepAlive.stop('chiusura chiamata media');
        this._stopLocalStream();
        this.activeCall = null;
        this.mediaIceState = 'closed';
        if (this.state === 'sharing') {
          this.state = 'idle';
          this._emit();
        }
      }
    });

    call.on('error', (err) => {
      if (this.activeCall !== call) return;
      const detail = err?.message || err?.type || String(err || 'errore sconosciuto');
      console.error('[AirDeck Screen] call.on(error) mittente:', err);
      this.logger.error('Screen', 'Errore call.on(error) durante trasmissione', detail);
      this._clearIceGraceTimer();
      this.pipKeepAlive.stop('errore chiamata media');
      this._stopLocalStream();
      this.state = 'error';
      this.errorMessage = `Errore stream WebRTC: ${detail}`;
      this._emit();
    });
  }

  async _acquireVoipMicStream() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return null;
    }
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const micTracks = micStream.getAudioTracks();
      if (micTracks.length > 0) {
        this.logger.info('KeepAlive', `Keep-Alive VoIP attivo (${micTracks.length} traccia microfono attiva)`);
        return micStream;
      }
      return null;
    } catch (err) {
      this.logger.warn(
        'KeepAlive',
        'Permesso microfono negato o non disponibile: avvio condivisione solo video',
        err?.message || err?.name || String(err)
      );
      return null;
    }
  }

  async startSharing({ includeAudio = true, enableVoipMic = this.isAppleMobile } = {}) {
    if (!this.supported) {
      this.state = 'error';
      this.errorMessage = 'Questo browser non supporta la condivisione schermo (getDisplayMedia). Puoi comunque ricevere lo schermo dal PC.';
      this._emit();
      return;
    }

    const remotePeerId = this.connectionManager.getRemotePeerId();
    if (!this.connectionManager.isConnected() || !remotePeerId) {
      this.state = 'error';
      this.errorMessage = 'Connetti prima un secondo dispositivo valido per condividere lo schermo.';
      this._emit();
      return;
    }

    this.state = 'starting';
    this.errorMessage = null;
    this._emit();

    if (this.wakeLockManager) {
      this.wakeLockManager.request();
    }

    if (this.remoteStream) {
      this.connectionManager.sendControl({ type: 'screen-takeover' });
      this._stopRemoteOnly();
    }

    let screenStream;
    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 60 }
        },
        audio: Boolean(includeAudio)
      });
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
        this.state = 'idle';
        this.errorMessage = null;
        this.logger.info('Screen', 'Condivisione schermo annullata dall’utente');
      } else {
        this.state = 'error';
        this.errorMessage = `Impossibile acquisire lo schermo: ${err?.message || err?.name || 'errore sconosciuto'}`;
        console.error('[AirDeck Screen] getDisplayMedia error:', err);
        this.logger.error('Screen', 'Errore acquisizione schermo', this.errorMessage);
      }
      this._emit();
      return;
    }

    const videoTracks = typeof screenStream.getVideoTracks === 'function' ? screenStream.getVideoTracks() : [];
    const activeVideoTracks = videoTracks.filter((t) => t.readyState !== 'ended');
    if (activeVideoTracks.length === 0) {
      screenStream.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* ignore */ }
      });
      this.state = 'error';
      this.errorMessage = 'Lo stream acquisito non contiene tracce video attive.';
      console.error('[AirDeck Screen]', this.errorMessage);
      this.logger.error('Screen', 'Stream schermo privo di tracce video attive');
      this._emit();
      return;
    }

    let micStream = null;
    if (enableVoipMic) {
      micStream = await this._acquireVoipMicStream();
    }

    this.screenStream = screenStream;
    this.micStream = micStream;
    this.localStream = combineMediaStreams(screenStream, micStream);

    const primaryTrack = activeVideoTracks[0];
    primaryTrack.addEventListener('ended', () => {
      this.logger.info('Screen', 'Condivisione terminata dalla barra di sistema (rilascio schermo, microfono e PiP)');
      this.stopSharing();
    }, { once: true });

    const call = this.connectionManager.callPeer(this.localStream, { kind: 'screen' });
    if (!call) {
      this._stopLocalStream();
      this.state = 'error';
      this.errorMessage = 'Impossibile avviare la chiamata media WebRTC verso il dispositivo remoto.';
      this._emit();
      return;
    }

    this.activeCall = call;
    this.state = 'sharing';
    this.pipKeepAlive.prepare();
    this._attachOutgoingCallListeners(call);
    this._emit();
  }

  handleIncomingCall(call) {
    const callerId = call?.peer || 'sconosciuto';

    if (this.localStream || this.micStream || this.screenStream) {
      this.pipKeepAlive.stop('cambio ruolo ricezione');
      this._stopLocalStream();
    }
    if (this.activeCall && this.activeCall !== call) {
      try {
        this.activeCall.close();
      } catch {
        // Ignore
      }
    }

    this._clearIceGraceTimer();
    this.activeCall = call;
    this.errorMessage = null;

    call.on('stream', (remoteStream) => {
      const videoTracks = typeof remoteStream?.getVideoTracks === 'function' ? remoteStream.getVideoTracks() : [];
      console.info(`[AirDeck Screen] Ricevuto remoteStream con ${videoTracks.length} tracce video`);
      this.logger.info('Screen', `Ricevuto remoteStream con ${videoTracks.length} tracce video`);

      if (videoTracks.length === 0) {
        this.logger.warn('Screen', 'Attenzione: remoteStream ricevuto senza tracce video attive');
      }

      this.remoteStream = remoteStream;
      this.state = 'receiving';
      if (this.wakeLockManager) {
        this.wakeLockManager.request();
      }
      this._bindMediaIceDiagnostics(call, 'ricevente');
      this._emit();
    });

    call.on('close', () => {
      if (this.activeCall === call) {
        this._clearIceGraceTimer();
        this._stopRemoteOnly();
        this.state = 'idle';
        this.mediaIceState = 'closed';
        this.logger.info('Screen', `Condivisione schermo remota terminata (${callerId})`);
        this._emit();
      }
    });

    call.on('error', (err) => {
      const detail = err?.message || err?.type || String(err || 'errore sconosciuto');
      console.error('[AirDeck Screen] call.on(error) ricevente:', err);
      this.logger.error('Screen', 'Errore call.on(error) in ricezione', detail);
      this._clearIceGraceTimer();
      this._stopRemoteOnly();
      this.state = 'error';
      this.errorMessage = `Errore ricezione schermo: ${detail}`;
      this._emit();
    });

    try {
      call.answer();
      this._bindMediaIceDiagnostics(call, 'ricevente');
    } catch (err) {
      const detail = err?.message || String(err || 'errore risposta chiamata');
      console.error('[AirDeck Screen] call.answer() error:', err);
      this.logger.error('Screen', 'Errore risposta chiamata media', detail);
      this.state = 'error';
      this.errorMessage = `Impossibile rispondere alla chiamata video: ${detail}`;
      this._emit();
    }
  }

  handleControlMessage(msg) {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'screen-stop') {
      this._clearIceGraceTimer();
      this._stopRemoteOnly();
      if (this.state === 'receiving') {
        this.state = 'idle';
        this.logger.info('Screen', 'Il dispositivo remoto ha fermato la condivisione');
        this._emit();
      }
      return true;
    }
    if (msg.type === 'screen-takeover') {
      if (this.state === 'sharing' || this.localStream || this.micStream) {
        this.logger.info('Screen', 'Cambio ruolo: il dispositivo remoto inizia la condivisione');
        this._clearIceGraceTimer();
        this.pipKeepAlive.stop('cambio ruolo takeover');
        this._stopLocalStream();
        if (this.activeCall) {
          try {
            this.activeCall.close();
          } catch {
            // Ignore
          }
          this.activeCall = null;
        }
        this.state = 'idle';
        this._emit();
      }
      return true;
    }
    return false;
  }

  stopSharing(notifyRemote = true) {
    const wasSharing = Boolean(this.localStream || this.micStream || this.screenStream || this.state === 'sharing');
    this._clearIceGraceTimer();
    this.pipKeepAlive.stop('stop condivisione');
    this._stopLocalStream();
    if (this.activeCall && wasSharing) {
      try {
        this.activeCall.close();
      } catch {
        // Ignore
      }
      this.activeCall = null;
    }
    if (notifyRemote && wasSharing) {
      this.connectionManager.sendControl({ type: 'screen-stop' });
      this.logger.info('Screen', 'Condivisione schermo arrestata');
    }
    if (this.state === 'sharing' || this.state === 'starting') {
      this.state = 'idle';
    }
    this._emit();
  }

  resetOnDisconnect() {
    this._clearIceGraceTimer();
    this.pipKeepAlive.stop('disconnessione');
    this._stopLocalStream();
    this._stopRemoteOnly();
    this.state = 'idle';
    this.mediaIceState = 'closed';
    this.errorMessage = null;
    this._emit();
  }

  destroy() {
    this.resetOnDisconnect();
    this.pipKeepAlive.destroy();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  _stopLocalStream() {
    const seen = new Set();
    const stopStream = (stream) => {
      if (!stream || typeof stream.getTracks !== 'function') return;
      for (const track of stream.getTracks()) {
        if (seen.has(track)) continue;
        seen.add(track);
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    };

    const hadMic = Boolean(this.micStream);
    stopStream(this.localStream);
    stopStream(this.screenStream);
    stopStream(this.micStream);

    this.localStream = null;
    this.screenStream = null;
    this.micStream = null;

    if (hadMic && this.logger) {
      this.logger.info('KeepAlive', 'Traccia microfono VoIP arrestata e rilasciata');
    }
  }

  _stopRemoteOnly() {
    if (this.activeCall && !this.localStream) {
      try {
        this.activeCall.close();
      } catch {
        // Ignore
      }
      this.activeCall = null;
    }
    this.remoteStream = null;
  }

  isFullscreenActive(containerEl, videoEl) {
    const fsEl = typeof document !== 'undefined'
      ? (document.fullscreenElement || document.webkitFullscreenElement || null)
      : null;
    if (fsEl && (fsEl === containerEl || fsEl === videoEl)) {
      return true;
    }
    if (videoEl && videoEl.webkitDisplayingFullscreen) {
      return true;
    }
    if (containerEl && containerEl.classList && typeof containerEl.classList.contains === 'function') {
      return containerEl.classList.contains('is-pseudo-fullscreen');
    }
    return false;
  }

  async toggleFullscreen(containerEl, videoEl) {
    const hasDoc = typeof document !== 'undefined';
    const isPseudo = Boolean(
      containerEl && containerEl.classList && typeof containerEl.classList.contains === 'function'
      && containerEl.classList.contains('is-pseudo-fullscreen')
    );

    if (this.isFullscreenActive(containerEl, videoEl)) {
      try {
        if (isPseudo) {
          containerEl.classList.remove('is-pseudo-fullscreen');
          if (this.logger) this.logger.info('Screen', 'Uscita da schermo intero');
          return false;
        }
        if (hasDoc && document.fullscreenElement && typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen();
          return false;
        }
        if (hasDoc && document.webkitFullscreenElement && typeof document.webkitExitFullscreen === 'function') {
          await document.webkitExitFullscreen();
          return false;
        }
        if (videoEl && videoEl.webkitDisplayingFullscreen && typeof videoEl.webkitExitFullscreen === 'function') {
          videoEl.webkitExitFullscreen();
          return false;
        }
      } catch (err) {
        if (this.logger) {
          this.logger.warn('Screen', 'Impossibile uscire dallo schermo intero', err?.message || String(err));
        }
      }
      return this.isFullscreenActive(containerEl, videoEl);
    }

    // Prefer native Fullscreen API on the container so the overlay exit button remains visible
    if (containerEl && typeof containerEl.requestFullscreen === 'function') {
      try {
        await containerEl.requestFullscreen();
        if (this.logger) this.logger.info('Screen', 'Schermo intero attivato');
        return true;
      } catch {
        // Fall through to WebKit / video / CSS pseudo-fullscreen
      }
    }

    if (containerEl && typeof containerEl.webkitRequestFullscreen === 'function') {
      try {
        await containerEl.webkitRequestFullscreen();
        if (this.logger) this.logger.info('Screen', 'Schermo intero WebKit attivato');
        return true;
      } catch {
        // Fall through to iOS video fullscreen / CSS pseudo-fullscreen
      }
    }

    if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
      try {
        videoEl.webkitEnterFullscreen();
        if (this.logger) this.logger.info('Screen', 'Schermo intero video iOS attivato');
        return true;
      } catch {
        // Fall through to CSS pseudo-fullscreen
      }
    }

    // Always-working fallback (e.g. iOS Standalone WebView where native Fullscreen API is restricted)
    if (containerEl && containerEl.classList && typeof containerEl.classList.add === 'function') {
      containerEl.classList.add('is-pseudo-fullscreen');
      if (this.logger) this.logger.info('Screen', 'Schermo intero (modalità adattiva) attivato');
      return true;
    }

    return false;
  }

  async togglePiP(videoEl) {
    if (!videoEl || !document.pictureInPictureEnabled) return false;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await videoEl.requestPictureInPicture();
      }
      return true;
    } catch {
      return false;
    }
  }
}

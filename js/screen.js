/**
 * AirDeck ScreenManager — Unidirectional screen mirroring with seamless role swap.
 * - Background Keep-Alive (sender only): silent 1s PCM WAV `<audio loop playsinline>`
 *   + Screen Wake Lock during active sharing.
 * - 3-second ICE freeze tolerance on `visibilitychange` so iOS foreground resume
 *   never resets an active MediaConnection or room prematurely.
 * - Validates active video tracks before placing `peer.call(remotePeerId, localStream)`.
 * - Keeps remote `<video>` strictly dedicated to `remoteStream` (no local mirror loop).
 */
import { MEDIA_ICE_GRACE_MS } from './config.js';

/**
 * Generates a valid 1-second silent mono 8-bit PCM WAV as a Base64 Data URI.
 * Pure function exported for unit testing.
 */
export function buildSilentWavDataUri(durationSec = 1, sampleRate = 8000) {
  const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
  const byteLength = 44 + numSamples;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);       // PCM header size
  view.setUint16(20, 1, true);        // PCM format
  view.setUint16(22, 1, true);        // 1 channel (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate (sampleRate * 1 * 1)
  view.setUint16(32, 1, true);        // block align
  view.setUint16(34, 8, true);        // 8 bits per sample
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);

  // 8-bit unsigned PCM silence is 128 (0x80)
  const bytes = new Uint8Array(buffer);
  bytes.fill(128, 44);

  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = typeof globalThis.btoa === 'function'
    ? globalThis.btoa(binary)
    : Buffer.from(bytes).toString('base64');
  return `data:audio/wav;base64,${b64}`;
}

/**
 * Manages a silent `<audio loop playsinline>` element active strictly while sharing screen
 * to help keep iOS Safari/PWA WebRTC sessions alive briefly in background.
 */
export class SilentAudioKeepAlive {
  constructor(logger = null) {
    this.logger = logger;
    this.audioEl = null;
    this.active = false;
    this.dataUri = null;
  }

  isActive() {
    return this.active;
  }

  start() {
    if (this.active) return true;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return false;
    }

    try {
      if (!this.dataUri) {
        this.dataUri = buildSilentWavDataUri(1, 8000);
      }
      const audio = document.createElement('audio');
      audio.loop = true;
      audio.playsInline = true;
      audio.setAttribute('playsinline', '');
      audio.volume = 0.01;
      audio.src = this.dataUri;
      this.audioEl = audio;
      this.active = true;

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          this.active = false;
          if (this.logger) {
            this.logger.warn('KeepAlive', 'Audio keep-alive silenzioso bloccato dal browser', err?.message || String(err));
          }
        });
      }
      if (this.logger) {
        this.logger.info('KeepAlive', 'Audio keep-alive silenzioso avviato (condivisione schermo attiva)');
      }
      return true;
    } catch (err) {
      this.active = false;
      if (this.logger) {
        this.logger.warn('KeepAlive', 'Impossibile avviare audio keep-alive silenzioso', err?.message || String(err));
      }
      return false;
    }
  }

  stop() {
    const wasActive = this.active || Boolean(this.audioEl);
    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.removeAttribute('src');
        this.audioEl.load();
      } catch {
        // Ignore cleanup errors
      }
      this.audioEl = null;
    }
    this.active = false;
    if (wasActive && this.logger) {
      this.logger.info('KeepAlive', 'Audio keep-alive silenzioso arrestato');
    }
  }
}

export class ScreenManager {
  constructor({ connectionManager, logger, wakeLockManager = null, onStateChange, iceGraceMs = MEDIA_ICE_GRACE_MS }) {
    this.connectionManager = connectionManager;
    this.logger = logger;
    this.wakeLockManager = wakeLockManager;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : () => {};
    this.iceGraceMs = typeof iceGraceMs === 'number' && iceGraceMs > 0 ? iceGraceMs : MEDIA_ICE_GRACE_MS;

    this.state = 'idle'; // 'idle' | 'starting' | 'sharing' | 'receiving' | 'error'
    this.localStream = null;
    this.remoteStream = null;
    this.activeCall = null;
    this.errorMessage = null;
    this.supported = this.isSupported();
    this.mediaIceState = 'new';
    this.iceGraceTimer = null;
    this.keepAlive = new SilentAudioKeepAlive(logger);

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
      mediaIceState: this.mediaIceState,
      keepAliveActive: this.keepAlive.isActive(),
      errorMessage: this.errorMessage
    };
  }

  _emit() {
    this.onStateChange(this.getSnapshot());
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
        // Attempt seamless media re-call if we are the sender and still have a live localStream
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
        this.keepAlive.stop();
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
      this.keepAlive.stop();
      this._stopLocalStream();
      this.state = 'error';
      this.errorMessage = `Errore stream WebRTC: ${detail}`;
      this._emit();
    });
  }

  async startSharing({ includeAudio = true } = {}) {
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

    // Start silent audio keep-alive & Wake Lock inside user tap gesture for iOS Safari compatibility
    this.keepAlive.start();
    if (this.wakeLockManager) {
      this.wakeLockManager.request();
    }

    // Notify peer if we are taking over the broadcast role
    if (this.remoteStream) {
      this.connectionManager.sendControl({ type: 'screen-takeover' });
      this._stopRemoteOnly();
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 60 }
        },
        audio: Boolean(includeAudio)
      });
    } catch (err) {
      this.keepAlive.stop();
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

    // Verify active video tracks before placing MediaConnection call
    const videoTracks = typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
    const activeVideoTracks = videoTracks.filter((t) => t.readyState !== 'ended');
    if (activeVideoTracks.length === 0) {
      this.keepAlive.stop();
      stream.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* ignore */ }
      });
      this.state = 'error';
      this.errorMessage = 'Lo stream acquisito non contiene tracce video attive.';
      console.error('[AirDeck Screen]', this.errorMessage);
      this.logger.error('Screen', 'Stream schermo privo di tracce video attive');
      this._emit();
      return;
    }

    this.localStream = stream;
    const primaryTrack = activeVideoTracks[0];
    primaryTrack.addEventListener('ended', () => {
      this.logger.info('Screen', 'Condivisione terminata dalla barra di sistema');
      this.stopSharing();
    }, { once: true });

    const call = this.connectionManager.callPeer(stream, { kind: 'screen' });
    if (!call) {
      this.keepAlive.stop();
      this._stopLocalStream();
      this.state = 'error';
      this.errorMessage = 'Impossibile avviare la chiamata media WebRTC verso il dispositivo remoto.';
      this._emit();
      return;
    }

    this.activeCall = call;
    this.state = 'sharing';
    this._attachOutgoingCallListeners(call);
    this._emit();
  }

  handleIncomingCall(call) {
    const callerId = call?.peer || 'sconosciuto';

    // Enforce unidirectional mirroring: stop local share & keep-alive if peer takes over
    if (this.localStream) {
      this.keepAlive.stop();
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

    // Register stream/close/error listeners BEFORE answering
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

    // Answer with no local stream (receive-only on PC/receiver)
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
      if (this.state === 'sharing' || this.localStream) {
        this.logger.info('Screen', 'Cambio ruolo: il dispositivo remoto inizia la condivisione');
        this._clearIceGraceTimer();
        this.keepAlive.stop();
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
    const wasSharing = Boolean(this.localStream || this.state === 'sharing');
    this._clearIceGraceTimer();
    this.keepAlive.stop();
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
    this.keepAlive.stop();
    this._stopLocalStream();
    this._stopRemoteOnly();
    this.state = 'idle';
    this.mediaIceState = 'closed';
    this.errorMessage = null;
    this._emit();
  }

  destroy() {
    this.resetOnDisconnect();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  _stopLocalStream() {
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      });
      this.localStream = null;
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

  async toggleFullscreen(containerEl, videoEl) {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (containerEl && containerEl.requestFullscreen) {
        await containerEl.requestFullscreen();
      } else if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
        videoEl.webkitEnterFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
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

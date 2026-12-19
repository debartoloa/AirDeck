/**
 * AirDeck ScreenManager — Unidirectional screen mirroring with seamless role swap.
 * Detects getDisplayMedia() support (gracefully disabling capture on iOS Safari / unsupported mobile browsers)
 * while always preserving remote stream playback.
 */
export class ScreenManager {
  constructor({ connectionManager, logger, onStateChange }) {
    this.connectionManager = connectionManager;
    this.logger = logger;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : () => {};

    this.state = 'idle'; // 'idle' | 'starting' | 'sharing' | 'receiving' | 'error'
    this.localStream = null;
    this.remoteStream = null;
    this.activeCall = null;
    this.errorMessage = null;
    this.supported = this.isSupported();
  }

  isSupported() {
    return typeof navigator !== 'undefined'
      && Boolean(navigator.mediaDevices)
      && typeof navigator.mediaDevices.getDisplayMedia === 'function'
      && typeof window !== 'undefined'
      && Boolean(window.isSecureContext);
  }

  getSnapshot() {
    return {
      state: this.state,
      supported: this.supported,
      localStream: this.localStream,
      remoteStream: this.remoteStream,
      errorMessage: this.errorMessage
    };
  }

  _emit() {
    this.onStateChange(this.getSnapshot());
  }

  async startSharing({ includeAudio = true } = {}) {
    if (!this.supported) {
      this.state = 'error';
      this.errorMessage = 'Questo browser non supporta la condivisione schermo (getDisplayMedia). Puoi comunque ricevere lo schermo dal PC.';
      this._emit();
      return;
    }

    if (!this.connectionManager.isConnected()) {
      this.state = 'error';
      this.errorMessage = 'Connetti prima un secondo dispositivo per condividere lo schermo.';
      this._emit();
      return;
    }

    this.state = 'starting';
    this.errorMessage = null;
    this._emit();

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
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
        this.state = 'idle';
        this.errorMessage = null;
        this.logger.info('Screen', 'Condivisione schermo annullata dall’utente');
      } else {
        this.state = 'error';
        this.errorMessage = `Impossibile acquisire lo schermo: ${err?.message || err?.name || 'errore sconosciuto'}`;
        this.logger.error('Screen', 'Errore acquisizione schermo', this.errorMessage);
      }
      this._emit();
      return;
    }

    this.localStream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        this.logger.info('Screen', 'Condivisione terminata dalla barra di sistema');
        this.stopSharing();
      }, { once: true });
    }

    const call = this.connectionManager.callPeer(stream, { kind: 'screen' });
    if (!call) {
      this._stopLocalStream();
      this.state = 'error';
      this.errorMessage = 'Impossibile avviare la chiamata media WebRTC verso il dispositivo remoto.';
      this._emit();
      return;
    }

    this.activeCall = call;
    this.state = 'sharing';
    this.logger.info('Screen', 'Condivisione schermo avviata');

    call.on('close', () => {
      if (this.activeCall === call) {
        this._stopLocalStream();
        this.activeCall = null;
        if (this.state === 'sharing') {
          this.state = 'idle';
          this._emit();
        }
      }
    });

    call.on('error', (err) => {
      this.logger.error('Screen', 'Errore stream video WebRTC', err?.message || String(err));
      this._stopLocalStream();
      this.state = 'error';
      this.errorMessage = `Errore stream WebRTC: ${err?.message || 'connessione video interrotta'}`;
      this._emit();
    });

    this._emit();
  }

  handleIncomingCall(call) {
    // Enforce unidirectional mirroring: stop local share if peer takes over
    if (this.localStream) {
      this._stopLocalStream();
    }
    if (this.activeCall && this.activeCall !== call) {
      try {
        this.activeCall.close();
      } catch {
        // Ignore
      }
    }

    this.activeCall = call;
    this.errorMessage = null;
    call.answer();

    call.on('stream', (stream) => {
      this.remoteStream = stream;
      this.state = 'receiving';
      this.logger.info('Screen', 'Ricezione schermo remoto attiva');
      this._emit();
    });

    call.on('close', () => {
      if (this.activeCall === call) {
        this._stopRemoteOnly();
        this.state = 'idle';
        this.logger.info('Screen', 'Condivisione schermo remota terminata');
        this._emit();
      }
    });

    call.on('error', (err) => {
      this.logger.error('Screen', 'Errore ricezione stream video', err?.message || String(err));
      this._stopRemoteOnly();
      this.state = 'error';
      this.errorMessage = `Errore ricezione schermo: ${err?.message || 'stream interrotto'}`;
      this._emit();
    });
  }

  handleControlMessage(msg) {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'screen-stop') {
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
    this._stopLocalStream();
    this._stopRemoteOnly();
    this.state = 'idle';
    this.errorMessage = null;
    this._emit();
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

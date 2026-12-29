/**
 * Screen Wake Lock manager with visibilitychange auto-reacquire and silent fallback.
 */
export class WakeLockManager {
  constructor({ enabled = true, logger = null, onStatusChange = null } = {}) {
    this.enabled = Boolean(enabled);
    this.logger = logger;
    this.onStatusChange = onStatusChange;
    this.sentinel = null;
    this.active = false;
    this.supported = typeof navigator !== 'undefined'
      && 'wakeLock' in navigator
      && typeof window !== 'undefined'
      && Boolean(window.isSecureContext);

    this._handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && this.enabled) {
        this.request();
      }
    };

    // Some mobile browsers require a user gesture before granting wakeLock on first load
    this._handleUserGesture = () => {
      if (this.enabled && this.supported && !this.active) {
        this.request();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._handleVisibilityChange);
      document.addEventListener('pointerdown', this._handleUserGesture, { passive: true });
    }
  }

  isSupported() {
    return this.supported;
  }

  isActive() {
    return this.active;
  }

  _emit() {
    if (typeof this.onStatusChange === 'function') {
      this.onStatusChange({
        supported: this.supported,
        enabled: this.enabled,
        active: this.active
      });
    }
  }

  async request() {
    if (!this.enabled || !this.supported) {
      this.active = false;
      this._emit();
      return false;
    }
    if (this.sentinel) {
      this.active = true;
      this._emit();
      return true;
    }
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.active = true;
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null;
        this.active = false;
        this._emit();
      });
      if (this.logger) {
        this.logger.info('WakeLock', 'Schermo attivo (Wake Lock acquisito)');
      }
      this._emit();
      return true;
    } catch {
      // Silent fallback when blocked by battery saver, background tab, or browser policy
      this.sentinel = null;
      this.active = false;
      this._emit();
      return false;
    }
  }

  async release() {
    if (this.sentinel) {
      try {
        await this.sentinel.release();
      } catch {
        // Ignore release errors
      }
      this.sentinel = null;
    }
    this.active = false;
    this._emit();
  }

  async setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.enabled) {
      await this.request();
    } else {
      await this.release();
      if (this.logger) {
        this.logger.info('WakeLock', 'Wake Lock disattivato dalle impostazioni');
      }
    }
  }

  async toggle() {
    await this.setEnabled(!this.enabled);
    return this.enabled;
  }

  destroy() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._handleVisibilityChange);
      document.removeEventListener('pointerdown', this._handleUserGesture);
    }
    this.release();
  }
}

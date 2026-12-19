/**
 * Explicit Finite State Machine (FSM) and ring-buffer Diagnostic Logger for AirDeck.
 */

export const ConnectionState = Object.freeze({
  BOOTING: 'BOOTING',
  HOST_WAITING: 'HOST_WAITING',
  CONNECTING_DIRECT: 'CONNECTING_DIRECT',
  FALLBACK_RELAY: 'FALLBACK_RELAY',
  CONNECTING_RELAY: 'CONNECTING_RELAY',
  CONNECTED: 'CONNECTED',
  RECONNECTING: 'RECONNECTING',
  ERROR: 'ERROR'
});

export const STATE_LABELS = Object.freeze({
  [ConnectionState.BOOTING]: 'Avvio in corso...',
  [ConnectionState.HOST_WAITING]: 'In attesa del secondo dispositivo...',
  [ConnectionState.CONNECTING_DIRECT]: 'Connessione P2P diretta...',
  [ConnectionState.FALLBACK_RELAY]: 'Passaggio a Cloud Relay (TURN)...',
  [ConnectionState.CONNECTING_RELAY]: 'Connessione tramite Cloud Relay...',
  [ConnectionState.CONNECTED]: 'Connesso',
  [ConnectionState.RECONNECTING]: 'Riconnessione in corso...',
  [ConnectionState.ERROR]: 'Errore di connessione'
});

const ALLOWED_TRANSITIONS = Object.freeze({
  [ConnectionState.BOOTING]: [
    ConnectionState.HOST_WAITING,
    ConnectionState.CONNECTING_DIRECT,
    ConnectionState.CONNECTING_RELAY,
    ConnectionState.ERROR
  ],
  [ConnectionState.HOST_WAITING]: [
    ConnectionState.CONNECTED,
    ConnectionState.CONNECTING_DIRECT,
    ConnectionState.CONNECTING_RELAY,
    ConnectionState.RECONNECTING,
    ConnectionState.BOOTING,
    ConnectionState.ERROR
  ],
  [ConnectionState.CONNECTING_DIRECT]: [
    ConnectionState.CONNECTED,
    ConnectionState.FALLBACK_RELAY,
    ConnectionState.HOST_WAITING,
    ConnectionState.BOOTING,
    ConnectionState.ERROR
  ],
  [ConnectionState.FALLBACK_RELAY]: [
    ConnectionState.CONNECTING_RELAY,
    ConnectionState.HOST_WAITING,
    ConnectionState.BOOTING,
    ConnectionState.ERROR
  ],
  [ConnectionState.CONNECTING_RELAY]: [
    ConnectionState.CONNECTED,
    ConnectionState.HOST_WAITING,
    ConnectionState.BOOTING,
    ConnectionState.ERROR
  ],
  [ConnectionState.CONNECTED]: [
    ConnectionState.HOST_WAITING,
    ConnectionState.RECONNECTING,
    ConnectionState.CONNECTING_DIRECT,
    ConnectionState.CONNECTING_RELAY,
    ConnectionState.BOOTING,
    ConnectionState.ERROR
  ],
  [ConnectionState.RECONNECTING]: [
    ConnectionState.HOST_WAITING,
    ConnectionState.CONNECTING_DIRECT,
    ConnectionState.CONNECTING_RELAY,
    ConnectionState.CONNECTED,
    ConnectionState.BOOTING,
    ConnectionState.ERROR
  ],
  [ConnectionState.ERROR]: [
    ConnectionState.BOOTING,
    ConnectionState.HOST_WAITING,
    ConnectionState.CONNECTING_DIRECT,
    ConnectionState.CONNECTING_RELAY,
    ConnectionState.RECONNECTING
  ]
});

export class DiagnosticLogger {
  constructor(maxEntries = 250) {
    this.maxEntries = maxEntries;
    this.entries = [];
    this.listeners = new Set();
  }

  log(level, category, message, detail = null) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toISOString(),
      level,
      category,
      message: String(message || ''),
      detail: detail ? String(detail) : null
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    for (const listener of this.listeners) {
      listener(entry, this.entries);
    }
    return entry;
  }

  info(category, message, detail = null) {
    return this.log('info', category, message, detail);
  }

  warn(category, message, detail = null) {
    return this.log('warn', category, message, detail);
  }

  error(category, message, detail = null) {
    return this.log('error', category, message, detail);
  }

  state(category, message, detail = null) {
    return this.log('state', category, message, detail);
  }

  getEntries() {
    return [...this.entries];
  }

  clear() {
    this.entries = [];
    for (const listener of this.listeners) {
      listener(null, this.entries);
    }
  }

  exportText() {
    return this.entries
      .map((e) => `[${e.ts}] [${e.level.toUpperCase()}] [${e.category}] ${e.message}${e.detail ? ` — ${e.detail}` : ''}`)
      .join('\n');
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export class ConnectionFSM {
  constructor(logger = null) {
    this.currentState = ConnectionState.BOOTING;
    this.context = {};
    this.logger = logger;
    this.listeners = new Set();
  }

  getState() {
    return this.currentState;
  }

  getContext() {
    return { ...this.context };
  }

  canTransition(nextState) {
    if (!Object.values(ConnectionState).includes(nextState)) return false;
    if (nextState === this.currentState) return true;
    const allowed = ALLOWED_TRANSITIONS[this.currentState] || [];
    return allowed.includes(nextState);
  }

  transitionTo(nextState, context = {}) {
    if (!Object.values(ConnectionState).includes(nextState)) {
      throw new Error(`Invalid FSM state: ${String(nextState)}`);
    }

    const prevState = this.currentState;
    if (prevState !== nextState && !this.canTransition(nextState)) {
      const msg = `Transizione FSM non consentita: ${prevState} -> ${nextState}`;
      if (this.logger) {
        this.logger.warn('FSM', msg);
      }
      throw new Error(msg);
    }

    this.currentState = nextState;
    this.context = { ...context };

    if (this.logger && prevState !== nextState) {
      const reason = context.error?.title || context.message || '';
      this.logger.state('FSM', `${prevState} -> ${nextState}`, reason || null);
    }

    const snapshot = {
      state: this.currentState,
      prevState,
      label: STATE_LABELS[this.currentState] || this.currentState,
      context: this.getContext()
    };

    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener({
      state: this.currentState,
      prevState: null,
      label: STATE_LABELS[this.currentState] || this.currentState,
      context: this.getContext()
    });
    return () => this.listeners.delete(listener);
  }
}

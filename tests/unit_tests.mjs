/**
 * AirDeck pure unit tests (Node.js ES Modules, zero external dependencies).
 */
import assert from 'node:assert/strict';
import {
  APP_VERSION,
  DEFAULT_STUN_SERVERS,
  MEDIA_ICE_GRACE_MS,
  ROOM_CODE_LENGTH,
  SIGNALING_RETRY_DELAYS_MS,
  detectIOSBrowserStatus,
  extractCacheVersion,
  formatBytes,
  formatSpeed,
  generateRoomCode,
  isNewerVersion,
  isNonSafariIOS,
  isValidRoomCode,
  mergeIceServers,
  normalizeIceServersResponse,
  normalizeRoomCode
} from '../js/config.js';
import { ConnectionManager } from '../js/connection.js';
import { ConnectionFSM, ConnectionState, DiagnosticLogger } from '../js/fsm.js';
import { decodeOfflineSdp, encodeOfflineSdp, waitForIceGatheringComplete } from '../js/offlinePeer.js';
import { ScreenManager, combineMediaStreams, formatElapsedTimer } from '../js/screen.js';
import {
  clearTurnCredentials,
  deleteTurnProfile,
  getActiveTurnConfig,
  hasValidTurnConfig,
  loadSettings,
  loadTurnState,
  saveSettings,
  saveTurnProfile,
  saveWorkerUrl,
  setActiveTurnProvider
} from '../js/storage.js';
import { decodeChunkPacket, encodeChunkPacket } from '../js/transfer.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

class MockEmitter {
  constructor() {
    this.handlers = new Map();
  }
  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event).push(fn);
  }
  emit(event, ...args) {
    for (const fn of this.handlers.get(event) || []) {
      fn(...args);
    }
  }
}

class MockDataConn extends MockEmitter {
  constructor(peerId) {
    super();
    this.peer = peerId;
    this.open = false;
    this.metadata = { deviceName: 'iPhone Test', platform: 'iOS' };
    this.sent = [];
  }
  send(data) {
    this.sent.push(data);
  }
  close() {
    this.open = false;
  }
}

class MockPeer extends MockEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.disconnected = false;
    this.destroyed = false;
    this.reconnectCalls = 0;
    this.connectCalls = 0;
  }
  reconnect() {
    this.reconnectCalls += 1;
  }
  connect(targetId) {
    this.connectCalls += 1;
    return new MockDataConn(targetId);
  }
  destroy() {
    this.destroyed = true;
  }
}

console.log('Running AirDeck unit tests...');

await test('APP_VERSION is valid pre-release v0.12.0 and includes Cloudflare STUN default', () => {
  assert.equal(APP_VERSION, '0.12.0');
  assert.equal(DEFAULT_STUN_SERVERS.includes('stun:stun.cloudflare.com:3478'), true);
  assert.equal(DEFAULT_STUN_SERVERS.includes('stun:stun.l.google.com:19302'), true);
  assert.equal(MEDIA_ICE_GRACE_MS, 3000);
  assert.deepEqual(Array.from(SIGNALING_RETRY_DELAYS_MS), [1000, 2000, 4000, 8000]);
});

await test('generateRoomCode returns valid 6-char readable code', () => {
  for (let i = 0; i < 30; i += 1) {
    const code = generateRoomCode();
    assert.equal(code.length, ROOM_CODE_LENGTH);
    assert.equal(isValidRoomCode(code), true, `Expected valid code, got ${code}`);
  }
});

await test('normalizeRoomCode strips invalid chars and uppercases', () => {
  assert.equal(normalizeRoomCode('a7-k9 m2!'), 'A7K9M2');
  assert.equal(normalizeRoomCode('abcdefghi'), 'ABCDEF');
  assert.equal(normalizeRoomCode(''), '');
});

await test('isValidRoomCode rejects ambiguous/short codes', () => {
  assert.equal(isValidRoomCode('A7K9M2'), true);
  assert.equal(isValidRoomCode('A7K9M'), false);
  assert.equal(isValidRoomCode('0O1IAB'), false);
  assert.equal(isValidRoomCode('a7k9m2'), false);
});

await test('encodeChunkPacket / decodeChunkPacket binary round-trip', () => {
  const payload = new Uint8Array([0, 1, 2, 127, 128, 254, 255, 42]);
  const encoded = encodeChunkPacket(123456, 78, payload);
  assert.equal(encoded.byteLength, 8 + payload.byteLength);

  const decoded = decodeChunkPacket(encoded);
  assert.equal(decoded.transferIdNum, 123456);
  assert.equal(decoded.chunkIndex, 78);
  assert.deepEqual(Array.from(decoded.payload), Array.from(payload));
});

await test('decodeChunkPacket rejects truncated buffers', () => {
  assert.throws(() => decodeChunkPacket(new Uint8Array([1, 2, 3])));
});

await test('ConnectionFSM allows valid lifecycle and rejects invalid jump', () => {
  const logger = new DiagnosticLogger(3);
  const fsm = new ConnectionFSM(logger);
  assert.equal(fsm.getState(), ConnectionState.BOOTING);

  fsm.transitionTo(ConnectionState.CONNECTING_DIRECT, { roomCode: 'A7K9M2' });
  assert.equal(fsm.getState(), ConnectionState.CONNECTING_DIRECT);

  fsm.transitionTo(ConnectionState.FALLBACK_RELAY);
  assert.equal(fsm.getState(), ConnectionState.FALLBACK_RELAY);

  // Cannot jump directly from FALLBACK_RELAY to CONNECTED
  assert.throws(() => fsm.transitionTo(ConnectionState.CONNECTED));

  fsm.transitionTo(ConnectionState.CONNECTING_RELAY);
  fsm.transitionTo(ConnectionState.CONNECTED);
  assert.equal(fsm.getState(), ConnectionState.CONNECTED);

  // Ring buffer caps at maxEntries (3)
  assert.equal(logger.getEntries().length, 3);
});

await test('hasValidTurnConfig validates turn: and turns: URLs', () => {
  assert.equal(hasValidTurnConfig({ turnUrl: '' }), false);
  assert.equal(hasValidTurnConfig({ turnUrl: 'stun:stun.l.google.com:19302' }), false);
  assert.equal(hasValidTurnConfig({ turnUrl: 'turn:relay.example.com:3478' }), true);
  assert.equal(hasValidTurnConfig({ turnUrl: 'turns:relay.example.com:5349?transport=tcp' }), true);
});

await test('formatBytes and formatSpeed produce readable units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatSpeed(0), '0 KB/s');
  assert.equal(formatSpeed(512 * 1024), '512 KB/s');
  assert.equal(formatSpeed(2.5 * 1024 * 1024), '2.50 MB/s');
});

await test('ConnectionManager preserves active P2P/Mirroring on signaling drop and recovers on open', async () => {
  const prevPeer = globalThis.Peer;
  let lastPeer = null;
  globalThis.Peer = class extends MockPeer {
    constructor(id) {
      super(id);
      lastPeer = this;
    }
  };

  try {
    const logger = new DiagnosticLogger(50);
    const fsm = new ConnectionFSM(logger);
    const events = [];
    const cm = new ConnectionManager({
      fsm,
      logger,
      settings: loadSettings(),
      retryDelaysMs: [15, 25, 35],
      onEvent: (type, payload) => events.push({ type, payload })
    });

    cm.startHost('A7K9M2');
    lastPeer.emit('open', 'airdeck-room-A7K9M2');
    assert.equal(fsm.getState(), ConnectionState.HOST_WAITING);

    // Simulate incoming P2P DataChannel connected
    const conn = new MockDataConn('airdeck-guest-123');
    lastPeer.emit('connection', conn);
    conn.open = true;
    conn.emit('open');
    assert.equal(fsm.getState(), ConnectionState.CONNECTED);

    // Simulate iOS background disconnect + transient network error
    lastPeer.disconnected = true;
    lastPeer.emit('disconnected');
    lastPeer.emit('error', { type: 'network', message: 'WebSocket closed in background' });

    // Must NOT enter ERROR or reset room while P2P is active
    assert.equal(fsm.getState(), ConnectionState.CONNECTED);
    assert.equal(cm.getRoomCode(), 'A7K9M2');
    assert.equal(events.some((e) => e.type === 'signaling-status' && e.payload.status === 'reconnecting'), true);

    // Simulate returning to foreground (visibilitychange / pageshow)
    const resumed = cm.handleAppResume('visibilitychange');
    assert.equal(resumed, true);
    assert.ok(lastPeer.reconnectCalls >= 1);

    // Simulate signaling reconnect success
    lastPeer.disconnected = false;
    lastPeer.emit('open', 'airdeck-room-A7K9M2');
    assert.equal(fsm.getState(), ConnectionState.CONNECTED);
    assert.equal(cm.getRoomCode(), 'A7K9M2');
    assert.equal(events.at(-1).type === 'connected' || events.some((e) => e.type === 'signaling-status' && e.payload.status === 'connected'), true);

    cm.destroy();
  } finally {
    globalThis.Peer = prevPeer;
  }
});

await test('ConnectionManager retries signaling with backoff and only errors after all retries fail when idle', async () => {
  const prevPeer = globalThis.Peer;
  let lastPeer = null;
  globalThis.Peer = class extends MockPeer {
    constructor(id) {
      super(id);
      lastPeer = this;
    }
    reconnect() {
      super.reconnect();
      // Immediately fail again to exercise retry budget
      this.emit('error', { type: 'socket-closed', message: 'Still offline' });
    }
  };

  try {
    const logger = new DiagnosticLogger(50);
    const fsm = new ConnectionFSM(logger);
    const cm = new ConnectionManager({
      fsm,
      logger,
      settings: loadSettings(),
      retryDelaysMs: [10, 15, 20]
    });

    cm.startHost('B8M3P4');
    lastPeer.emit('open', 'airdeck-room-B8M3P4');
    assert.equal(fsm.getState(), ConnectionState.HOST_WAITING);

    lastPeer.disconnected = true;
    lastPeer.emit('disconnected');

    // Immediately after first drop, must NOT be in ERROR yet
    assert.notEqual(fsm.getState(), ConnectionState.ERROR);

    // Wait for all 3 fast backoff retries to exhaust
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(lastPeer.reconnectCalls, 3);
    assert.equal(fsm.getState(), ConnectionState.ERROR);

    cm.destroy();
  } finally {
    globalThis.Peer = prevPeer;
  }
});

await test('ScreenManager answers incoming call without args and logs remoteStream video tracks', () => {
  const logger = new DiagnosticLogger(50);
  const snapshots = [];
  const fakeCm = {
    isConnected: () => true,
    getRemotePeerId: () => 'airdeck-guest-iphone',
    sendControl: () => true
  };
  const sm = new ScreenManager({
    connectionManager: fakeCm,
    logger,
    onStateChange: (snap) => snapshots.push(snap)
  });

  const call = new MockEmitter();
  call.peer = 'airdeck-guest-iphone';
  call.answerArgs = null;
  call.answer = (...args) => {
    call.answerArgs = args;
  };
  call.close = () => {};

  sm.handleIncomingCall(call);
  assert.deepEqual(call.answerArgs, []);

  const fakeRemoteStream = {
    getVideoTracks: () => [{ readyState: 'live' }],
    getAudioTracks: () => []
  };
  call.emit('stream', fakeRemoteStream);

  assert.equal(sm.getSnapshot().state, 'receiving');
  assert.equal(sm.getSnapshot().remoteStream, fakeRemoteStream);
  assert.equal(sm.getSnapshot().remoteVideoTrackCount, 1);
  assert.equal(
    logger.getEntries().some((e) => e.message.includes('Ricevuto remoteStream con 1 tracce video')),
    true
  );
});

await test('combineMediaStreams merges screen video and active VoIP mic audio without disabling mic', () => {
  const vTrack = { kind: 'video', enabled: true, readyState: 'live' };
  const mTrack = { kind: 'audio', enabled: true, readyState: 'live' };
  const screenStream = { getVideoTracks: () => [vTrack], getAudioTracks: () => [], getTracks: () => [vTrack] };
  const micStream = { getVideoTracks: () => [], getAudioTracks: () => [mTrack], getTracks: () => [mTrack] };

  const combined = combineMediaStreams(screenStream, micStream);
  assert.equal(combined.getVideoTracks().length, 1);
  assert.equal(combined.getAudioTracks().length, 1);
  assert.equal(combined.getAudioTracks()[0].enabled, true);
});

await test('ScreenManager stopSharing stops both screen and VoIP microphone tracks', () => {
  const logger = new DiagnosticLogger(50);
  const fakeCm = {
    isConnected: () => true,
    getRemotePeerId: () => 'airdeck-room-A7K9M2',
    sendControl: () => true
  };
  const sm = new ScreenManager({ connectionManager: fakeCm, logger });

  let screenStopped = false;
  let micStopped = false;
  const vTrack = { kind: 'video', readyState: 'live', stop: () => { screenStopped = true; } };
  const mTrack = { kind: 'audio', readyState: 'live', stop: () => { micStopped = true; } };

  sm.screenStream = { getTracks: () => [vTrack], getVideoTracks: () => [vTrack], getAudioTracks: () => [] };
  sm.micStream = { getTracks: () => [mTrack], getVideoTracks: () => [], getAudioTracks: () => [mTrack] };
  sm.localStream = combineMediaStreams(sm.screenStream, sm.micStream);
  sm.state = 'sharing';

  sm.stopSharing(true);
  assert.equal(screenStopped, true);
  assert.equal(micStopped, true);
  assert.equal(sm.getSnapshot().voipMicActive, false);
  assert.equal(sm.getSnapshot().state, 'idle');
  sm.destroy();
});

await test('ScreenManager tolerates temporary ICE disconnect within grace period on foreground resume', async () => {
  const logger = new DiagnosticLogger(50);
  const fakeCm = {
    isConnected: () => true,
    getRemotePeerId: () => 'airdeck-guest-iphone',
    sendControl: () => true
  };
  const sm = new ScreenManager({
    connectionManager: fakeCm,
    logger,
    iceGraceMs: 40
  });

  const pc = new MockEmitter();
  pc.iceConnectionState = 'disconnected';
  pc.addEventListener = (ev, fn) => pc.on(ev, fn);

  const call = new MockEmitter();
  call.peer = 'airdeck-guest-iphone';
  call.peerConnection = pc;
  call.answer = () => {};
  call.close = () => {};

  sm.handleIncomingCall(call);
  call.emit('stream', { getVideoTracks: () => [{ readyState: 'live' }], getAudioTracks: () => [] });

  // Simulate foreground resume while ICE is momentarily disconnected
  sm.handleVisibilityResume();
  assert.equal(sm.getSnapshot().errorMessage, null);

  // ICE recovers within 40ms grace window
  await new Promise((r) => setTimeout(r, 15));
  pc.iceConnectionState = 'connected';
  pc.emit('iceconnectionstatechange');

  await new Promise((r) => setTimeout(r, 45));
  assert.equal(sm.getSnapshot().errorMessage, null);
  assert.equal(sm.getSnapshot().state, 'receiving');
  sm.destroy();
});

await test('isNonSafariIOS accurately distinguishes Safari vs non-Safari iOS browsers', () => {
  // Real iPhone Safari -> false
  const iosSafari = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5
  };
  assert.equal(isNonSafariIOS(iosSafari), false);
  assert.equal(detectIOSBrowserStatus(iosSafari), 'iOS - Safari');

  // iPadOS Safari (MacIntel + touch) -> false
  const ipadSafari = {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5
  };
  assert.equal(isNonSafariIOS(ipadSafari), false);
  assert.equal(detectIOSBrowserStatus(ipadSafari), 'iOS - Safari');

  // Chrome, Edge, Firefox, Opera, DuckDuckGo on iOS -> true
  for (const token of ['CriOS/130.0', 'EdgiOS/130.0', 'FxiOS/132.0', 'OPiOS/5.0', 'DuckDuckGo/7']) {
    const nav = {
      userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${token} Mobile/15E148 Safari/604.1`,
      platform: 'iPhone',
      maxTouchPoints: 5
    };
    assert.equal(isNonSafariIOS(nav), true, `Expected true for ${token}`);
    assert.equal(detectIOSBrowserStatus(nav), 'iOS - Non-Safari');
  }

  // Brave on iOS without UA token but exposing navigator.brave -> true
  const braveIOS = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
    brave: { isBrave: async () => true }
  };
  assert.equal(isNonSafariIOS(braveIOS), true);
  assert.equal(detectIOSBrowserStatus(braveIOS), 'iOS - Non-Safari');

  // iOS WKWebView without Safari/ token -> true
  const wkWebView = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    platform: 'iPhone',
    maxTouchPoints: 5
  };
  assert.equal(isNonSafariIOS(wkWebView), true);

  // Desktop / Android -> false
  const winChrome = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
    platform: 'Win32',
    maxTouchPoints: 0
  };
  const androidChrome = {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5
  };
  assert.equal(isNonSafariIOS(winChrome), false);
  assert.equal(isNonSafariIOS(androidChrome), false);
});

await test('formatElapsedTimer formats seconds as MM:SS for PiP Keep-Alive canvas', () => {
  assert.equal(formatElapsedTimer(0), '00:00');
  assert.equal(formatElapsedTimer(7), '00:07');
  assert.equal(formatElapsedTimer(65), '01:05');
  assert.equal(formatElapsedTimer(3599), '59:59');
  assert.equal(formatElapsedTimer(-5), '00:00');
});

await test('ScreenManager togglePipKeepAlive is synchronous and stops PiP on stopSharing', () => {
  const logger = new DiagnosticLogger(50);
  const fakeCm = {
    isConnected: () => true,
    getRemotePeerId: () => 'airdeck-room-A7K9M2',
    sendControl: () => true
  };
  const sm = new ScreenManager({ connectionManager: fakeCm, logger });

  const notSharing = sm.togglePipKeepAlive();
  assert.equal(notSharing instanceof Promise, false);
  assert.equal(notSharing.ok, false);

  let modeSet = null;
  sm.pipKeepAlive.isSupported = () => true;
  sm.pipKeepAlive.videoEl = {
    webkitSetPresentationMode: (mode) => { modeSet = mode; },
    pause: () => {},
    srcObject: {}
  };
  sm.pipKeepAlive.stream = { getTracks: () => [] };
  sm.state = 'sharing';

  const started = sm.togglePipKeepAlive();
  assert.equal(started instanceof Promise, false);
  assert.equal(started.ok, true);
  assert.equal(modeSet, 'picture-in-picture');
  assert.equal(sm.getSnapshot().pipKeepAliveActive, true);

  let stopReason = null;
  sm.pipKeepAlive.stop = (reason) => {
    stopReason = reason;
    sm.pipKeepAlive.active = false;
  };
  sm.stopSharing(true);
  assert.equal(stopReason, 'stop condivisione');
  assert.equal(sm.getSnapshot().pipKeepAliveActive, false);
  sm.destroy();
});

await test('encodeOfflineSdp / decodeOfflineSdp round-trip with gzip compression and type validation', async () => {
  const sampleSdp = {
    type: 'offer',
    sdp: 'v=0\r\no=- 123456 2 IN IP4 127.0.0.1\r\ns=-\r\na=candidate:1 1 udp 2122260223 192.168.43.10 54321 typ host\r\n'.repeat(4)
  };
  const code = await encodeOfflineSdp(sampleSdp);
  assert.equal(code.startsWith('z1.') || code.startsWith('p1.'), true);

  const decoded = await decodeOfflineSdp(code, 'offer');
  assert.equal(decoded.type, 'offer');
  assert.equal(decoded.sdp, sampleSdp.sdp);

  // Reject wrong type (expecting answer when given offer)
  await assert.rejects(() => decodeOfflineSdp(code, 'answer'));
  // Reject corrupted input
  await assert.rejects(() => decodeOfflineSdp('not-valid-sdp!!!', 'offer'));
});

await test('waitForIceGatheringComplete resolves immediately when complete or on timeout', async () => {
  await waitForIceGatheringComplete({ iceGatheringState: 'complete' }, 100);

  const start = Date.now();
  await waitForIceGatheringComplete({
    iceGatheringState: 'gathering',
    addEventListener: () => {},
    removeEventListener: () => {}
  }, 40);
  assert.ok(Date.now() - start >= 30);
});

await test('ConnectionManager integrates OfflinePeer RTCDataChannel seamlessly', () => {
  const logger = new DiagnosticLogger(50);
  const fsm = new ConnectionFSM(logger);
  const sentControl = [];
  const sentBinary = [];
  const fakeDc = { readyState: 'open', bufferedAmount: 0 };
  const fakeOfflinePeer = {
    role: 'host',
    getDataChannel: () => fakeDc,
    getPeerConnection: () => null,
    isConnected: () => true,
    sendControl: (obj) => { sentControl.push(obj); return true; },
    sendBinary: (buf) => { sentBinary.push(buf); return true; },
    close: () => {}
  };

  const cm = new ConnectionManager({ fsm, logger, settings: loadSettings() });
  cm.enterOfflineMode();
  assert.equal(cm.isOfflineMode(), true);
  assert.equal(fsm.getState(), ConnectionState.HOST_WAITING);

  cm.attachOfflinePeer(fakeOfflinePeer);
  fakeOfflinePeer.onOpen(fakeDc);

  assert.equal(cm.isConnected(), true);
  assert.equal(fsm.getState(), ConnectionState.CONNECTED);
  assert.equal(cm.getDataChannel(), fakeDc);

  assert.equal(cm.sendControl({ type: 'clipboard', text: 'ciao' }), true);
  assert.equal(cm.sendBinary(new ArrayBuffer(8)), true);
  assert.equal(sentControl.length, 2); // hello + clipboard
  assert.equal(sentBinary.length, 1);

  cm.destroy();
});

await test('storage preserves auto mode, migrates offline to auto, and clears TURN credentials cleanly', () => {
  const autoSaved = saveSettings({ connectionMode: 'auto', turnUrl: 'turn:example.com:3478', turnUsername: 'u', turnCredential: 'p' });
  assert.equal(autoSaved.connectionMode, 'auto');
  assert.equal(hasValidTurnConfig(autoSaved), true);

  const migratedOffline = saveSettings({ connectionMode: 'offline' });
  assert.equal(migratedOffline.connectionMode, 'auto');

  const cleared = clearTurnCredentials();
  assert.equal(cleared.turnUrl, '');
  assert.equal(cleared.turnUsername, '');
  assert.equal(cleared.turnCredential, '');
  assert.equal(hasValidTurnConfig(cleared), false);

  const remoteMode = saveSettings({ connectionMode: 'relay' });
  assert.equal(remoteMode.connectionMode, 'relay');
});

await test('ConnectionManager logs only TURN provider label without leaking credentials', () => {
  clearTurnCredentials();
  const logger = new DiagnosticLogger(50);
  const fsm = new ConnectionFSM(logger);
  const secretPass = 'super-secret-turn-pass-123';

  saveTurnProfile('metered', {
    url: 'turns:a.relay.metered.ca:443?transport=tcp',
    username: 'm-alice',
    credential: secretPass
  }, true);

  const cm = new ConnectionManager({
    fsm,
    logger,
    settings: {
      ...loadSettings(),
      connectionMode: 'relay'
    }
  });

  const policy = cm._resolveRequestedPolicy();
  assert.equal(policy.ok, true);
  assert.equal(policy.policy, 'all');
  assert.equal(policy.hasTurn, true);

  const logText = logger.exportText();
  assert.equal(logText.includes('TURN attivo: Metered.ca'), true);
  assert.equal(logText.includes(secretPass), false);
  assert.equal(logText.includes('m-alice'), false);
  assert.equal(logText.includes('a.relay.metered.ca'), false);
  cm.destroy();
  clearTurnCredentials();
});

await test('storage manages independent Cloudflare Worker and Metered.ca TURN profiles', () => {
  clearTurnCredentials();
  saveWorkerUrl('https://airdeck-turn.debartoloa.workers.dev', true);
  saveTurnProfile('metered', {
    url: 'turns:a.relay.metered.ca:443?transport=tcp',
    username: 'm-user',
    credential: 'm-pass'
  }, false);

  let state = loadTurnState();
  assert.equal(state.configured.worker, true);
  assert.equal(state.configured.metered, true);
  assert.equal(state.active, 'worker');
  assert.equal(getActiveTurnConfig().label, 'Cloudflare Worker');

  // Switch active provider with one click
  state = setActiveTurnProvider('metered');
  assert.equal(state.active, 'metered');
  assert.equal(getActiveTurnConfig().label, 'Metered.ca');

  // Deleting active falls back cleanly to the other saved profile
  state = deleteTurnProfile('metered');
  assert.equal(state.configured.metered, false);
  assert.equal(state.configured.worker, true);
  assert.equal(state.active, 'worker');

  clearTurnCredentials();
});

await test('extractCacheVersion and isNewerVersion detect available updates accurately', () => {
  assert.equal(extractCacheVersion("const CACHE_NAME = 'airdeck-v0.7.2';"), '0.7.2');
  assert.equal(extractCacheVersion('no cache name here'), null);
  assert.equal(isNewerVersion('0.7.1', '0.7.0'), true);
  assert.equal(isNewerVersion('0.8.0', '0.7.9'), true);
  assert.equal(isNewerVersion('1.0.0', '0.9.9'), true);
  assert.equal(isNewerVersion('0.7.0', '0.7.0'), false);
  assert.equal(isNewerVersion('0.6.9', '0.7.0'), false);
  assert.equal(isNewerVersion('invalid', '0.7.0'), false);
});

await test('normalizeIceServersResponse and mergeIceServers handle single object and array without duplicate STUN', () => {
  // Single object format returned by Cloudflare Worker
  const single = normalizeIceServersResponse({
    iceServers: {
      urls: ['stun:stun.cloudflare.com:3478', 'turns:turn.cloudflare.com:5349?transport=tcp'],
      username: 'u',
      credential: 'p'
    }
  });
  assert.equal(single.length, 1);

  // Array format
  const arr = normalizeIceServersResponse({
    iceServers: [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'turns:turn.cloudflare.com:5349?transport=tcp', username: 'u', credential: 'p' }
    ]
  });
  assert.equal(arr.length, 2);

  // Merge deduplicates stun.cloudflare.com:3478
  const merged = mergeIceServers(DEFAULT_STUN_SERVERS, single);
  assert.equal(merged[0].urls.includes('stun:stun.cloudflare.com:3478'), false);
  assert.equal(merged[0].urls.includes('stun:stun.l.google.com:19302'), true);
  assert.equal(merged.length, 2);

  // saveWorkerUrl persists independently with badge label
  clearTurnCredentials();
  saveWorkerUrl('https://airdeck-turn.debartoloa.workers.dev', true);
  const active = getActiveTurnConfig();
  assert.equal(active.providerId, 'worker');
  assert.equal(active.badgeLabel, 'TURN: Cloudflare Worker');
  clearTurnCredentials();
});

await test('ScreenManager toggleFullscreen uses native requestFullscreen and falls back to pseudo-fullscreen', async () => {
  const logger = new DiagnosticLogger(20);
  const fakeCm = {
    isConnected: () => true,
    getRemotePeerId: () => 'airdeck-room-A7K9M2',
    sendControl: () => true
  };
  const sm = new ScreenManager({ connectionManager: fakeCm, logger });

  const classes = new Set();
  const classList = {
    add: (c) => classes.add(c),
    remove: (c) => classes.delete(c),
    contains: (c) => classes.has(c)
  };

  // Fallback path (no native Fullscreen API)
  const fallbackContainer = { classList };
  assert.equal(sm.isFullscreenActive(fallbackContainer, {}), false);
  const entered = await sm.toggleFullscreen(fallbackContainer, {});
  assert.equal(entered, true);
  assert.equal(classes.has('is-pseudo-fullscreen'), true);
  assert.equal(sm.isFullscreenActive(fallbackContainer, {}), true);

  const exited = await sm.toggleFullscreen(fallbackContainer, {});
  assert.equal(exited, false);
  assert.equal(classes.has('is-pseudo-fullscreen'), false);

  // Native requestFullscreen path
  let requested = false;
  const nativeContainer = {
    classList,
    requestFullscreen: async () => { requested = true; }
  };
  const nativeEntered = await sm.toggleFullscreen(nativeContainer, {});
  assert.equal(requested, true);
  assert.equal(nativeEntered, true);
  sm.destroy();
});

await test('ConnectionManager.joinRoom sets roomCode ONLY after DataChannel opens (not on failed join)', () => {
  const prevPeer = globalThis.Peer;
  let lastPeer = null;
  let lastConn = null;
  globalThis.Peer = class extends MockPeer {
    constructor(id) {
      super(id);
      lastPeer = this;
    }
    connect(targetId) {
      lastConn = super.connect(targetId);
      return lastConn;
    }
  };

  try {
    const logger = new DiagnosticLogger(50);
    const fsm = new ConnectionFSM(logger);
    const roomEvents = [];
    const cm = new ConnectionManager({
      fsm,
      logger,
      settings: { ...loadSettings(), connectionMode: 'direct' },
      onEvent: (type, payload) => {
        if (type === 'room') roomEvents.push(payload);
      }
    });

    // Host starts with its own room
    cm.startHost('HOST22');
    lastPeer.emit('open', 'airdeck-room-HOST22');
    assert.equal(cm.getRoomCode(), 'HOST22');

    // Attempt to join another room that fails (peer-unavailable)
    cm.joinRoom('PEER99');
    assert.equal(cm.getRoomCode(), 'HOST22'); // Must NOT overwrite own roomCode yet
    assert.equal(roomEvents.some((e) => e.roomCode === 'PEER99'), false);

    lastPeer.emit('error', { type: 'peer-unavailable', message: 'Peer not found' });
    assert.equal(fsm.getState(), ConnectionState.ERROR);
    assert.equal(cm.getRoomCode(), 'HOST22'); // Still own roomCode after failure

    // Now join succeeds: roomCode updates ONLY when DataChannel opens
    cm.joinRoom('PEER99');
    assert.equal(cm.getRoomCode(), 'HOST22');
    lastPeer.emit('open', 'airdeck-guest-abc');
    assert.equal(cm.getRoomCode(), 'HOST22');
    lastConn.open = true;
    lastConn.emit('open');

    assert.equal(fsm.getState(), ConnectionState.CONNECTED);
    assert.equal(cm.getRoomCode(), 'PEER99');
    assert.equal(roomEvents.at(-1).roomCode, 'PEER99');

    cm.destroy();
  } finally {
    globalThis.Peer = prevPeer;
  }
});

await test('ConnectionManager AUTO mode tries local/P2P first then falls back automatically to TURN', async () => {
  const prevPeer = globalThis.Peer;
  const createdOpts = [];
  const peers = [];
  globalThis.Peer = class extends MockPeer {
    constructor(id, opts) {
      super(id);
      createdOpts.push(opts);
      peers.push(this);
    }
  };

  clearTurnCredentials();
  saveTurnProfile('metered', {
    url: 'turns:a.relay.metered.ca:443?transport=tcp',
    username: 'u-auto',
    credential: 'p-auto'
  }, true);

  try {
    const logger = new DiagnosticLogger(50);
    const fsm = new ConnectionFSM(logger);
    const states = [];
    fsm.subscribe((snap) => states.push(snap.state));

    const cm = new ConnectionManager({
      fsm,
      logger,
      settings: { ...loadSettings(), connectionMode: 'auto' },
      autoDirectTimeoutMs: 30
    });

    cm.joinRoom('AUTO77');

    // Phase 1: direct/local attempt (no TURN attached, policy = all)
    assert.equal(fsm.getState(), ConnectionState.CONNECTING_DIRECT);
    assert.equal(createdOpts.length, 1);
    assert.equal(createdOpts[0].config.iceTransportPolicy, 'all');
    assert.equal(
      createdOpts[0].config.iceServers.some((s) => String(s.urls).startsWith('turn')),
      false
    );

    // Wait for fast local timeout to trigger automatic TURN fallback
    await new Promise((r) => setTimeout(r, 60));

    // Phase 2: fallback to relay with TURN server
    assert.equal(states.includes(ConnectionState.FALLBACK_RELAY), true);
    assert.equal(fsm.getState(), ConnectionState.CONNECTING_RELAY);
    assert.equal(createdOpts.length, 2);
    assert.equal(createdOpts[1].config.iceTransportPolicy, 'relay');
    assert.equal(
      createdOpts[1].config.iceServers.some((s) => s.urls === 'turns:a.relay.metered.ca:443?transport=tcp'),
      true
    );

    cm.destroy();
  } finally {
    globalThis.Peer = prevPeer;
    clearTurnCredentials();
  }
});

await test('ConnectionManager heartbeat detects silent disconnect and preserves Host roomCode', async () => {
  const prevPeer = globalThis.Peer;
  let lastPeer = null;
  globalThis.Peer = class extends MockPeer {
    constructor(id) {
      super(id);
      lastPeer = this;
    }
  };

  try {
    const logger = new DiagnosticLogger(50);
    const fsm = new ConnectionFSM(logger);
    const disconnects = [];
    const cm = new ConnectionManager({
      fsm,
      logger,
      settings: { ...loadSettings(), connectionMode: 'direct' },
      heartbeatIntervalMs: 15,
      heartbeatTimeoutMs: 45,
      onEvent: (type, payload) => {
        if (type === 'disconnected') disconnects.push(payload);
      }
    });

    cm.startHost('MADR42');
    lastPeer.emit('open', 'airdeck-room-MADR42');
    const conn = new MockDataConn('airdeck-guest-999');
    lastPeer.emit('connection', conn);
    conn.open = true;
    conn.emit('open');
    assert.equal(fsm.getState(), ConnectionState.CONNECTED);

    // Ping replies with pong and keeps connection alive
    conn.emit('data', JSON.stringify({ type: 'ping', ts: 123 }));
    assert.equal(conn.sent.some((s) => typeof s === 'string' && s.includes('"type":"pong"')), true);

    // Stop sending pong / data -> heartbeat watchdog must detect silent disconnect
    await new Promise((r) => setTimeout(r, 85));

    assert.equal(disconnects.length, 1);
    assert.equal(disconnects[0].role, 'host');
    assert.equal(disconnects[0].roomCode, 'MADR42');
    assert.equal(disconnects[0].hostPreserved, true);
    // Host room code MUST NOT change and FSM returns to HOST_WAITING
    assert.equal(cm.getRoomCode(), 'MADR42');
    assert.equal(fsm.getState(), ConnectionState.HOST_WAITING);

    cm.destroy();
  } finally {
    globalThis.Peer = prevPeer;
  }
});

console.log(`All ${passed} unit tests passed.`);

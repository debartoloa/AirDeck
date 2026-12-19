/**
 * AirDeck pure unit tests (Node.js ES Modules, zero external dependencies).
 */
import assert from 'node:assert/strict';
import {
  APP_VERSION,
  ROOM_CODE_LENGTH,
  formatBytes,
  formatSpeed,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode
} from '../js/config.js';
import { ConnectionFSM, ConnectionState, DiagnosticLogger } from '../js/fsm.js';
import { hasValidTurnConfig } from '../js/storage.js';
import { decodeChunkPacket, encodeChunkPacket } from '../js/transfer.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('Running AirDeck unit tests...');

test('APP_VERSION is valid pre-release v0.1.0', () => {
  assert.equal(APP_VERSION, '0.1.0');
});

test('generateRoomCode returns valid 6-char readable code', () => {
  for (let i = 0; i < 30; i += 1) {
    const code = generateRoomCode();
    assert.equal(code.length, ROOM_CODE_LENGTH);
    assert.equal(isValidRoomCode(code), true, `Expected valid code, got ${code}`);
  }
});

test('normalizeRoomCode strips invalid chars and uppercases', () => {
  assert.equal(normalizeRoomCode('a7-k9 m2!'), 'A7K9M2');
  assert.equal(normalizeRoomCode('abcdefghi'), 'ABCDEF');
  assert.equal(normalizeRoomCode(''), '');
});

test('isValidRoomCode rejects ambiguous/short codes', () => {
  assert.equal(isValidRoomCode('A7K9M2'), true);
  assert.equal(isValidRoomCode('A7K9M'), false);
  assert.equal(isValidRoomCode('0O1IAB'), false);
  assert.equal(isValidRoomCode('a7k9m2'), false);
});

test('encodeChunkPacket / decodeChunkPacket binary round-trip', () => {
  const payload = new Uint8Array([0, 1, 2, 127, 128, 254, 255, 42]);
  const encoded = encodeChunkPacket(123456, 78, payload);
  assert.equal(encoded.byteLength, 8 + payload.byteLength);

  const decoded = decodeChunkPacket(encoded);
  assert.equal(decoded.transferIdNum, 123456);
  assert.equal(decoded.chunkIndex, 78);
  assert.deepEqual(Array.from(decoded.payload), Array.from(payload));
});

test('decodeChunkPacket rejects truncated buffers', () => {
  assert.throws(() => decodeChunkPacket(new Uint8Array([1, 2, 3])));
});

test('ConnectionFSM allows valid lifecycle and rejects invalid jump', () => {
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

test('hasValidTurnConfig validates turn: and turns: URLs', () => {
  assert.equal(hasValidTurnConfig({ turnUrl: '' }), false);
  assert.equal(hasValidTurnConfig({ turnUrl: 'stun:stun.l.google.com:19302' }), false);
  assert.equal(hasValidTurnConfig({ turnUrl: 'turn:relay.example.com:3478' }), true);
  assert.equal(hasValidTurnConfig({ turnUrl: 'turns:relay.example.com:5349?transport=tcp' }), true);
});

test('formatBytes and formatSpeed produce readable units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatSpeed(0), '0 KB/s');
  assert.equal(formatSpeed(512 * 1024), '512 KB/s');
  assert.equal(formatSpeed(2.5 * 1024 * 1024), '2.50 MB/s');
});

console.log(`All ${passed} unit tests passed.`);

/**
 * AirDeck TransferManager — Reliable bidirectional file transfer with chunking,
 * RTCDataChannel backpressure (bufferedAmount / bufferedAmountLowThreshold),
 * multi-file queue, and shared clipboard snippets.
 */
import { BUFFER_HIGH_WATERMARK, BUFFER_LOW_THRESHOLD, CHUNK_SIZE_BYTES } from './config.js';

const HEADER_BYTES = 8; // 4 bytes transferIdNum (Uint32 BE) + 4 bytes chunkIndex (Uint32 BE)

/**
 * Encodes a binary chunk frame with an 8-byte Big-Endian header.
 * Pure function exported for unit testing.
 */
export function encodeChunkPacket(transferIdNum, chunkIndex, payloadUint8) {
  const payload = payloadUint8 instanceof Uint8Array
    ? payloadUint8
    : new Uint8Array(payloadUint8);
  const frame = new Uint8Array(HEADER_BYTES + payload.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, transferIdNum >>> 0, false);
  view.setUint32(4, chunkIndex >>> 0, false);
  frame.set(payload, HEADER_BYTES);
  return frame.buffer;
}

/**
 * Decodes a binary chunk frame produced by encodeChunkPacket().
 * Pure function exported for unit testing.
 */
export function decodeChunkPacket(buffer) {
  const bytes = buffer instanceof Uint8Array
    ? buffer
    : new Uint8Array(buffer);
  if (bytes.byteLength < HEADER_BYTES) {
    throw new Error(`Invalid chunk packet length: ${bytes.byteLength}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const transferIdNum = view.getUint32(0, false);
  const chunkIndex = view.getUint32(4, false);
  const payload = bytes.subarray(HEADER_BYTES);
  return { transferIdNum, chunkIndex, payload };
}

export class TransferManager {
  constructor({ connectionManager, logger, settings, wakeLockManager = null, onUpdate, onClipboard }) {
    this.connectionManager = connectionManager;
    this.logger = logger;
    this.settings = settings;
    this.wakeLockManager = wakeLockManager;
    this.onUpdate = typeof onUpdate === 'function' ? onUpdate : () => {};
    this.onClipboard = typeof onClipboard === 'function' ? onClipboard : () => {};

    this.nextNumId = 1;
    this.transfers = [];          // Ordered list of transfer items (UI view)
    this.outgoingQueue = [];      // Pending send items
    this.incomingMap = new Map(); // numId -> incoming state
    this.clipboardHistory = [];
    this.isSending = false;
    this.cancelledIds = new Set();
  }

  updateSettings(newSettings) {
    this.settings = newSettings;
  }

  getTransfers() {
    return this.transfers;
  }

  getClipboardHistory() {
    return this.clipboardHistory;
  }

  _emitUpdate() {
    this.onUpdate([...this.transfers]);
  }

  _getChunkSize() {
    const kb = Number(this.settings?.chunkSizeKb) || 32;
    if ([16, 32, 64].includes(kb)) return kb * 1024;
    return CHUNK_SIZE_BYTES;
  }

  enqueueFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!this.connectionManager.isConnected()) {
      this.logger.warn('File', 'Impossibile inviare file: nessun dispositivo connesso');
      return;
    }

    if (this.wakeLockManager) {
      this.wakeLockManager.request();
    }

    const files = Array.from(fileList);
    for (const file of files) {
      const numId = this.nextNumId++;
      const id = `tx-${Date.now()}-${numId}`;
      const chunkSize = this._getChunkSize();
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

      const item = {
        id,
        numId,
        direction: 'send',
        name: file.name || 'file',
        size: file.size || 0,
        mimeType: file.type || 'application/octet-stream',
        totalChunks,
        chunkSize,
        transferredBytes: 0,
        progress: 0,
        speedBps: 0,
        status: 'queued',
        error: null,
        downloadUrl: null,
        _file: file
      };

      this.transfers.unshift(item);
      this.outgoingQueue.push(item);
      this.logger.info('File', `Accodato invio: ${item.name} (${totalChunks} chunk)`);
    }

    this._emitUpdate();
    this._processQueue();
  }

  async _waitForBackpressure(dc, itemId) {
    if (!dc) return;
    try {
      dc.bufferedAmountLowThreshold = BUFFER_LOW_THRESHOLD;
    } catch {
      // Some browsers restrict setting threshold dynamically
    }

    while (dc.bufferedAmount >= BUFFER_HIGH_WATERMARK) {
      if (this.cancelledIds.has(itemId) || !this.connectionManager.isConnected()) {
        return;
      }
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          dc.removeEventListener('bufferedamountlow', finish);
          resolve();
        };
        const timer = setTimeout(finish, 120);
        dc.addEventListener('bufferedamountlow', finish, { once: true });
      });
    }
  }

  async _processQueue() {
    if (this.isSending) return;
    this.isSending = true;

    try {
      while (this.outgoingQueue.length > 0) {
        const item = this.outgoingQueue.shift();
        if (this.cancelledIds.has(item.id)) {
          item.status = 'cancelled';
          item._file = null;
          this._emitUpdate();
          continue;
        }
        await this._sendSingleFile(item);
      }
    } finally {
      this.isSending = false;
    }
  }

  async _sendSingleFile(item) {
    if (!this.connectionManager.isConnected()) {
      item.status = 'error';
      item.error = 'Connessione persa prima dell’avvio';
      item._file = null;
      this._emitUpdate();
      return;
    }

    const dc = this.connectionManager.getDataChannel();
    item.status = 'sending';
    this._emitUpdate();

    const metaSent = this.connectionManager.sendControl({
      type: 'file-meta',
      id: item.id,
      numId: item.numId,
      name: item.name,
      size: item.size,
      mimeType: item.mimeType,
      totalChunks: item.totalChunks,
      chunkSize: item.chunkSize
    });

    if (!metaSent) {
      item.status = 'error';
      item.error = 'Impossibile inviare i metadati del file';
      item._file = null;
      this._emitUpdate();
      return;
    }

    const startTime = performance.now();
    let lastEmitTime = startTime;

    try {
      if (item.size === 0) {
        // Empty file still completes immediately after metadata
        item.progress = 100;
        item.transferredBytes = 0;
      } else {
        for (let idx = 0; idx < item.totalChunks; idx += 1) {
          if (this.cancelledIds.has(item.id)) {
            this.connectionManager.sendControl({ type: 'file-cancel', numId: item.numId, id: item.id });
            item.status = 'cancelled';
            item._file = null;
            this.logger.warn('File', `Invio annullato: ${item.name}`);
            this._emitUpdate();
            return;
          }

          if (!this.connectionManager.isConnected()) {
            throw new Error('Canale dati chiuso durante il trasferimento');
          }

          await this._waitForBackpressure(dc, item.id);
          if (this.cancelledIds.has(item.id)) {
            this.connectionManager.sendControl({ type: 'file-cancel', numId: item.numId, id: item.id });
            item.status = 'cancelled';
            item._file = null;
            this._emitUpdate();
            return;
          }

          const start = idx * item.chunkSize;
          const end = Math.min(item.size, start + item.chunkSize);
          const sliceBuffer = await item._file.slice(start, end).arrayBuffer();
          const packet = encodeChunkPacket(item.numId, idx, new Uint8Array(sliceBuffer));
          this.connectionManager.sendBinary(packet);

          item.transferredBytes = end;
          item.progress = Math.min(100, Math.round((item.transferredBytes / item.size) * 100));

          const now = performance.now();
          const elapsedSec = Math.max(0.05, (now - startTime) / 1000);
          item.speedBps = item.transferredBytes / elapsedSec;

          if (now - lastEmitTime >= 90 || idx === item.totalChunks - 1) {
            lastEmitTime = now;
            this._emitUpdate();
          }
        }
      }

      this.connectionManager.sendControl({ type: 'file-done', numId: item.numId, id: item.id });
      item.status = 'completed';
      item.progress = 100;
      item._file = null;
      this.logger.info('File', `Invio completato: ${item.name}`);
      this._emitUpdate();
    } catch (err) {
      item.status = 'error';
      item.error = err?.message || 'Errore durante la trasmissione dei chunk';
      item._file = null;
      this.logger.error('File', `Invio fallito: ${item.name}`, item.error);
      this._emitUpdate();
    }
  }

  handleControlMessage(msg) {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'file-meta') {
      const item = {
        id: `rx-${Date.now()}-${msg.numId}`,
        numId: Number(msg.numId),
        direction: 'receive',
        name: String(msg.name || 'file-ricevuto'),
        size: Math.max(0, Number(msg.size) || 0),
        mimeType: String(msg.mimeType || 'application/octet-stream'),
        totalChunks: Math.max(1, Number(msg.totalChunks) || 1),
        chunkSize: Number(msg.chunkSize) || CHUNK_SIZE_BYTES,
        transferredBytes: 0,
        progress: 0,
        speedBps: 0,
        status: 'receiving',
        error: null,
        downloadUrl: null
      };

      const state = {
        item,
        chunks: [],
        startTime: performance.now(),
        lastEmitTime: performance.now()
      };

      this.incomingMap.set(item.numId, state);
      this.transfers.unshift(item);
      if (this.wakeLockManager) {
        this.wakeLockManager.request();
      }
      this.logger.info('File', `Ricezione avviata: ${item.name}`);
      this._emitUpdate();
      return true;
    }

    if (msg.type === 'file-done') {
      const state = this.incomingMap.get(Number(msg.numId));
      if (!state) return true;
      this._finalizeIncoming(state);
      return true;
    }

    if (msg.type === 'file-cancel') {
      const state = this.incomingMap.get(Number(msg.numId));
      if (state) {
        state.item.status = 'cancelled';
        state.chunks = [];
        this.incomingMap.delete(Number(msg.numId));
        this.logger.warn('File', `Trasferimento annullato dal mittente: ${state.item.name}`);
        this._emitUpdate();
      }
      return true;
    }

    if (msg.type === 'clipboard') {
      const entry = {
        id: msg.id || `clip-${Date.now()}`,
        direction: 'receive',
        text: String(msg.text || ''),
        ts: msg.ts || Date.now()
      };
      this.clipboardHistory.unshift(entry);
      if (this.clipboardHistory.length > 20) this.clipboardHistory.pop();
      this.logger.info('Clipboard', `Testo ricevuto (${entry.text.length} caratteri)`);
      this.onClipboard([...this.clipboardHistory], entry);
      return true;
    }

    return false;
  }

  async handleBinaryData(rawData) {
    let buffer;
    try {
      if (rawData instanceof ArrayBuffer) {
        buffer = rawData;
      } else if (ArrayBuffer.isView(rawData)) {
        buffer = rawData.buffer.slice(rawData.byteOffset, rawData.byteOffset + rawData.byteLength);
      } else if (typeof Blob !== 'undefined' && rawData instanceof Blob) {
        buffer = await rawData.arrayBuffer();
      } else {
        return;
      }

      const { transferIdNum, payload } = decodeChunkPacket(buffer);
      const state = this.incomingMap.get(transferIdNum);
      if (!state) return;

      // Copy slice into its own compact ArrayBuffer to prevent retaining oversized buffers
      const chunkCopy = new Uint8Array(payload.byteLength);
      chunkCopy.set(payload);
      state.chunks.push(chunkCopy);

      state.item.transferredBytes += chunkCopy.byteLength;
      if (state.item.size > 0) {
        state.item.progress = Math.min(100, Math.round((state.item.transferredBytes / state.item.size) * 100));
      }

      const now = performance.now();
      const elapsedSec = Math.max(0.05, (now - state.startTime) / 1000);
      state.item.speedBps = state.item.transferredBytes / elapsedSec;

      if (now - state.lastEmitTime >= 90) {
        state.lastEmitTime = now;
        this._emitUpdate();
      }
    } catch (err) {
      this.logger.error('File', 'Errore decodifica chunk ricevuto', err?.message || String(err));
    }
  }

  _finalizeIncoming(state) {
    const { item, chunks } = state;
    try {
      const blob = new Blob(chunks, { type: item.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      item.downloadUrl = url;
      item.status = 'completed';
      item.progress = 100;
      item.transferredBytes = blob.size;
      state.chunks = [];
      this.incomingMap.delete(item.numId);
      this.logger.info('File', `Ricezione completata: ${item.name}`);
      this._emitUpdate();

      if (this.settings?.autoDownload) {
        this.triggerDownload(item.id);
      }
    } catch (err) {
      item.status = 'error';
      item.error = err?.message || 'Errore nella ricostruzione del file';
      state.chunks = [];
      this.incomingMap.delete(item.numId);
      this._emitUpdate();
    }
  }

  triggerDownload(itemId) {
    const item = this.transfers.find((t) => t.id === itemId);
    if (!item || !item.downloadUrl) return;
    const link = document.createElement('a');
    link.href = item.downloadUrl;
    link.download = item.name;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  cancelTransfer(itemId) {
    const item = this.transfers.find((t) => t.id === itemId);
    if (!item) return;
    this.cancelledIds.add(itemId);
    if (item.direction === 'receive') {
      const state = this.incomingMap.get(item.numId);
      if (state) {
        state.chunks = [];
        this.incomingMap.delete(item.numId);
      }
    }
    item.status = 'cancelled';
    this.connectionManager.sendControl({ type: 'file-cancel', numId: item.numId, id: item.id });
    this._emitUpdate();
  }

  clearCompleted() {
    const keep = [];
    for (const item of this.transfers) {
      if (item.status === 'completed' || item.status === 'cancelled' || item.status === 'error') {
        if (item.downloadUrl) {
          URL.revokeObjectURL(item.downloadUrl);
        }
      } else {
        keep.push(item);
      }
    }
    this.transfers = keep;
    this._emitUpdate();
  }

  sendClipboardText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { ok: false, error: 'Inserisci un testo o link prima di inviare.' };
    if (!this.connectionManager.isConnected()) {
      return { ok: false, error: 'Nessun dispositivo connesso.' };
    }
    const entry = {
      id: `clip-${Date.now()}`,
      direction: 'send',
      text,
      ts: Date.now()
    };
    const sent = this.connectionManager.sendControl({
      type: 'clipboard',
      ...entry
    });
    if (!sent) {
      return { ok: false, error: 'Invio testo fallito.' };
    }
    this.clipboardHistory.unshift(entry);
    if (this.clipboardHistory.length > 20) this.clipboardHistory.pop();
    this.logger.info('Clipboard', `Testo inviato (${text.length} caratteri)`);
    this.onClipboard([...this.clipboardHistory], entry);
    return { ok: true, entry };
  }
}

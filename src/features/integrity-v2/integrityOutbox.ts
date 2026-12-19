import type { WritingTimelinePoint } from '../../../shared/integrity/assessmentIntegrity.types';
import {
  uploadIntegrityBatch,
  type IntegrityBatchClientOptions,
  type IntegrityBatchUploadEvent,
} from '../../services/homeworkIntegrityBatchClient';

import type { IntegrityFlushResult } from './types';

export interface StoredIntegrityBatch {
  readonly batchId: string;
  readonly attemptId: string;
  readonly clientId: string;
  readonly seq: number;
  readonly events: readonly IntegrityBatchUploadEvent[];
  readonly writingPoints: readonly WritingTimelinePoint[];
  readonly chainHash: string;
  readonly createdAt: number;
}

export interface IntegrityOutboxOptions {
  readonly attemptId: string;
  readonly clientId: string;
  readonly attemptToken?: string;
  readonly flushIntervalMs?: number;
  readonly clientOptions?: IntegrityBatchClientOptions;
  readonly now?: () => number;
}

export interface IntegrityOutboxController {
  enqueueEvent: (event: IntegrityBatchUploadEvent) => void;
  enqueueWritingPoint: (point: WritingTimelinePoint) => void;
  flushNow: (options?: { keepalive?: boolean }) => Promise<IntegrityFlushResult>;
  flushUrgentBeacon: () => void;
  dispose: () => void;
}

const DB_NAME = 'luyentap-integrity-outbox-v1';
const STORE_NAME = 'batches';
const MAX_EVENTS_PER_BATCH = 50;
const MAX_POINTS_PER_BATCH = 50;
const MAX_BATCH_PAYLOAD_BYTES = 14 * 1024;
const DEFAULT_FLUSH_INTERVAL_MS = 180_000;

function readConfiguredFlushIntervalMs(): number {
  try {
    const raw = import.meta.env.VITE_INTEGRITY_FLUSH_INTERVAL_MS;
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 10_000 && parsed <= 300_000) {
      return Math.floor(parsed);
    }
  } catch {
    // Fallback to default when env is unavailable.
  }
  return DEFAULT_FLUSH_INTERVAL_MS;
}

function deterministicHashHex(input: string): string {
  // Fast synchronous 128-bit dual FNV-1a chain digest so pagehide beacons never block on async Web Crypto.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
    h3 = Math.imul(h3 ^ (c << 3), 0xc2b2ae35);
    h4 = Math.imul(h4 ^ (c + (i << 1)), 0x27d4eb2f);
  }
  return [h1, h2, h3, h4]
    .map((v) => (v >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'batchId' });
          store.createIndex('attemptId', 'attemptId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbReadAttemptBatches(db: IDBDatabase | null, attemptId: string): Promise<StoredIntegrityBatch[]> {
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('attemptId');
      const req = index.getAll(attemptId);
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as StoredIntegrityBatch[]) : [];
        rows.sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbPutBatch(db: IDBDatabase | null, batch: StoredIntegrityBatch): Promise<void> {
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(batch);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeleteBatches(db: IDBDatabase | null, batchIds: readonly string[]): Promise<void> {
  if (!db || batchIds.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of batchIds) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function createIntegrityOutbox(options: IntegrityOutboxOptions): IntegrityOutboxController {
  const now = options.now ?? (() => Date.now());
  const flushIntervalMs = options.flushIntervalMs ?? readConfiguredFlushIntervalMs();
  const encoder = new TextEncoder();

  let disposed = false;
  let sealed = false;
  let seq = 0;
  let lastAcceptedSeq = -1;
  let lastChainHash = 'genesis';
  let hadDeliveryFailure = false;
  let attemptToken = options.attemptToken;

  let pendingEvents: IntegrityBatchUploadEvent[] = [];
  let pendingPoints: WritingTimelinePoint[] = [];
  const memoryQueue: StoredIntegrityBatch[] = [];
  let inFlightFlush: Promise<void> | null = null;
  let flushRequestedWhileRunning = false;

  const dbPromise = openOutboxDb();

  // Hydrate any un-flushed batches persisted before a reload for the same attempt.
  const hydratePromise = (async () => {
    const db = await dbPromise;
    const stored = await idbReadAttemptBatches(db, options.attemptId);
    for (const batch of stored) {
      if (!memoryQueue.some((existing) => existing.batchId === batch.batchId)) {
        memoryQueue.push(batch);
      }
      if (batch.clientId === options.clientId && batch.seq >= seq) {
        seq = batch.seq + 1;
        lastChainHash = batch.chainHash;
      }
    }
  })();

  const packagePendingIntoBatches = (): StoredIntegrityBatch[] => {
    const created: StoredIntegrityBatch[] = [];
    while (pendingEvents.length > 0 || pendingPoints.length > 0) {
      const batchEvents: IntegrityBatchUploadEvent[] = [];
      const batchPoints: WritingTimelinePoint[] = [];

      while (pendingEvents.length > 0 && batchEvents.length < MAX_EVENTS_PER_BATCH) {
        const next = pendingEvents[0];
        const candidateBytes = encoder.encode(
          JSON.stringify({ events: [...batchEvents, next], writingPoints: batchPoints }),
        ).byteLength;
        if (batchEvents.length > 0 && candidateBytes > MAX_BATCH_PAYLOAD_BYTES) break;
        batchEvents.push(pendingEvents.shift()!);
      }

      while (pendingPoints.length > 0 && batchPoints.length < MAX_POINTS_PER_BATCH) {
        const next = pendingPoints[0];
        const candidateBytes = encoder.encode(
          JSON.stringify({ events: batchEvents, writingPoints: [...batchPoints, next] }),
        ).byteLength;
        if ((batchEvents.length > 0 || batchPoints.length > 0) && candidateBytes > MAX_BATCH_PAYLOAD_BYTES) break;
        batchPoints.push(pendingPoints.shift()!);
      }

      if (batchEvents.length === 0 && batchPoints.length === 0) break;

      const currentSeq = seq;
      seq += 1;
      const batchId = `b_${options.clientId}_${currentSeq}_${Math.floor(now()).toString(36)}`;
      const chainHash = deterministicHashHex(
        `${lastChainHash}|${options.attemptId}|${batchId}|${currentSeq}|${JSON.stringify(batchEvents)}|${JSON.stringify(batchPoints)}`,
      );
      lastChainHash = chainHash;

      const batch: StoredIntegrityBatch = {
        batchId,
        attemptId: options.attemptId,
        clientId: options.clientId,
        seq: currentSeq,
        events: batchEvents,
        writingPoints: batchPoints,
        chainHash,
        createdAt: Math.floor(now()),
      };
      memoryQueue.push(batch);
      created.push(batch);
    }
    return created;
  };

  const drainQueue = async (keepalive: boolean): Promise<void> => {
    await hydratePromise;
    if (sealed) {
      pendingEvents = [];
      pendingPoints = [];
      memoryQueue.length = 0;
      return;
    }

    const newlyPackaged = packagePendingIntoBatches();
    const db = await dbPromise;
    for (const batch of newlyPackaged) {
      await idbPutBatch(db, batch);
    }

    while (memoryQueue.length > 0 && !sealed) {
      const batch = memoryQueue[0];
      const result = await uploadIntegrityBatch(
        {
          attemptId: batch.attemptId,
          batchId: batch.batchId,
          clientId: batch.clientId,
          seq: batch.seq,
          events: batch.events,
          writingPoints: batch.writingPoints,
          chainHash: batch.chainHash,
          attemptToken,
          keepalive,
        },
        options.clientOptions,
      ).catch(() => ({ ok: false, status: 0, sealed: false, attemptToken: undefined }));

      if (result.attemptToken) {
        attemptToken = result.attemptToken;
      }

      if (result.ok) {
        lastAcceptedSeq = Math.max(lastAcceptedSeq, batch.seq);
        memoryQueue.shift();
        await idbDeleteBatches(db, [batch.batchId]);
        continue;
      }

      if (result.sealed) {
        sealed = true;
        const allIds = memoryQueue.map((item) => item.batchId);
        memoryQueue.length = 0;
        pendingEvents = [];
        pendingPoints = [];
        await idbDeleteBatches(db, allIds);
        break;
      }

      // Transient network/server failure — mark incomplete and keep in outbox for retry.
      hadDeliveryFailure = true;
      break;
    }
  };

  const getFlushSnapshot = (): IntegrityFlushResult => ({
    finalSeq: Math.max(0, lastAcceptedSeq),
    batchChainHash: lastChainHash,
    telemetryIncomplete: hadDeliveryFailure || memoryQueue.length > 0 || pendingEvents.length > 0 || pendingPoints.length > 0,
  });

  const flushNow = async (flushOpts?: { keepalive?: boolean }): Promise<IntegrityFlushResult> => {
    if (sealed) return getFlushSnapshot();
    if (inFlightFlush) {
      flushRequestedWhileRunning = true;
      await inFlightFlush;
      if (flushRequestedWhileRunning && !sealed) {
        flushRequestedWhileRunning = false;
        return flushNow(flushOpts);
      }
      return getFlushSnapshot();
    }
    inFlightFlush = drainQueue(flushOpts?.keepalive === true).finally(() => {
      inFlightFlush = null;
    });
    await inFlightFlush;
    if (flushRequestedWhileRunning && !sealed) {
      flushRequestedWhileRunning = false;
      return flushNow(flushOpts);
    }
    return getFlushSnapshot();
  };

  const flushUrgentBeacon = (): void => {
    if (sealed) return;
    const newlyPackaged = packagePendingIntoBatches();
    if (newlyPackaged.length > 0) {
      void dbPromise.then((db) => Promise.all(newlyPackaged.map((batch) => idbPutBatch(db, batch))));
    }
    if (memoryQueue.length === 0) return;

    // Best-effort keepalive delivery on pagehide/visibilitychange:hidden using attemptToken if available.
    const batch = memoryQueue[0];
    if (attemptToken) {
      const origin = (options.clientOptions?.workerOrigin ?? '').replace(/\/+$/u, '');
      const hasBeacon = typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function';
      if (origin && hasBeacon) {
        const payload = JSON.stringify({
          attemptId: batch.attemptId,
          batchId: batch.batchId,
          clientId: batch.clientId,
          seq: batch.seq,
          events: batch.events,
          ...(batch.writingPoints.length > 0 ? { writingPoints: batch.writingPoints } : {}),
          chainHash: batch.chainHash,
          attemptToken,
        });
        try {
          navigator.sendBeacon(
            `${origin}/api/homework/integrity/batch`,
            new Blob([payload], { type: 'text/plain;charset=UTF-8' }),
          );
          return;
        } catch {
          // Fall through to keepalive fetch below.
        }
      }
    }
    void flushNow({ keepalive: true });
  };

  const timer = typeof window !== 'undefined'
    ? window.setInterval(() => {
      if (!disposed && !sealed && (pendingEvents.length > 0 || pendingPoints.length > 0 || memoryQueue.length > 0)) {
        void flushNow();
      }
    }, flushIntervalMs)
    : null;

  return {
    enqueueEvent(event: IntegrityBatchUploadEvent): void {
      if (disposed || sealed) return;
      pendingEvents.push(event);
    },
    enqueueWritingPoint(point: WritingTimelinePoint): void {
      if (disposed || sealed) return;
      pendingPoints.push(point);
    },
    flushNow,
    flushUrgentBeacon,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (timer !== null && typeof window !== 'undefined') {
        window.clearInterval(timer);
      }
    },
  };
}

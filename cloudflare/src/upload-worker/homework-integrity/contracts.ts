import type { IntegrityCounters, WritingTimelinePoint } from '../../../../shared/integrity/assessmentIntegrity.types.ts';
import { deriveIntegrityAttemptTokenKey } from './index.ts';

export type HomeworkIntegrityMode = 'open' | 'monitored';

export interface HomeworkGuardFlags {
  readonly pastePrevention: boolean;
  readonly copyOutDetection: boolean;
  readonly bulkInputDetection: boolean;
}

export interface HomeworkAttemptStartRequest {
  readonly homeworkId: string;
  readonly operationId: string;
  readonly materialType?: string;
  readonly mode?: HomeworkIntegrityMode;
}

export interface HomeworkAttemptResetRequest {
  readonly homeworkId: string;
  readonly studentId: string;
}

export interface StudentIntegrityPurgeRequest {
  readonly targetUid: string;
  readonly cursor?: string;
  readonly forceEarlyDelete?: boolean;
}

export interface IntegrityBatchEvent {
  readonly type:
    | 'blocked_paste'
    | 'blocked_drop'
    | 'bulk_input_detected'
    | 'blocked_copy_out'
    | 'exit_started'
    | 'exit_ended'
    | 'session_resume';
  readonly at: number;
  readonly durationMs?: number;
  readonly duringAudio?: boolean;
  readonly clientId?: string;
}

export interface ValidatedIntegrityBatch {
  readonly attemptId: string;
  readonly batchId: string;
  readonly clientId: string;
  readonly seq: number;
  readonly events: readonly IntegrityBatchEvent[];
  readonly writingPoints: readonly WritingTimelinePoint[];
  readonly chainHash: string;
}

export interface IntegrityBatchState {
  readonly acceptedBatchIds: readonly string[];
  readonly counters: IntegrityCounters;
  readonly activeExits: Record<string, number>;
  readonly lastBatchHash: string;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MODES = new Set<HomeworkIntegrityMode>(['open', 'monitored']);
const EVENT_TYPES = new Set<IntegrityBatchEvent['type']>([
  'blocked_paste',
  'blocked_drop',
  'bulk_input_detected',
  'blocked_copy_out',
  'exit_started',
  'exit_ended',
  'session_resume',
]);

export function computeGuardFlags(mode: HomeworkIntegrityMode, accommodated: boolean): HomeworkGuardFlags {
  const active = mode === 'monitored' && !accommodated;
  return {
    pastePrevention: active,
    copyOutDetection: active,
    bulkInputDetection: active,
  };
}

export function normalizeIntegrityCounters(source: Record<string, unknown> = {}): IntegrityCounters {
  const safe = (value: unknown): number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
  return {
    blockedPasteCount: safe(source.blockedPasteCount),
    blockedDropCount: safe(source.blockedDropCount),
    bulkInputDetectedCount: safe(source.bulkInputDetectedCount),
    blockedCopyOutCount: safe(source.blockedCopyOutCount),
    extendedExitCount: safe(source.extendedExitCount),
    totalExitCount: safe(source.totalExitCount),
    totalAwayMs: safe(source.totalAwayMs),
    resumeCount: safe(source.resumeCount),
  };
}

export function validateAttemptStartRequest(value: unknown): HomeworkAttemptStartRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_request');
  const v = value as Record<string, unknown>;
  if (
    typeof v.homeworkId !== 'string' || !ID_PATTERN.test(v.homeworkId)
    || typeof v.operationId !== 'string' || !UUID_PATTERN.test(v.operationId)
    || (v.materialType !== undefined && (typeof v.materialType !== 'string' || v.materialType === 'quiz'))
    || (v.mode !== undefined && (typeof v.mode !== 'string' || !MODES.has(v.mode as HomeworkIntegrityMode)))
  ) {
    throw new Error('invalid_request');
  }
  return {
    homeworkId: v.homeworkId,
    operationId: v.operationId,
    ...(typeof v.materialType === 'string' ? { materialType: v.materialType } : {}),
    ...(typeof v.mode === 'string' ? { mode: v.mode as HomeworkIntegrityMode } : {}),
  };
}

export function validateAttemptResetRequest(value: unknown): HomeworkAttemptResetRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_reset');
  const v = value as Record<string, unknown>;
  if (
    typeof v.homeworkId !== 'string' || !ID_PATTERN.test(v.homeworkId)
    || typeof v.studentId !== 'string' || !ID_PATTERN.test(v.studentId)
  ) {
    throw new Error('invalid_reset');
  }
  return { homeworkId: v.homeworkId, studentId: v.studentId };
}

export function validateStudentIntegrityPurgeRequest(value: unknown): StudentIntegrityPurgeRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_purge');
  const v = value as Record<string, unknown>;
  if (
    typeof v.targetUid !== 'string' || !ID_PATTERN.test(v.targetUid)
    || (v.cursor !== undefined && (typeof v.cursor !== 'string' || v.cursor.length > 512))
    || (v.forceEarlyDelete !== undefined && typeof v.forceEarlyDelete !== 'boolean')
  ) {
    throw new Error('invalid_purge');
  }
  return {
    targetUid: v.targetUid,
    ...(typeof v.cursor === 'string' ? { cursor: v.cursor } : {}),
    ...(typeof v.forceEarlyDelete === 'boolean' ? { forceEarlyDelete: v.forceEarlyDelete } : {}),
  };
}

function validateWritingPoints(raw: unknown): readonly WritingTimelinePoint[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 50) throw new Error('invalid_batch');
  return raw.map((point) => {
    if (!point || typeof point !== 'object' || Array.isArray(point)) throw new Error('invalid_batch');
    const p = point as Record<string, unknown>;
    if (
      typeof p.at !== 'number' || !Number.isSafeInteger(p.at) || p.at < 0
      || typeof p.wordCount !== 'number' || !Number.isSafeInteger(p.wordCount) || p.wordCount < 0
      || typeof p.activeTypingSeconds !== 'number' || !Number.isSafeInteger(p.activeTypingSeconds) || p.activeTypingSeconds < 0
    ) {
      throw new Error('invalid_batch');
    }
    return { at: p.at, wordCount: p.wordCount, activeTypingSeconds: p.activeTypingSeconds };
  });
}

export function validateIntegrityBatch(value: unknown): ValidatedIntegrityBatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_batch');
  const v = value as Record<string, unknown>;
  if (
    typeof v.attemptId !== 'string' || !ID_PATTERN.test(v.attemptId)
    || typeof v.batchId !== 'string' || !ID_PATTERN.test(v.batchId)
    || typeof v.clientId !== 'string' || !ID_PATTERN.test(v.clientId)
    || typeof v.seq !== 'number' || !Number.isSafeInteger(v.seq) || v.seq < 0
    || typeof v.chainHash !== 'string' || v.chainHash.length > 128
    || !Array.isArray(v.events) || v.events.length > 50
  ) {
    throw new Error('invalid_batch');
  }
  const normalizedEvents: IntegrityBatchEvent[] = v.events.map((event) => {
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('invalid_batch');
    const e = event as Record<string, unknown>;
    if (
      typeof e.type !== 'string' || !EVENT_TYPES.has(e.type as IntegrityBatchEvent['type'])
      || typeof e.at !== 'number' || !Number.isSafeInteger(e.at) || e.at < 0
      || (e.durationMs !== undefined && (typeof e.durationMs !== 'number' || !Number.isSafeInteger(e.durationMs) || e.durationMs < 0))
      || (e.duringAudio !== undefined && typeof e.duringAudio !== 'boolean')
      || (e.clientId !== undefined && (typeof e.clientId !== 'string' || !ID_PATTERN.test(e.clientId)))
    ) {
      throw new Error('invalid_batch');
    }
    return {
      type: e.type as IntegrityBatchEvent['type'],
      at: e.at,
      ...(typeof e.durationMs === 'number' ? { durationMs: e.durationMs } : {}),
      ...(typeof e.duringAudio === 'boolean' ? { duringAudio: e.duringAudio } : {}),
      ...(typeof e.clientId === 'string' ? { clientId: e.clientId } : {}),
    };
  });
  const writingPoints = validateWritingPoints(v.writingPoints);
  if (new TextEncoder().encode(JSON.stringify({ events: normalizedEvents, writingPoints })).byteLength > 16 * 1024) {
    throw new Error('invalid_batch');
  }
  return {
    attemptId: v.attemptId,
    batchId: v.batchId,
    clientId: v.clientId,
    seq: v.seq,
    events: normalizedEvents,
    writingPoints,
    chainHash: v.chainHash,
  };
}

export function applyIntegrityEventsToCounters(
  source: Record<string, unknown>,
  events: readonly IntegrityBatchEvent[],
  existingActiveExits: Record<string, unknown>,
  options: { readonly timed?: boolean; readonly fallbackClientId?: string } = {},
): { readonly counters: IntegrityCounters; readonly activeExits: Record<string, number> } {
  const counters = { ...normalizeIntegrityCounters(source) };
  const activeExits: Record<string, number> = {};
  for (const [k, v] of Object.entries(existingActiveExits)) {
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) activeExits[k] = v;
  }
  const fallbackClient = options.fallbackClientId ?? '__batch__';
  for (const event of events) {
    const client = event.clientId ?? fallbackClient;
    switch (event.type) {
      case 'blocked_paste': counters.blockedPasteCount += 1; break;
      case 'blocked_drop': counters.blockedDropCount += 1; break;
      case 'bulk_input_detected': counters.bulkInputDetectedCount += 1; break;
      case 'blocked_copy_out': counters.blockedCopyOutCount += 1; break;
      case 'exit_started':
        if (activeExits[client] === undefined) activeExits[client] = event.at;
        break;
      case 'session_resume': {
        counters.resumeCount += 1;
        const start = activeExits[client];
        delete activeExits[client];
        if (options.timed === true && typeof start === 'number' && event.at >= start) {
          const duration = event.at - start;
          if (duration >= 1_500) {
            counters.totalExitCount += 1;
            counters.totalAwayMs += duration;
            if (duration >= 10_000) counters.extendedExitCount += 1;
          }
        }
        break;
      }
      case 'exit_ended': {
        const start = activeExits[client];
        delete activeExits[client];
        const duration = typeof event.durationMs === 'number'
          ? event.durationMs
          : typeof start === 'number' && event.at >= start
            ? event.at - start
            : 0;
        if (duration >= 1_500) {
          counters.totalExitCount += 1;
          counters.totalAwayMs += duration;
          if (duration >= 10_000) counters.extendedExitCount += 1;
        }
        break;
      }
    }
  }
  return { counters, activeExits };
}

export function acceptIntegrityBatch(
  state: IntegrityBatchState,
  batchId: string,
  events: readonly IntegrityBatchEvent[],
  chainHash: string,
  options: { readonly timed?: boolean; readonly fallbackClientId?: string } = {},
): IntegrityBatchState {
  if (state.acceptedBatchIds.includes(batchId)) return state;
  const applied = applyIntegrityEventsToCounters(
    state.counters as unknown as Record<string, unknown>,
    events,
    state.activeExits,
    options,
  );
  return {
    acceptedBatchIds: [...state.acceptedBatchIds, batchId].slice(-50),
    counters: applied.counters,
    activeExits: applied.activeExits,
    lastBatchHash: chainHash,
  };
}

export { deriveIntegrityAttemptTokenKey };

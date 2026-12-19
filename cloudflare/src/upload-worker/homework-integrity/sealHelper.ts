import type { IntegritySummaryV2, WritingTimelinePoint } from '../../../../shared/integrity/assessmentIntegrity.types.ts';
import { buildIntegritySummaryV2, INTEGRITY_THRESHOLD_VERSION } from '../../../../shared/integrity/integritySealCore.ts';
import {
  acceptIntegrityBatch,
  normalizeIntegrityCounters,
  type IntegrityBatchEvent,
} from './contracts.ts';
import {
  asRecord,
  encodeFirestoreFields,
  firestoreTimestamp,
  safeDocSegment,
  type FirestoreDocument,
  type JsonRecord,
} from './firestoreRest.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMELINE_RETENTION_MS = 90 * DAY_MS;

export interface InlineSealBatch {
  readonly batchId?: string;
  readonly clientId?: string;
  readonly seq?: number;
  readonly chainHash?: string;
  readonly events?: readonly IntegrityBatchEvent[];
  readonly writingPoints?: readonly WritingTimelinePoint[];
  readonly finalSeq?: number;
  readonly batchChainHash?: string;
  readonly telemetryIncomplete?: boolean;
}

export interface BuildHomeworkSealWritesInput {
  readonly docName: (relativePath: string) => string;
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly studentId: string;
  readonly teacherId: string;
  readonly resultId: string;
  readonly submittedAt: number;
  readonly isLate: boolean;
  readonly report: FirestoreDocument | null;
  readonly timeline: FirestoreDocument | null;
  readonly marker: FirestoreDocument | null;
  readonly inlineBatch?: InlineSealBatch;
  readonly writeNotificationProof?: boolean;
}

export interface BuildHomeworkSealWritesOutput {
  readonly writes: readonly JsonRecord[];
  readonly summary: IntegritySummaryV2 | null;
  readonly telemetryIncomplete: boolean;
}

export function buildHomeworkNotificationProofWrite(input: {
  readonly docName: (relativePath: string) => string;
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly studentId: string;
  readonly resultId: string;
  readonly submittedAt: number;
}): JsonRecord {
  // Exact 7-field key parity required by firestore.rules:692-700 and homeworkNotificationClient.ts
  return {
    update: {
      name: input.docName(`homework_notification_proofs/${input.attemptId}`),
      fields: encodeFirestoreFields({
        eventId: input.attemptId,
        kind: 'homework-submitted',
        actorUid: input.studentId,
        homeworkId: input.homeworkId,
        studentId: input.studentId,
        resultId: input.resultId,
        occurredAt: input.submittedAt,
      }),
    },
  };
}

export function buildHomeworkSealWrites(input: BuildHomeworkSealWritesInput): BuildHomeworkSealWritesOutput {
  const writes: JsonRecord[] = [];
  const expiresAt = input.submittedAt + TIMELINE_RETENTION_MS;
  let summary: IntegritySummaryV2 | null = null;
  let telemetryIncomplete = input.inlineBatch?.telemetryIncomplete === true;

  if (input.report) {
    const reportData = input.report.data;
    const policy = asRecord(reportData.policy);
    const timed = policy.timed === true;
    const accepted = Array.isArray(reportData.acceptedBatchIds)
      ? reportData.acceptedBatchIds.filter((v: unknown): v is string => typeof v === 'string')
      : [];
    const seqs = { ...asRecord(reportData.acceptedClientSeqs) };
    let counters = normalizeIntegrityCounters(asRecord(reportData.counters));
    let activeExits = asRecord(reportData.activeExits);
    let acceptedBatchIds: readonly string[] = accepted;
    let lastBatchHash = typeof reportData.lastBatchHash === 'string' ? reportData.lastBatchHash : '';
    const inline = input.inlineBatch;
    let appliedInlineEvents: readonly IntegrityBatchEvent[] = [];
    let appliedWritingPoints: readonly WritingTimelinePoint[] = [];

    if (
      inline
      && typeof inline.batchId === 'string'
      && inline.batchId.length > 0
      && typeof inline.clientId === 'string'
      && inline.clientId.length > 0
      && !accepted.includes(inline.batchId)
    ) {
      const nextState = acceptIntegrityBatch(
        { acceptedBatchIds: accepted, counters, activeExits, lastBatchHash },
        inline.batchId,
        inline.events ?? [],
        typeof inline.chainHash === 'string' ? inline.chainHash : lastBatchHash,
        { timed, fallbackClientId: inline.clientId },
      );
      counters = nextState.counters;
      activeExits = nextState.activeExits;
      acceptedBatchIds = nextState.acceptedBatchIds;
      lastBatchHash = nextState.lastBatchHash;
      if (typeof inline.seq === 'number' && Number.isSafeInteger(inline.seq)) {
        seqs[inline.clientId] = Math.max(Number(seqs[inline.clientId] ?? 0), inline.seq);
      }
      appliedInlineEvents = inline.events ?? [];
      appliedWritingPoints = inline.writingPoints ?? [];
    }

    telemetryIncomplete = reportData.telemetryIncomplete === true || telemetryIncomplete;
    if (inline && typeof inline.clientId === 'string' && typeof inline.finalSeq === 'number') {
      const serverSeq = typeof seqs[inline.clientId] === 'number' ? Number(seqs[inline.clientId]) : 0;
      if (serverSeq < inline.finalSeq) telemetryIncomplete = true;
    }
    if (inline && typeof inline.batchChainHash === 'string' && inline.batchChainHash.length > 0 && lastBatchHash !== inline.batchChainHash) {
      telemetryIncomplete = true;
    }

    summary = buildIntegritySummaryV2(counters, {
      timed,
      thresholdVersion: INTEGRITY_THRESHOLD_VERSION,
      telemetryIncomplete,
    });

    writes.push({
      update: {
        name: input.docName(`homework_integrity_reports/${input.attemptId}`),
        fields: encodeFirestoreFields({
          ...reportData,
          counters,
          activeExits,
          acceptedClientSeqs: seqs,
          acceptedBatchIds,
          lastBatchHash,
          telemetryIncomplete,
          sealed: true,
          sealedAt: input.submittedAt,
          timelineExpiresAt: expiresAt,
          summary,
          updatedAt: input.submittedAt,
        }),
      },
      currentDocument: { updateTime: input.report.updateTime },
    });

    if (input.timeline) {
      const timelineData = input.timeline.data;
      const nextEvents = Array.isArray(timelineData.events) ? timelineData.events.slice() : [];
      if (appliedInlineEvents.length > 0) {
        nextEvents.push(...appliedInlineEvents.map((e) => ({ ...e })));
      }
      nextEvents.push({ type: 'attempt_sealed', at: input.submittedAt });
      while (nextEvents.length > 150 || JSON.stringify(nextEvents).length > 16 * 1024) {
        nextEvents.shift();
      }
      const nextWriting = Array.isArray(timelineData.writingTimeline) ? timelineData.writingTimeline.slice() : [];
      if (appliedWritingPoints.length > 0) {
        nextWriting.push(...appliedWritingPoints.map((p) => ({ ...p })));
        while (nextWriting.length > 120) nextWriting.shift();
      }
      writes.push({
        update: {
          name: input.docName(`homework_integrity_timelines/${input.attemptId}`),
          fields: encodeFirestoreFields({
            ...timelineData,
            events: nextEvents,
            ...(nextWriting.length > 0 ? { writingTimeline: nextWriting } : {}),
            expireAt: firestoreTimestamp(expiresAt),
            updatedAt: input.submittedAt,
          }),
        },
        currentDocument: { updateTime: input.timeline.updateTime },
      });
    }
  }

  // Race-free unique-student stats marker + non-CAS FieldTransform.increment on homework_assignments
  const markerPath = `homework_assignment_student_stats/${safeDocSegment(input.homeworkId)}_${safeDocSegment(input.studentId)}`;
  if (!input.marker) {
    writes.push({
      update: {
        name: input.docName(markerPath),
        fields: encodeFirestoreFields({
          homeworkId: input.homeworkId,
          studentId: input.studentId,
          teacherId: input.teacherId,
          started: true,
          submitted: true,
          late: input.isLate,
          updatedAt: input.submittedAt,
        }),
      },
      currentDocument: { exists: false },
    });
    writes.push({
      transform: {
        document: input.docName(`homework_assignments/${input.homeworkId}`),
        fieldTransforms: [
          { fieldPath: 'stats.submitted', increment: { integerValue: '1' } },
          ...(input.isLate ? [{ fieldPath: 'stats.lateSubmissions', increment: { integerValue: '1' } }] : []),
        ],
      },
    });
  } else if (input.marker.data.submitted !== true) {
    writes.push({
      update: {
        name: input.docName(markerPath),
        fields: encodeFirestoreFields({
          ...input.marker.data,
          homeworkId: input.homeworkId,
          studentId: input.studentId,
          teacherId: input.teacherId,
          started: true,
          submitted: true,
          late: input.isLate,
          updatedAt: input.submittedAt,
        }),
      },
      currentDocument: { updateTime: input.marker.updateTime },
    });
    writes.push({
      transform: {
        document: input.docName(`homework_assignments/${input.homeworkId}`),
        fieldTransforms: [
          { fieldPath: 'stats.submitted', increment: { integerValue: '1' } },
          ...(input.isLate ? [{ fieldPath: 'stats.lateSubmissions', increment: { integerValue: '1' } }] : []),
        ],
      },
    });
  }

  if (input.writeNotificationProof !== false) {
    writes.push(buildHomeworkNotificationProofWrite({
      docName: input.docName,
      attemptId: input.attemptId,
      homeworkId: input.homeworkId,
      studentId: input.studentId,
      resultId: input.resultId,
      submittedAt: input.submittedAt,
    }));
  }

  return { writes, summary, telemetryIncomplete };
}

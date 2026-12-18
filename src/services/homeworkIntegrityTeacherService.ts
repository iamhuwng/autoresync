import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
// @ts-ignore - JS service file
import { firestore as db } from './firebase';
import type {
  FrozenIntegrityPolicy,
  IntegrityCounters,
  IntegrityLedgerEvent,
  IntegrityLevel,
  IntegritySummaryV2,
  WritingTimelinePoint,
} from '../../shared/integrity/assessmentIntegrity.types';
import { evaluateIntegrityLevel } from '../../shared/integrity/integritySealCore';
import type { HomeworkIntegrity } from '../types/integrity.types';

export interface HomeworkIntegrityReportDoc {
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly studentId: string;
  readonly teacherId: string;
  readonly resultId?: string;
  readonly policy: FrozenIntegrityPolicy;
  readonly counters: IntegrityCounters;
  readonly summary: IntegritySummaryV2;
  readonly sealed: boolean;
  readonly archivedByReset?: boolean;
  readonly isLegacyAdapted?: boolean;
  readonly createdAt?: number;
  readonly updatedAt?: number;
}

export interface HomeworkIntegrityTimelineDoc {
  readonly attemptId: string;
  readonly events: readonly IntegrityLedgerEvent[];
  readonly writingTimeline: readonly WritingTimelinePoint[];
  readonly expireAt?: string;
}

export interface TeacherStudentAccommodationDoc {
  readonly teacherId: string;
  readonly studentId: string;
  readonly active: boolean;
  readonly scope: 'all-monitored-homework';
  readonly note?: string;
  readonly updatedAt: number;
}

export interface HomeworkIntegrityOverrideDoc {
  readonly homeworkId: string;
  readonly studentId: string;
  readonly teacherId: string;
  readonly mode: 'open' | 'monitored';
  readonly accommodated: boolean;
  readonly note?: string;
  readonly updatedAt: number;
}

const REPORTS_COLLECTION = 'homework_integrity_reports';
const TIMELINES_COLLECTION = 'homework_integrity_timelines';
const ACCOMMODATIONS_COLLECTION = 'teacher_student_accommodations';
const OVERRIDES_COLLECTION = 'homework_integrity_overrides';

const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/u;

function safeSegment(value: string, label: string): string {
  if (!SAFE_SEGMENT.test(value)) {
    throw new Error(`Invalid ${label} identifier.`);
  }
  return value;
}

function normalizeCounters(raw: Record<string, unknown> | undefined): IntegrityCounters {
  const num = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  return {
    blockedPasteCount: num(raw?.blockedPasteCount),
    blockedDropCount: num(raw?.blockedDropCount),
    bulkInputDetectedCount: num(raw?.bulkInputDetectedCount),
    blockedCopyOutCount: num(raw?.blockedCopyOutCount),
    extendedExitCount: num(raw?.extendedExitCount),
    totalExitCount: num(raw?.totalExitCount),
    totalAwayMs: num(raw?.totalAwayMs),
    resumeCount: num(raw?.resumeCount),
  };
}

function normalizeReportDoc(id: string, data: Record<string, unknown>): HomeworkIntegrityReportDoc {
  const rawPolicy = (data.policy && typeof data.policy === 'object' ? data.policy : {}) as Record<string, unknown>;
  const policy: FrozenIntegrityPolicy = {
    mode: rawPolicy.mode === 'open' ? 'open' : 'monitored',
    timed: rawPolicy.timed === true,
    accommodated: rawPolicy.accommodated === true,
    ...(rawPolicy.accommodationScope === 'all-monitored-homework' || rawPolicy.accommodationScope === 'homework'
      ? { accommodationScope: rawPolicy.accommodationScope }
      : {}),
    thresholdVersion: 1,
  };
  const counters = normalizeCounters(data.counters as Record<string, unknown> | undefined);
  const rawSummary = (data.summary && typeof data.summary === 'object' ? data.summary : {}) as Record<string, unknown>;
  const summaryCounters = normalizeCounters(
    Object.keys(rawSummary).length > 0 ? rawSummary : (counters as unknown as Record<string, unknown>),
  );
  const level: IntegrityLevel =
    rawSummary.level === 'High' || rawSummary.level === 'Notice' || rawSummary.level === 'Clear'
      ? rawSummary.level
      : evaluateIntegrityLevel(summaryCounters, policy);
  const summary: IntegritySummaryV2 = {
    ...summaryCounters,
    level,
    thresholdVersion: 1,
    telemetryIncomplete: rawSummary.telemetryIncomplete === true || data.telemetryIncomplete === true,
    timed: typeof rawSummary.timed === 'boolean' ? rawSummary.timed : policy.timed,
  };

  return {
    attemptId: typeof data.attemptId === 'string' ? data.attemptId : id,
    homeworkId: typeof data.homeworkId === 'string' ? data.homeworkId : '',
    studentId: typeof data.studentId === 'string' ? data.studentId : '',
    teacherId: typeof data.teacherId === 'string' ? data.teacherId : '',
    ...(typeof data.resultId === 'string' ? { resultId: data.resultId } : {}),
    policy,
    counters,
    summary,
    sealed: data.sealed === true,
    archivedByReset: data.archivedByReset === true,
    ...(typeof data.createdAt === 'number' ? { createdAt: data.createdAt } : {}),
    ...(typeof data.updatedAt === 'number' ? { updatedAt: data.updatedAt } : {}),
  };
}

/**
 * Adapts a pre-v2 legacy HomeworkIntegrity object into the V2 teacher report model
 * so historical submissions render cleanly through the exact same chip and drawer.
 */
export function adaptLegacyIntegrityToV2(
  legacy: HomeworkIntegrity,
  context: {
    readonly attemptId?: string;
    readonly homeworkId?: string;
    readonly studentId?: string;
    readonly teacherId?: string;
  } = {},
): HomeworkIntegrityReportDoc {
  const blockedPasteCount = Number(legacy.pasteAttempts ?? 0) || 0;
  const extendedExitCount = Number(legacy.tabSwitchCount ?? 0) || 0;
  const totalExitCount = Math.max(extendedExitCount, Number(legacy.violationCount ?? 0) || 0);
  const counters: IntegrityCounters = {
    blockedPasteCount,
    blockedDropCount: 0,
    bulkInputDetectedCount: 0,
    blockedCopyOutCount: Number(legacy.copyAttempts ?? 0) || 0,
    extendedExitCount,
    totalExitCount,
    totalAwayMs: Number(legacy.totalTimeAwayMs ?? 0) || 0,
    resumeCount: 0,
  };
  const policy: FrozenIntegrityPolicy = {
    mode: 'monitored',
    timed: true,
    accommodated: false,
    thresholdVersion: 1,
  };
  const level: IntegrityLevel =
    legacy.riskLevel === 'high' || legacy.forceSubmitted
      ? 'High'
      : legacy.riskLevel === 'medium' || (legacy.violationCount ?? 0) > 0
        ? 'Notice'
        : 'Clear';

  return {
    attemptId: context.attemptId ?? 'legacy',
    homeworkId: context.homeworkId ?? '',
    studentId: context.studentId ?? '',
    teacherId: context.teacherId ?? '',
    policy,
    counters,
    summary: {
      ...counters,
      level,
      thresholdVersion: 1,
      telemetryIncomplete: false,
      timed: true,
    },
    sealed: true,
    isLegacyAdapted: true,
  };
}

/**
 * Single teacher-scoped query returning the latest non-archived V2 integrity report
 * per student for a given homework assignment (zero N+1 queries).
 */
export async function getHomeworkIntegrityReports(
  homeworkId: string,
  teacherId: string,
): Promise<Map<string, HomeworkIntegrityReportDoc>> {
  const q = query(
    collection(db, REPORTS_COLLECTION),
    where('homeworkId', '==', safeSegment(homeworkId, 'homeworkId')),
    where('teacherId', '==', safeSegment(teacherId, 'teacherId')),
  );
  const snapshot = await getDocs(q);
  const byStudent = new Map<string, HomeworkIntegrityReportDoc>();

  snapshot.forEach((docSnap) => {
    const report = normalizeReportDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
    if (report.archivedByReset || !report.studentId) return;
    const existing = byStudent.get(report.studentId);
    const existingTs = existing?.updatedAt ?? existing?.createdAt ?? 0;
    const candidateTs = report.updatedAt ?? report.createdAt ?? 0;
    if (!existing || candidateTs >= existingTs) {
      byStudent.set(report.studentId, report);
    }
  });

  return byStudent;
}

/**
 * Single-doc read of one V2 integrity report (e.g. from WritingGradingPage).
 */
export async function getHomeworkIntegrityReportByAttempt(
  attemptId: string,
): Promise<HomeworkIntegrityReportDoc | null> {
  if (!SAFE_SEGMENT.test(attemptId) || attemptId === 'legacy') return null;
  const snap = await getDoc(doc(db, REPORTS_COLLECTION, attemptId));
  if (!snap.exists()) return null;
  const report = normalizeReportDoc(snap.id, snap.data() as Record<string, unknown>);
  return report.archivedByReset ? null : report;
}

/**
 * Lazy-loads the chronological event timeline and coarse Writing timeline for one attempt
 * ONLY when a teacher opens the Integrity Report drawer.
 */
export async function getHomeworkIntegrityTimeline(
  attemptId: string,
): Promise<HomeworkIntegrityTimelineDoc | null> {
  if (!SAFE_SEGMENT.test(attemptId) || attemptId === 'legacy') return null;
  const snap = await getDoc(doc(db, TIMELINES_COLLECTION, attemptId));
  if (!snap.exists()) return null;
  const data = snap.data() as Record<string, unknown>;
  const events = Array.isArray(data.events) ? (data.events as IntegrityLedgerEvent[]) : [];
  const writingTimeline = Array.isArray(data.writingTimeline)
    ? (data.writingTimeline as WritingTimelinePoint[])
    : [];
  return {
    attemptId,
    events,
    writingTimeline,
    ...(typeof data.expireAt === 'string' ? { expireAt: data.expireAt } : {}),
  };
}

export async function getTeacherStudentAccommodation(
  teacherId: string,
  studentId: string,
): Promise<TeacherStudentAccommodationDoc | null> {
  const id = `${safeSegment(teacherId, 'teacherId')}_${safeSegment(studentId, 'studentId')}`;
  const snap = await getDoc(doc(db, ACCOMMODATIONS_COLLECTION, id));
  if (!snap.exists()) return null;
  const data = snap.data() as Record<string, unknown>;
  return {
    teacherId,
    studentId,
    active: data.active === true,
    scope: 'all-monitored-homework',
    ...(typeof data.note === 'string' ? { note: data.note } : {}),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
  };
}

export async function setTeacherStudentAccommodation(input: {
  readonly teacherId: string;
  readonly studentId: string;
  readonly active: boolean;
  readonly note?: string;
}): Promise<void> {
  const id = `${safeSegment(input.teacherId, 'teacherId')}_${safeSegment(input.studentId, 'studentId')}`;
  const ref = doc(db, ACCOMMODATIONS_COLLECTION, id);
  if (!input.active) {
    await deleteDoc(ref);
    return;
  }
  await setDoc(ref, {
    teacherId: input.teacherId,
    studentId: input.studentId,
    active: true,
    scope: 'all-monitored-homework',
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    updatedAt: Date.now(),
  });
}

export async function getHomeworkIntegrityOverride(
  homeworkId: string,
  studentId: string,
  teacherId?: string,
): Promise<HomeworkIntegrityOverrideDoc | null> {
  const hwId = safeSegment(homeworkId, 'homeworkId');
  const stuId = safeSegment(studentId, 'studentId');
  if (teacherId && SAFE_SEGMENT.test(teacherId)) {
    const q = query(
      collection(db, OVERRIDES_COLLECTION),
      where('homeworkId', '==', hwId),
      where('teacherId', '==', teacherId),
    );
    const snapshot = await getDocs(q);
    for (const docSnap of snapshot.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      if (data.studentId === stuId) {
        return {
          homeworkId: hwId,
          studentId: stuId,
          teacherId,
          mode: data.mode === 'open' ? 'open' : 'monitored',
          accommodated: data.accommodated === true,
          ...(typeof data.note === 'string' ? { note: data.note } : {}),
          updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
        };
      }
    }
    return null;
  }
  const id = `${hwId}_${stuId}`;
  const snap = await getDoc(doc(db, OVERRIDES_COLLECTION, id));
  if (!snap.exists()) return null;
  const data = snap.data() as Record<string, unknown>;
  return {
    homeworkId: hwId,
    studentId: stuId,
    teacherId: typeof data.teacherId === 'string' ? data.teacherId : '',
    mode: data.mode === 'open' ? 'open' : 'monitored',
    accommodated: data.accommodated === true,
    ...(typeof data.note === 'string' ? { note: data.note } : {}),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
  };
}

export async function setHomeworkIntegrityOverride(input: {
  readonly homeworkId: string;
  readonly studentId: string;
  readonly teacherId: string;
  readonly accommodated: boolean;
  readonly mode?: 'open' | 'monitored';
  readonly note?: string;
}): Promise<void> {
  const id = `${safeSegment(input.homeworkId, 'homeworkId')}_${safeSegment(input.studentId, 'studentId')}`;
  const ref = doc(db, OVERRIDES_COLLECTION, id);
  if (!input.accommodated && input.mode !== 'open') {
    await deleteDoc(ref);
    return;
  }
  await setDoc(ref, {
    homeworkId: input.homeworkId,
    studentId: input.studentId,
    teacherId: input.teacherId,
    mode: input.mode ?? 'monitored',
    accommodated: input.accommodated,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    updatedAt: Date.now(),
  });
}

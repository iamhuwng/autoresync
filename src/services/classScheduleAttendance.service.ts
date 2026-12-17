import { getAuth } from 'firebase/auth';
import type {
  ClassScheduleSlot,
  ClassStatus,
  ClassTerm,
  ScheduleSummary,
} from '../types/class.types';
import type {
  AttendanceClassLedger,
  ClassAttendance,
  LessonNote,
  ScheduleExceptionAction,
  StudentMyAttendancePayload,
} from '../types/classAttendance.types';
import type { AttendanceRecordDraftInput } from './classAttendance.domain';
import type { ClassTermPresetInput, PairedMakeupInput } from './classSchedule.domain';
import type { TeacherScheduleEvent, TeacherScheduleOccurrence } from './teacherSchedule.domain';
import {
  getTeacherScheduleWorkerBaseUrl,
  isTeacherScheduleWorkerConfigured,
} from './teacherSchedule.service';

export type ClassScheduleWorkerErrorCode =
  | 'OVERLAP_CONFLICT'
  | 'SHARED_CONFLICT'
  | 'MAKEUP_IN_USE'
  | 'SESSION_HAS_ATTENDANCE'
  | 'SESSION_CANCELED'
  | 'STALE_OPERATION'
  | 'STALE_EVENT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'CLASS_OWNED'
  | 'CLASS_NOT_EDITABLE'
  | 'CLASS_NOT_FOUND'
  | 'CLASS_CODE_TAKEN'
  | 'CLASS_CODE_UNAVAILABLE'
  | 'INVALID_STATE_TRANSITION'
  | 'OPERATION_IN_PROGRESS'
  | 'OCCURRENCE_NOT_FOUND'
  | 'RESTORING'
  | 'BUDGET_EXCEEDED'
  | 'FORBIDDEN'
  | 'UNAUTHORIZED'
  | 'UNAVAILABLE'
  | 'WORKER_UNCONFIGURED'
  | (string & {});

export interface StudentConflictItem {
  studentIds: string[];
  classOccurrenceId: string;
  otherOccurrenceId: string;
  otherTeacherId: string;
  otherTeacherName: string;
  otherTitle: string;
  localDate: string;
  startAtMs: number;
  endAtMs: number;
}

export interface NotifyManySummary {
  notifiedCount: number;
  skippedCount: number;
  deferredCount: number;
}

export interface ClassCourseLinkSummary {
  id: string;
  classId: string;
  courseId: string;
  originalCourseId: string;
  expiresAt?: number;
  isAutoEnroll?: boolean;
}

export class ClassScheduleWorkerError extends Error {
  readonly status: number;
  readonly code: ClassScheduleWorkerErrorCode;
  readonly conflicts?: StudentConflictItem[];
  readonly conflict?: StudentConflictItem;
  readonly linkedMakeupEventId?: string;
  readonly linkedMakeupOccurrenceId?: string;
  readonly details?: Record<string, unknown>;

  constructor(params: {
    message: string;
    status: number;
    code: ClassScheduleWorkerErrorCode;
    conflicts?: StudentConflictItem[];
    conflict?: StudentConflictItem;
    linkedMakeupEventId?: string;
    linkedMakeupOccurrenceId?: string;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = 'ClassScheduleWorkerError';
    this.status = params.status;
    this.code = params.code;
    this.conflicts = params.conflicts;
    this.conflict = params.conflict ?? params.conflicts?.[0];
    this.linkedMakeupEventId = params.linkedMakeupEventId;
    this.linkedMakeupOccurrenceId = params.linkedMakeupOccurrenceId;
    this.details = params.details;
  }
}

export function isClassScheduleWorkerError(error: unknown): error is ClassScheduleWorkerError {
  return error instanceof ClassScheduleWorkerError;
}

export interface WorkerCallOptions {
  fetcher?: typeof fetch;
  getIdToken?: () => Promise<string>;
  baseUrl?: string;
}

export function createOperationId(prefix = 'op'): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/gu, '').slice(0, 16) || 'op';
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${safePrefix}_${globalThis.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `${safePrefix}_${Date.now().toString(36)}_${rand}`;
}

async function resolveBearerToken(options?: WorkerCallOptions): Promise<string> {
  if (options?.getIdToken) {
    return options.getIdToken();
  }
  const user = getAuth().currentUser;
  if (!user) {
    throw new ClassScheduleWorkerError({
      message: 'You must be signed in to manage class schedules and attendance.',
      status: 401,
      code: 'UNAUTHORIZED',
    });
  }
  return user.getIdToken();
}

async function callClassScheduleWorker<T>(
  path: string,
  init: RequestInit = {},
  options?: WorkerCallOptions,
): Promise<T> {
  const explicitBase = options?.baseUrl?.trim().replace(/\/+$/u, '');
  const base = explicitBase || getTeacherScheduleWorkerBaseUrl();
  if (!base || (!explicitBase && !isTeacherScheduleWorkerConfigured())) {
    throw new ClassScheduleWorkerError({
      message: 'Class schedule service is unavailable until the Teacher Schedule Worker is configured.',
      status: 503,
      code: 'WORKER_UNCONFIGURED',
    });
  }

  const token = await resolveBearerToken(options);
  const fetcher = options?.fetcher ?? fetch;
  const response = await fetcher(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });

  const rawBody = await response.json().catch(() => ({}));
  const body =
    rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};

  if (!response.ok) {
    const code =
      typeof body.code === 'string' && body.code.trim()
        ? (body.code.trim() as ClassScheduleWorkerErrorCode)
        : 'UNAVAILABLE';
    const message =
      typeof body.message === 'string' && body.message.trim()
        ? body.message.trim()
        : 'Class schedule request failed. Please try again.';
    const conflicts = Array.isArray(body.conflicts)
      ? (body.conflicts as StudentConflictItem[])
      : undefined;
    const conflict =
      body.conflict && typeof body.conflict === 'object' && !Array.isArray(body.conflict)
        ? (body.conflict as StudentConflictItem)
        : conflicts?.[0];

    throw new ClassScheduleWorkerError({
      message,
      status: response.status,
      code,
      conflicts,
      conflict,
      linkedMakeupEventId:
        typeof body.linkedMakeupEventId === 'string' ? body.linkedMakeupEventId : undefined,
      linkedMakeupOccurrenceId:
        typeof body.linkedMakeupOccurrenceId === 'string'
          ? body.linkedMakeupOccurrenceId
          : undefined,
      details: body,
    });
  }

  return rawBody as T;
}

function withOwnerUidQuery(path: string, ownerUid?: string): string {
  if (!ownerUid) return path;
  const qs = new URLSearchParams({ ownerUid });
  return `${path}?${qs.toString()}`;
}

// ============================================================================
// Request & Response Contracts
// ============================================================================

export interface CreateClassWithScheduleInput {
  operationId: string;
  ownerUid?: string;
  classCode?: string;
  name: string;
  description?: string;
  term: {
    startDate: string;
    endDate: string;
    plannedSessionCount?: number;
  };
  schedule: {
    slots: ClassScheduleSlot[];
    timezone?: 'Asia/Ho_Chi_Minh';
  };
  settings?: {
    maxStudents?: number;
    allowLateJoin?: boolean;
    requireEmail?: boolean;
    autoArchiveDays?: number;
  };
  reusedFromClassId?: string;
  notifyStudents?: boolean;
}

export interface CreateClassWithScheduleResponse {
  classId: string;
  classCode: string;
  name: string;
  ownerUid: string;
  status: ClassStatus;
  term: ClassTerm;
  scheduleSummary: ScheduleSummary;
  scheduleRevision: number;
  events: TeacherScheduleEvent[];
}

export interface ClassScheduleDetailResponse {
  classId: string;
  classCode: string;
  name: string;
  ownerUid: string;
  status: ClassStatus;
  effectiveStatus: ClassStatus;
  term: ClassTerm | null;
  scheduleSummary: ScheduleSummary | null;
  scheduleRevision: number;
  pausedAtMs: number | null;
  archivedAtMs: number | null;
  reusedFromClassId: string | null;
  slots: ClassScheduleSlot[];
  events: TeacherScheduleEvent[];
  occurrences: TeacherScheduleOccurrence[];
  linkedOriginalCourseIds: string[];
  linkedCourses: ClassCourseLinkSummary[];
  enrolledStudentUids: string[];
  updatedAtMs: number;
}

export interface UpdateClassScheduleInput {
  operationId: string;
  ownerUid?: string;
  expectedScheduleRevision: number;
  term?: { startDate: string; endDate: string } | null;
  schedule: {
    slots: ClassScheduleSlot[];
    timezone?: 'Asia/Ho_Chi_Minh';
  };
  effectiveFrom?: string;
  notifyStudents?: boolean;
  override?: boolean;
  keepMakeup?: boolean;
}

export interface UpdateClassScheduleResponse {
  classId: string;
  term: ClassTerm;
  scheduleSummary: ScheduleSummary;
  scheduleRevision: number;
  effectiveFrom: string;
  isLegacyBootstrap: boolean;
  events: TeacherScheduleEvent[];
  migratedAttendanceCount: number;
  migratedReminderCount: number;
  notifications: NotifyManySummary;
}

export interface CheckClassStudentConflictsResponse {
  classId: string;
  conflicts: StudentConflictItem[];
}

export type ClassLifecycleAction = 'pause' | 'resume' | 'archive' | 'restore' | 'delete';

export interface RunClassLifecycleInput {
  operationId: string;
  ownerUid?: string;
  action: ClassLifecycleAction;
  override?: boolean;
}

export interface RunClassLifecycleResponse {
  classId: string;
  action: ClassLifecycleAction;
  status: ClassStatus;
  pausedAtMs?: number;
  archivedAtMs?: number;
  materializedOffCount?: number;
  materializedOccurrenceIds?: string[];
  updatedAtMs: number;
}

export interface ExtendClassTermInput {
  operationId: string;
  ownerUid?: string;
  preset?: ClassTermPresetInput;
  customEndDate?: string;
  extendLinkedCourses?: boolean;
  notifyStudents?: boolean;
  override?: boolean;
}

export interface ExtendClassTermResponse {
  classId: string;
  status: ClassStatus;
  term: ClassTerm;
  effectiveFrom: string;
  addedSessionCount: number;
  extendedCourseLinksCount: number;
  extendedCourseEnrollmentsCount: number;
  notifications: NotifyManySummary;
}

export interface RunClassExceptionInput {
  operationId: string;
  ownerUid?: string;
  action: ScheduleExceptionAction;
  occurrenceId?: string;
  localDate?: string;
  startMinute?: number;
  durationMinutes?: number;
  title?: string;
  reason?: string;
  pairedMakeup?: PairedMakeupInput;
  keepMakeup?: boolean;
  linkedOriginalOccurrenceId?: string;
  linkedOriginalDate?: string;
  notifyStudents?: boolean;
  override?: boolean;
}

export interface RunClassExceptionResponse {
  classId: string;
  action: ScheduleExceptionAction;
  affectedOccurrences: TeacherScheduleOccurrence[];
  createdEvents: TeacherScheduleEvent[];
  updatedEvents: TeacherScheduleEvent[];
  notifications: NotifyManySummary;
}

export interface SaveClassAttendanceInput {
  operationId: string;
  ownerUid?: string;
  expectedUpdatedAtMs?: number | null;
  records: Record<string, AttendanceRecordDraftInput>;
  includeLateJoinerIds?: string[];
  rollCallTaken: boolean;
}

export interface SaveClassAttendanceResponse {
  classId: string;
  occurrenceId: string;
  attendance: ClassAttendance;
  overwroteStaleHistory: boolean;
}

export interface ClassLessonNotesResponse {
  classId: string;
  lessonNotes: Record<string, LessonNote>;
  updatedAtMs: number;
}

export interface SaveClassLessonNoteInput {
  operationId: string;
  ownerUid?: string;
  text: string;
}

export interface SaveClassLessonNoteResponse {
  classId: string;
  occurrenceId: string;
  lessonNote: LessonNote | null;
}

// ============================================================================
// Client API Wrappers (Routes 6–16b)
// ============================================================================

export function createClassWithSchedule(
  input: CreateClassWithScheduleInput,
  options?: WorkerCallOptions,
): Promise<CreateClassWithScheduleResponse> {
  return callClassScheduleWorker<CreateClassWithScheduleResponse>(
    '/schedule/classes/create',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export function getClassScheduleDetail(
  classId: string,
  options?: WorkerCallOptions & { ownerUid?: string },
): Promise<ClassScheduleDetailResponse> {
  return callClassScheduleWorker<ClassScheduleDetailResponse>(
    withOwnerUidQuery(`/schedule/classes/${encodeURIComponent(classId)}`, options?.ownerUid),
    { method: 'GET' },
    options,
  );
}

export function updateClassSchedule(
  classId: string,
  input: UpdateClassScheduleInput,
  options?: WorkerCallOptions,
): Promise<UpdateClassScheduleResponse> {
  return callClassScheduleWorker<UpdateClassScheduleResponse>(
    `/schedule/classes/${encodeURIComponent(classId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
    options,
  );
}

export function checkClassStudentConflicts(
  classId: string,
  options?: WorkerCallOptions & { ownerUid?: string },
): Promise<CheckClassStudentConflictsResponse> {
  return callClassScheduleWorker<CheckClassStudentConflictsResponse>(
    `/schedule/classes/${encodeURIComponent(classId)}/check-student-conflicts`,
    {
      method: 'POST',
      body: JSON.stringify(options?.ownerUid ? { ownerUid: options.ownerUid } : {}),
    },
    options,
  );
}

export function runClassLifecycle(
  classId: string,
  input: RunClassLifecycleInput,
  options?: WorkerCallOptions,
): Promise<RunClassLifecycleResponse> {
  return callClassScheduleWorker<RunClassLifecycleResponse>(
    `/schedule/classes/${encodeURIComponent(classId)}/lifecycle`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export function extendClassTerm(
  classId: string,
  input: ExtendClassTermInput,
  options?: WorkerCallOptions,
): Promise<ExtendClassTermResponse> {
  return callClassScheduleWorker<ExtendClassTermResponse>(
    `/schedule/classes/${encodeURIComponent(classId)}/extend`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export function runClassException(
  classId: string,
  input: RunClassExceptionInput,
  options?: WorkerCallOptions,
): Promise<RunClassExceptionResponse> {
  return callClassScheduleWorker<RunClassExceptionResponse>(
    `/schedule/classes/${encodeURIComponent(classId)}/exceptions`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export function getClassAttendance(
  classId: string,
  options?: WorkerCallOptions & { ownerUid?: string },
): Promise<AttendanceClassLedger> {
  return callClassScheduleWorker<AttendanceClassLedger>(
    withOwnerUidQuery(`/attendance/classes/${encodeURIComponent(classId)}`, options?.ownerUid),
    { method: 'GET' },
    options,
  );
}

export function saveClassAttendance(
  classId: string,
  occurrenceId: string,
  input: SaveClassAttendanceInput,
  options?: WorkerCallOptions,
): Promise<SaveClassAttendanceResponse> {
  return callClassScheduleWorker<SaveClassAttendanceResponse>(
    `/attendance/classes/${encodeURIComponent(classId)}/${encodeURIComponent(occurrenceId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
    options,
  );
}

export function getStudentMyAttendance(
  classId: string,
  options?: WorkerCallOptions,
): Promise<StudentMyAttendancePayload> {
  return callClassScheduleWorker<StudentMyAttendancePayload>(
    `/attendance/classes/${encodeURIComponent(classId)}/me`,
    { method: 'GET' },
    options,
  );
}

export function getClassLessonNotes(
  classId: string,
  options?: WorkerCallOptions & { ownerUid?: string },
): Promise<ClassLessonNotesResponse> {
  return callClassScheduleWorker<ClassLessonNotesResponse>(
    withOwnerUidQuery(
      `/schedule/classes/${encodeURIComponent(classId)}/lesson-notes`,
      options?.ownerUid,
    ),
    { method: 'GET' },
    options,
  );
}

export function saveClassLessonNote(
  classId: string,
  occurrenceId: string,
  input: SaveClassLessonNoteInput,
  options?: WorkerCallOptions,
): Promise<SaveClassLessonNoteResponse> {
  return callClassScheduleWorker<SaveClassLessonNoteResponse>(
    `/schedule/classes/${encodeURIComponent(classId)}/lesson-notes/${encodeURIComponent(occurrenceId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
    options,
  );
}

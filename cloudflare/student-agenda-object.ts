import {
  SAFE_ID_PATTERN,
} from '../src/services/notificationTemplates.ts';
import { token as getGoogleAccessToken } from './notification-firestore-auth.ts';
import { fields as decodeFirestoreFields } from './notification-firestore-bridge.ts';
import {
  buildRtdbAgendaProjection,
  collectPendingStudyReminders,
  createEmptyAgendaState,
  createPersonalEvent,
  deletePersonalEvent,
  deriveStudyReminderNotificationId,
  extractProjectionRevisionToken,
  rehydrateAgendaStateFromProjection,
  REMINDER_STALE_GRACE_MS,
  updateOccurrencePlanningStatus,
  updatePersonalEvent,
  updateReminderPreferences,
  upsertObligationReminder,
  type PendingStudyReminder,
  type ReminderLeadMinutes,
  type ReminderLedgerEntry,
  type ReminderLedgerStatus,
  type RtdbAgendaProjection,
  type StudentAgendaState,
} from './student-agenda-engine.ts';

const BUNDLE_STORAGE_KEY = 'agenda_bundle_v1';

interface StoredAgendaBundle {
  state: StudentAgendaState;
  armedReminders: Record<string, PendingStudyReminder>;
}

export interface StudentAgendaEnv {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DB_URL: string;
  FIREBASE_WEB_API_KEY?: string;
  STUDENT_AGENDA_SERVICE_IDENTITY?: string;
  STUDENT_AGENDA_GOOGLE_SA_KEY?: string;
  NOTIFICATION_COMMAND_SERVICE_IDENTITY?: string;
  NOTIFICATION_COMMAND_GOOGLE_SA_KEY?: string;
  STUDY_REMINDER_INTERNAL_SECRET?: string;
  STUDENT_AGENDA_ALLOWED_ORIGINS?: string;
  AGENDA_ALLOW_INTERNAL_DISPATCH?: string;
  AGENDA_ALLOW_TEST_CLOCK?: string;
  STUDENT_AGENDA_OBJECT?: DurableObjectNamespace;
  NOTIFICATION_BRIDGE_OBJECT?: DurableObjectNamespace;
}

export interface StudentAuthorizationState {
  authorized: boolean;
  reason?: 'not_found' | 'not_student' | 'disabled' | 'deletion_requested';
}

export interface HomeworkObligationAuthorityState {
  exists: boolean;
  assigned: boolean;
  closed: boolean;
  archived: boolean;
  exempted: boolean;
  completed: boolean;
  /** Authoritative effective due timestamp (student override ?? base scheduling.dueDate). */
  effectiveDueAtMs?: number | null;
  title?: string;
}

export interface StudyReminderBridgePayload {
  studentId: string;
  notificationId: string;
  targetKind: 'personal_event' | 'academic_obligation';
  targetId: string;
  title: string;
  fallbackTitle: string;
  leadMinutes: ReminderLeadMinutes;
  scheduledFireAtMs: number;
}

export type StudyReminderBridgeDeliveryResult =
  | 'created'
  | 'replayed'
  | 'conflict'
  | 'restore_in_progress';

export interface NotificationBridgeClient {
  dispatchStudyReminder(
    payload: StudyReminderBridgePayload,
  ): Promise<StudyReminderBridgeDeliveryResult>;
}

export interface AgendaRtdbSnapshotResult {
  supported: boolean;
  snapshot: RtdbAgendaProjection | null;
  etag?: string | null;
}

export interface AgendaRtdbMirrorOptions {
  expectedEtag?: string | null;
}

export interface AgendaRtdbSink {
  isRestoreInProgress(): Promise<boolean>;
  readAgendaSnapshot(studentId: string): Promise<AgendaRtdbSnapshotResult>;
  mirrorAgenda(
    studentId: string,
    projection: RtdbAgendaProjection | null,
    options?: AgendaRtdbMirrorOptions,
  ): Promise<void>;
}

export interface AgendaAuthorityReader {
  getStudentAuthorization(studentId: string): Promise<StudentAuthorizationState>;
  getHomeworkObligationState(
    studentId: string,
    homeworkId: string,
    nowMs?: number,
  ): Promise<HomeworkObligationAuthorityState>;
}

export interface StudentAgendaStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  getAlarm?(): Promise<number | null>;
  deleteAlarm?(): Promise<void>;
}

export interface StudentAgendaStateContextLike {
  storage: StudentAgendaStorageLike;
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
}

export interface DispatchDueRemindersDetail {
  operationKey: string;
  targetKind: 'personal_event' | 'academic_obligation';
  targetId: string;
  outcome: 'sent' | 'replayed' | 'suppressed' | 'deferred';
  status: ReminderLedgerStatus | 'deferred';
  notificationId?: string;
  reason?: string;
}

export interface DispatchDueRemindersResult {
  processed: number;
  sent: number;
  replayed: number;
  suppressed: number;
  deferred: number;
  deferredByRestore: boolean;
  rehydratedFromRtdb: boolean;
  nextAlarmAtMs: number | null;
  details: DispatchDueRemindersDetail[];
}

export interface StudentAgendaObjectDeps {
  rtdbSink?: AgendaRtdbSink;
  authorityReader?: AgendaAuthorityReader;
  notificationBridge?: NotificationBridgeClient;
  now?: () => number;
  generateId?: () => string;
  generateRevisionToken?: (version: number, nowMs: number) => string;
  fetcher?: typeof fetch;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Matches r2-backup-worker/src/restore/restore-execute.ts (`{ active: true, startedAt, backupId }`)
 * as well as boolean `true`. Fails closed (`true`) on any unrecognized truthy shape.
 */
export function isRestoreFlagActive(value: unknown): boolean {
  if (value === true) return true;
  if (value === null || value === undefined || value === false) return false;
  if (isRecord(value) && typeof value.active === 'boolean') {
    return value.active;
  }
  return true;
}

function resolveServiceTokenEnv(env: StudentAgendaEnv) {
  const serviceIdentity = env.STUDENT_AGENDA_SERVICE_IDENTITY ?? env.NOTIFICATION_COMMAND_SERVICE_IDENTITY;
  const serviceKey = env.STUDENT_AGENDA_GOOGLE_SA_KEY ?? env.NOTIFICATION_COMMAND_GOOGLE_SA_KEY;
  if (!serviceIdentity || !serviceKey || !env.FIREBASE_DB_URL || !env.FIREBASE_PROJECT_ID) {
    return null;
  }
  return {
    FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID,
    FIREBASE_DB_URL: env.FIREBASE_DB_URL,
    NOTIFICATION_COMMAND_SERVICE_IDENTITY: serviceIdentity,
    NOTIFICATION_COMMAND_GOOGLE_SA_KEY: serviceKey,
  };
}

export function createNotificationBridgeClient(env: StudentAgendaEnv): NotificationBridgeClient {
  return {
    async dispatchStudyReminder(payload: StudyReminderBridgePayload): Promise<StudyReminderBridgeDeliveryResult> {
      const secret = env.STUDY_REMINDER_INTERNAL_SECRET?.trim() ?? '';
      if (!env.NOTIFICATION_BRIDGE_OBJECT || !secret) {
        throw new Error('notification_bridge_unconfigured');
      }
      const stub = env.NOTIFICATION_BRIDGE_OBJECT.get(
        env.NOTIFICATION_BRIDGE_OBJECT.idFromName('firestore-bridge'),
      );
      const res = await stub.fetch(
        new Request('https://notification-bridge.internal/internal/study-reminder', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Study-Reminder-Secret': secret,
          },
          body: JSON.stringify(payload),
        }),
      );
      let body: Record<string, unknown> | null = null;
      try {
        const parsed = await res.json();
        body = isRecord(parsed) ? parsed : null;
      } catch {
        body = null;
      }
      const status = typeof body?.status === 'string' ? body.status : '';
      if (res.ok && status === 'created') return 'created';
      if (res.ok && status === 'replayed') return 'replayed';
      if (res.status === 409 || status === 'conflict') return 'conflict';
      if (res.status === 503 && status === 'restore_in_progress') return 'restore_in_progress';
      throw new Error(`notification_bridge_failed_${res.status}_${status || 'unknown'}`);
    },
  };
}

export function createFirebaseAgendaAdapters(
  env: StudentAgendaEnv,
  fetcher: typeof fetch = fetch,
): { rtdbSink: AgendaRtdbSink; authorityReader: AgendaAuthorityReader } {
  const tokenEnv = resolveServiceTokenEnv(env);

  if (!tokenEnv) {
    return {
      rtdbSink: {
        async isRestoreInProgress() {
          // Fail closed when credentials are missing so unconfigured instances never write unsafely.
          return true;
        },
        async readAgendaSnapshot() {
          return { supported: false, snapshot: null };
        },
        async mirrorAgenda() {
          throw new Error('rtdb_service_credentials_missing');
        },
      },
      authorityReader: {
        async getStudentAuthorization() {
          return { authorized: false, reason: 'not_found' };
        },
        async getHomeworkObligationState() {
          throw new Error('authority_credentials_missing');
        },
      },
    };
  }

  const base = tokenEnv.FIREBASE_DB_URL.replace(/\/$/u, '');
  const project = encodeURIComponent(tokenEnv.FIREBASE_PROJECT_ID);

  const getAuthHeader = async () => ({
    Authorization: `Bearer ${await getGoogleAccessToken(tokenEnv, fetcher, null)}`,
  });

  const readRtdb = async (pathWithQuery: string): Promise<unknown> => {
    const res = await fetcher(`${base}/${pathWithQuery}`, { headers: await getAuthHeader() });
    if (!res.ok) throw new Error(`rtdb_read_failed_${res.status}`);
    return res.json();
  };

  const rtdbSink: AgendaRtdbSink = {
    async isRestoreInProgress(): Promise<boolean> {
      try {
        const res = await fetcher(`${base}/system_flags/restore_in_progress.json`, {
          headers: await getAuthHeader(),
        });
        // Fail closed on non-OK HTTP response
        if (!res.ok) return true;
        return isRestoreFlagActive(await res.json());
      } catch {
        // Fail closed on network/OAuth failure
        return true;
      }
    },

    async readAgendaSnapshot(studentId: string): Promise<AgendaRtdbSnapshotResult> {
      const headers = await getAuthHeader();
      const res = await fetcher(`${base}/student_agenda/${encodeURIComponent(studentId)}.json`, {
        headers: { ...headers, 'X-Firebase-ETag': 'true' },
      });
      if (!res.ok) throw new Error(`rtdb_read_failed_${res.status}`);
      const data = await res.json();
      const etag = res.headers.get('ETag') ?? res.headers.get('etag') ?? (data === null ? 'null_etag' : null);
      return {
        supported: true,
        snapshot: isRecord(data) ? (data as unknown as RtdbAgendaProjection) : null,
        etag,
      };
    },

    async mirrorAgenda(
      studentId: string,
      projection: RtdbAgendaProjection | null,
      options?: AgendaRtdbMirrorOptions,
    ): Promise<void> {
      const headers = await getAuthHeader();
      const requestHeaders: Record<string, string> = {
        ...headers,
        'Content-Type': 'application/json',
      };
      if (options?.expectedEtag) {
        requestHeaders['If-Match'] = options.expectedEtag;
      }
      const res = await fetcher(`${base}/student_agenda/${encodeURIComponent(studentId)}.json`, {
        method: 'PUT',
        headers: requestHeaders,
        body: JSON.stringify(projection),
      });
      if (res.status === 412) {
        throw new Error('rtdb_mirror_precondition_failed');
      }
      if (!res.ok) {
        throw new Error(`rtdb_mirror_failed_${res.status}`);
      }
    },
  };

  const authorityReader: AgendaAuthorityReader = {
    async getStudentAuthorization(studentId: string): Promise<StudentAuthorizationState> {
      if (!SAFE_ID_PATTERN.test(studentId)) {
        return { authorized: false, reason: 'not_found' };
      }
      const userRaw = await readRtdb(`users/${encodeURIComponent(studentId)}.json`);
      if (!isRecord(userRaw)) {
        return { authorized: false, reason: 'not_found' };
      }
      if (userRaw.role !== 'student') {
        return { authorized: false, reason: 'not_student' };
      }
      if (userRaw.deletionRequested === true) {
        return { authorized: false, reason: 'deletion_requested' };
      }
      // Strict active allowlist per src/types/user.types.ts (status: 'active' | 'disabled', or omitted on legacy active profiles).
      // Rejects 'pending', 'disabled', 'blocked', 'suspended', 'inactive', 'deleted', or any non-active value.
      if (userRaw.status !== undefined && userRaw.status !== 'active') {
        return { authorized: false, reason: 'disabled' };
      }
      return { authorized: true };
    },

    async getHomeworkObligationState(
      studentId: string,
      homeworkId: string,
      nowMs = Date.now(),
    ): Promise<HomeworkObligationAuthorityState> {
      if (!SAFE_ID_PATTERN.test(studentId) || !SAFE_ID_PATTERN.test(homeworkId)) {
        return {
          exists: false,
          assigned: false,
          closed: false,
          archived: false,
          exempted: false,
          completed: false,
          effectiveDueAtMs: null,
        };
      }
      const headers = await getAuthHeader();
      return readHomeworkObligationFromFirestore(
        project,
        studentId,
        homeworkId,
        nowMs,
        headers,
        readRtdb,
        fetcher,
      );
    },
  };

  return { rtdbSink, authorityReader };
}

async function readHomeworkObligationFromFirestore(
  encodedProject: string,
  studentId: string,
  homeworkId: string,
  nowMs: number,
  headers: Record<string, string>,
  readRtdb: (pathWithQuery: string) => Promise<unknown>,
  fetcher: typeof fetch,
): Promise<HomeworkObligationAuthorityState> {
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodedProject}/databases/(default)/documents/homework_assignments/${encodeURIComponent(homeworkId)}`;
  const hwRes = await fetcher(docUrl, { headers });
  if (hwRes.status === 404) {
    return {
      exists: false,
      assigned: false,
      closed: false,
      archived: false,
      exempted: false,
      completed: false,
      effectiveDueAtMs: null,
    };
  }
  if (!hwRes.ok) {
    throw new Error(`homework_read_failed_${hwRes.status}`);
  }
  const hwDocRaw = await hwRes.json();
  const hwDoc = isRecord(hwDocRaw) ? hwDocRaw : null;
  const hw = decodeFirestoreFields(hwDoc?.fields);

  const archived = hw.archived === true;
  const closed = hw.status === 'closed' || hw.status === 'draft';
  const title = typeof hw.title === 'string'
    ? hw.title
    : typeof hw.materialTitle === 'string'
      ? hw.materialTitle
      : undefined;

  const overrides = isRecord(hw.studentOverrides) ? hw.studentOverrides : null;
  const studentOverride = overrides && isRecord(overrides[studentId])
    ? overrides[studentId] as Record<string, unknown>
    : null;
  const exempted = studentOverride?.exempted === true || studentOverride?.exempt === true;

  // Authoritative effective deadline matching src/services/homeworkManager.ts:getEffectiveHomeworkDueDate
  const scheduling = isRecord(hw.scheduling) ? hw.scheduling : null;
  const overrideDue = typeof studentOverride?.dueDate === 'number' && Number.isSafeInteger(studentOverride.dueDate)
    ? studentOverride.dueDate
    : null;
  const baseDue = typeof scheduling?.dueDate === 'number' && Number.isSafeInteger(scheduling.dueDate)
    ? scheduling.dueDate
    : null;
  const effectiveDueAtMs = overrideDue ?? baseDue;

  let assigned = false;
  const target = isRecord(hw.target) ? hw.target : null;
  if (target?.type === 'class' && typeof target.classId === 'string' && SAFE_ID_PATTERN.test(target.classId)) {
    const memberStatus = await readRtdb(
      `classes/${encodeURIComponent(target.classId)}/students/${encodeURIComponent(studentId)}/status.json`,
    );
    assigned = memberStatus === 'active';
  } else if (
    (target?.type === 'students' || target?.type === 'group')
    && Array.isArray(target.studentIds)
  ) {
    assigned = target.studentIds.includes(studentId);
  } else if (target?.type === 'course' && typeof target.courseId === 'string' && SAFE_ID_PATTERN.test(target.courseId)) {
    // Real schema from src/services/enrollmentManager.ts: flat course_enrollments/{enrollmentId} queried by studentId
    const queryPath = `course_enrollments.json?orderBy=${encodeURIComponent('"studentId"')}&equalTo=${encodeURIComponent(JSON.stringify(studentId))}`;
    const enrollmentsRaw = await readRtdb(queryPath);
    if (isRecord(enrollmentsRaw)) {
      for (const entry of Object.values(enrollmentsRaw)) {
        if (!isRecord(entry)) continue;
        if (entry.studentId !== studentId || entry.courseId !== target.courseId) continue;
        if (entry.status !== 'active') continue;
        const expiresAt = typeof entry.expiresAt === 'number' ? entry.expiresAt : 0;
        if (expiresAt > 0 && expiresAt <= nowMs) continue;
        assigned = true;
        break;
      }
    }
  }

  // Check if the student has already submitted or been graded for this homework.
  // FAIL CLOSED: non-OK responses (e.g. 503) MUST throw so we defer rather than falsely emit a reminder!
  const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodedProject}/databases/(default)/documents:runQuery`;
  const queryRes = await fetcher(queryUrl, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'homework_submissions' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'homeworkId' },
                  op: 'EQUAL',
                  value: { stringValue: homeworkId },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'studentId' },
                  op: 'EQUAL',
                  value: { stringValue: studentId },
                },
              },
            ],
          },
        },
        limit: 10,
      },
    }),
  });

  if (!queryRes.ok) {
    throw new Error(`homework_submissions_read_failed_${queryRes.status}`);
  }

  let completed = false;
  const rows = await queryRes.json();
  if (Array.isArray(rows)) {
    for (const entry of rows) {
      if (!isRecord(entry) || !isRecord(entry.document)) continue;
      const sub = decodeFirestoreFields((entry.document as Record<string, unknown>).fields);
      if (sub.status === 'submitted' || sub.status === 'graded') {
        completed = true;
        break;
      }
    }
  }

  return {
    exists: true,
    assigned,
    closed,
    archived,
    exempted,
    completed,
    effectiveDueAtMs,
    title,
  };
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function defaultEventIdGenerator(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `evt_${crypto.randomUUID().replace(/-/gu, '').slice(0, 16)}`;
  }
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function defaultRevisionTokenGenerator(version: number, nowMs: number): string {
  const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/gu, '').slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `rev_${version}_${nowMs}_${suffix}`;
}

export class StudentAgendaObject {
  private readonly ctx: StudentAgendaStateContextLike;
  private readonly env: StudentAgendaEnv;
  private readonly rtdbSink: AgendaRtdbSink;
  private readonly authorityReader: AgendaAuthorityReader;
  private readonly notificationBridge: NotificationBridgeClient;
  private readonly now: () => number;
  private readonly generateId: () => string;
  private readonly generateRevisionToken: (version: number, nowMs: number) => string;

  /** Explicit per-DO async mutex serializing all reads/mutations/alarms across external I/O awaits. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    ctx: StudentAgendaStateContextLike,
    env: StudentAgendaEnv,
    deps: StudentAgendaObjectDeps = {},
  ) {
    this.ctx = ctx;
    this.env = env;
    const defaultAdapters = createFirebaseAgendaAdapters(env, deps.fetcher ?? fetch);
    this.rtdbSink = deps.rtdbSink ?? defaultAdapters.rtdbSink;
    this.authorityReader = deps.authorityReader ?? defaultAdapters.authorityReader;
    this.notificationBridge = deps.notificationBridge ?? createNotificationBridgeClient(env);
    this.now = deps.now ?? (() => Date.now());
    this.generateId = deps.generateId ?? defaultEventIdGenerator;
    this.generateRevisionToken = deps.generateRevisionToken ?? defaultRevisionTokenGenerator;
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async loadBundle(): Promise<StoredAgendaBundle | null> {
    const stored = await this.ctx.storage.get<StoredAgendaBundle>(BUNDLE_STORAGE_KEY);
    return stored ?? null;
  }

  private async saveBundleAtomic(bundle: StoredAgendaBundle): Promise<void> {
    await this.ctx.storage.put(BUNDLE_STORAGE_KEY, bundle);
  }

  /**
   * Reconciles DO storage against RTDB snapshot using `_meta.mirrorRevisionToken`.
   * If RTDB was restored to a different/older backup snapshot, rehydrates DO state & re-arms alarms
   * instead of serving stale DO state or overwriting the restored RTDB snapshot.
   */
  private async loadReconciledBundle(
    studentId: string | undefined,
    nowMs: number,
  ): Promise<{
    bundle: StoredAgendaBundle | null;
    rehydratedFromRtdb: boolean;
    rtdbEtag: string | null;
    rtdbRevisionToken: string | null;
    rtdbSupported: boolean;
  }> {
    const existing = await this.loadBundle();
    const resolvedStudentId = studentId ?? existing?.state.studentId;
    if (!resolvedStudentId) {
      return {
        bundle: null,
        rehydratedFromRtdb: false,
        rtdbEtag: null,
        rtdbRevisionToken: null,
        rtdbSupported: false,
      };
    }

    const rtdbResult = await this.rtdbSink.readAgendaSnapshot(resolvedStudentId);
    const rtdbToken = rtdbResult.supported ? extractProjectionRevisionToken(rtdbResult.snapshot) : null;
    const rtdbEtag = rtdbResult.supported
      ? (rtdbResult.etag ?? (rtdbResult.snapshot === null ? 'null_etag' : null))
      : null;

    if (rtdbResult.supported) {
      const localToken = existing?.state.mirrorRevisionToken ?? null;

      if (rtdbResult.snapshot !== null && rtdbToken !== localToken) {
        const rehydratedState = rehydrateAgendaStateFromProjection(
          resolvedStudentId,
          rtdbResult.snapshot,
          nowMs,
        );
        const rehydratedArmed: Record<string, PendingStudyReminder> = {};
        for (const item of collectPendingStudyReminders(rehydratedState)) {
          rehydratedArmed[item.operationKey] = item;
        }
        const rehydratedBundle: StoredAgendaBundle = {
          state: rehydratedState,
          armedReminders: rehydratedArmed,
        };
        await this.saveBundleAtomic(rehydratedBundle);
        await this.syncNextAlarm(rehydratedState, rehydratedArmed);
        return {
          bundle: rehydratedBundle,
          rehydratedFromRtdb: true,
          rtdbEtag,
          rtdbRevisionToken: rtdbToken,
          rtdbSupported: true,
        };
      }

      if (rtdbResult.snapshot === null && localToken !== null) {
        // RTDB was restored to a backup predating this student's agenda
        const emptyState = createEmptyAgendaState(resolvedStudentId, nowMs);
        const emptyBundle: StoredAgendaBundle = {
          state: emptyState,
          armedReminders: {},
        };
        await this.saveBundleAtomic(emptyBundle);
        await this.syncNextAlarm(emptyState, {});
        return {
          bundle: emptyBundle,
          rehydratedFromRtdb: true,
          rtdbEtag: 'null_etag',
          rtdbRevisionToken: null,
          rtdbSupported: true,
        };
      }
    }

    if (existing) {
      return {
        bundle: existing,
        rehydratedFromRtdb: false,
        rtdbEtag,
        rtdbRevisionToken: rtdbToken,
        rtdbSupported: rtdbResult.supported,
      };
    }

    return {
      bundle: {
        state: createEmptyAgendaState(resolvedStudentId, nowMs),
        armedReminders: {},
      },
      rehydratedFromRtdb: false,
      rtdbEtag,
      rtdbRevisionToken: rtdbToken,
      rtdbSupported: rtdbResult.supported,
    };
  }

  /**
   * Atomic mutation commit:
   * 1. Check Restore Guard (fail-closed) BEFORE mutating anything.
   * 2. Re-verify RTDB snapshot token & ETag right before writing so a restore completed mid-mutation can never be overwritten.
   * 3. Write RTDB mirror FIRST (with `If-Match` when ETag available) — if mirroring fails, DO storage remains untouched.
   * 4. Commit single combined DO storage bundle (`agenda_bundle_v1`).
   * 5. Always update DO alarm; if `setAlarm` fails, roll back BOTH DO storage AND RTDB mirror so retry succeeds cleanly (`201`, never `409`).
   */
  private async commitMutationAtomic(
    previousBundle: StoredAgendaBundle | null,
    nextState: StudentAgendaState,
    armedReminders: Record<string, PendingStudyReminder>,
    expectedRtdb?: { supported: boolean; etag: string | null; revisionToken: string | null },
  ): Promise<{ ok: true; state: StudentAgendaState; nextAlarmAtMs: number | null } | { ok: false; response: Response }> {
    if (await this.rtdbSink.isRestoreInProgress()) {
      return {
        ok: false,
        response: jsonResponse(503, {
          code: 'RESTORE_IN_PROGRESS',
          message: 'Agenda writes are temporarily paused while a database restore is in progress.',
        }),
      };
    }

    let writeEtag = expectedRtdb?.etag ?? null;
    if (expectedRtdb?.supported) {
      try {
        const latestRtdb = await this.rtdbSink.readAgendaSnapshot(nextState.studentId);
        if (latestRtdb.supported) {
          const latestToken = extractProjectionRevisionToken(latestRtdb.snapshot);
          const latestEtag = latestRtdb.etag ?? (latestRtdb.snapshot === null ? 'null_etag' : null);
          const tokenChanged = latestToken !== expectedRtdb.revisionToken;
          const etagChanged = Boolean(expectedRtdb.etag && latestEtag && latestEtag !== expectedRtdb.etag);
          if (tokenChanged || etagChanged) {
            // A database restore or external authority change happened after our initial read: rehydrate & abort without overwriting!
            await this.loadReconciledBundle(nextState.studentId, this.now());
            return {
              ok: false,
              response: jsonResponse(409, {
                code: 'RESTORE_CONFLICT',
                message: 'Agenda state changed during a database restore. State has been refreshed; please retry.',
              }),
            };
          }
          writeEtag = latestEtag ?? writeEtag;
        }
      } catch {
        return {
          ok: false,
          response: jsonResponse(503, {
            code: 'RTDB_MIRROR_FAILED',
            message: 'Unable to verify agenda state before saving. No changes were committed; please retry.',
          }),
        };
      }
    }

    const mirrorRevisionToken = this.generateRevisionToken(nextState.version, nextState.updatedAtMs);
    const committedState: StudentAgendaState = {
      ...nextState,
      mirrorRevisionToken,
    };

    const currentPending = collectPendingStudyReminders(committedState);
    const mergedArmed: Record<string, PendingStudyReminder> = { ...armedReminders };
    for (const item of currentPending) {
      mergedArmed[item.operationKey] = item;
    }

    // Mirror to RTDB FIRST (conditionally when ETag available) so a mirror failure or restore race leaves DO storage clean!
    try {
      await this.rtdbSink.mirrorAgenda(
        committedState.studentId,
        buildRtdbAgendaProjection(committedState),
        writeEtag ? { expectedEtag: writeEtag } : undefined,
      );
    } catch (error) {
      const isPrecondition = error instanceof Error && error.message === 'rtdb_mirror_precondition_failed';
      if (isPrecondition) {
        try {
          await this.loadReconciledBundle(nextState.studentId, this.now());
        } catch {
          // Best-effort rehydrate on precondition mismatch
        }
        return {
          ok: false,
          response: jsonResponse(409, {
            code: 'RESTORE_CONFLICT',
            message: 'Agenda state changed concurrently during a restore. Please refresh and retry.',
          }),
        };
      }
      return {
        ok: false,
        response: jsonResponse(503, {
          code: 'RTDB_MIRROR_FAILED',
          message: 'Unable to mirror agenda state. No changes were committed; please retry.',
        }),
      };
    }

    const nextBundle: StoredAgendaBundle = {
      state: committedState,
      armedReminders: mergedArmed,
    };

    await this.saveBundleAtomic(nextBundle);

    try {
      const nextAlarmAtMs = await this.syncNextAlarm(committedState, mergedArmed);
      return { ok: true, state: committedState, nextAlarmAtMs };
    } catch {
      // Roll back BOTH DO bundle AND RTDB mirror ONLY if RTDB still holds our uncommitted mirror revision
      // (never overwrite a backup restore that completed between mirror write and rollback!)
      if (previousBundle) {
        await this.saveBundleAtomic(previousBundle);
      }
      const previousProjection =
        previousBundle && previousBundle.state.version > 0 && previousBundle.state.mirrorRevisionToken
          ? buildRtdbAgendaProjection(previousBundle.state)
          : null;
      try {
        const restoring = await this.rtdbSink.isRestoreInProgress();
        if (!restoring) {
          const latest = await this.rtdbSink.readAgendaSnapshot(committedState.studentId);
          const latestToken = latest.supported ? extractProjectionRevisionToken(latest.snapshot) : null;
          if (!latest.supported || latestToken === committedState.mirrorRevisionToken) {
            await this.rtdbSink.mirrorAgenda(
              committedState.studentId,
              previousProjection,
              latest.etag ? { expectedEtag: latest.etag } : undefined,
            );
          } else {
            // A restore already replaced RTDB — rehydrate DO cleanly from restored RTDB snapshot
            await this.loadReconciledBundle(committedState.studentId, this.now());
          }
        }
      } catch {
        // Best-effort conditional RTDB rollback; DO storage is already reverted
      }
      return {
        ok: false,
        response: jsonResponse(503, {
          code: 'ALARM_SCHEDULE_FAILED',
          message: 'Unable to schedule study reminder alarm. Mutation rolled back; please retry.',
        }),
      };
    }
  }

  private async syncNextAlarm(
    state: StudentAgendaState,
    armedReminders: Record<string, PendingStudyReminder>,
    excludeDueAtOrBeforeMs?: number,
  ): Promise<number | null> {
    let earliest: number | null = null;
    for (const item of collectPendingStudyReminders(state)) {
      if (excludeDueAtOrBeforeMs !== undefined && item.scheduledFireAtMs <= excludeDueAtOrBeforeMs) continue;
      if (earliest === null || item.scheduledFireAtMs < earliest) {
        earliest = item.scheduledFireAtMs;
      }
    }
    for (const [opKey, item] of Object.entries(armedReminders)) {
      if (state.reminderLedger[opKey]) continue;
      if (excludeDueAtOrBeforeMs !== undefined && item.scheduledFireAtMs <= excludeDueAtOrBeforeMs) continue;
      if (earliest === null || item.scheduledFireAtMs < earliest) {
        earliest = item.scheduledFireAtMs;
      }
    }

    if (earliest !== null) {
      await this.ctx.storage.setAlarm(earliest);
    } else if (typeof this.ctx.storage.deleteAlarm === 'function') {
      await this.ctx.storage.deleteAlarm();
    }
    return earliest;
  }

  async alarm(): Promise<void> {
    // Capture clock strictly inside the serialized turn (never before entering queue)
    await this.dispatchDueReminders();
  }

  async dispatchDueReminders(explicitNowMs?: number): Promise<DispatchDueRemindersResult> {
    return this.serialize(async () => {
      const nowMs = explicitNowMs ?? this.now();

      // Rule 11 Restore Guard (fail-closed): defer before reading/mutating if restore is active
      if (await this.rtdbSink.isRestoreInProgress()) {
        const retryAtMs = nowMs + 60_000;
        await this.ctx.storage.setAlarm(retryAtMs);
        return {
          processed: 0,
          sent: 0,
          replayed: 0,
          suppressed: 0,
          deferred: 0,
          deferredByRestore: true,
          rehydratedFromRtdb: false,
          nextAlarmAtMs: retryAtMs,
          details: [],
        };
      }

      let reconciled: { bundle: StoredAgendaBundle | null; rehydratedFromRtdb: boolean };
      try {
        reconciled = await this.loadReconciledBundle(undefined, nowMs);
      } catch {
        const retryAtMs = nowMs + 60_000;
        await this.ctx.storage.setAlarm(retryAtMs);
        return {
          processed: 0,
          sent: 0,
          replayed: 0,
          suppressed: 0,
          deferred: 1,
          deferredByRestore: false,
          rehydratedFromRtdb: false,
          nextAlarmAtMs: retryAtMs,
          details: [],
        };
      }

      const bundle = reconciled.bundle;
      if (!bundle || !bundle.state.studentId) {
        return {
          processed: 0,
          sent: 0,
          replayed: 0,
          suppressed: 0,
          deferred: 0,
          deferredByRestore: false,
          rehydratedFromRtdb: reconciled.rehydratedFromRtdb,
          nextAlarmAtMs: null,
          details: [],
        };
      }

      const state = bundle.state;
      const armedReminders = bundle.armedReminders;
      const currentPending = collectPendingStudyReminders(state);
      const candidates = new Map<string, PendingStudyReminder>();
      for (const [opKey, rem] of Object.entries(armedReminders)) {
        if (!state.reminderLedger[opKey]) candidates.set(opKey, rem);
      }
      for (const rem of currentPending) {
        if (!state.reminderLedger[rem.operationKey]) candidates.set(rem.operationKey, rem);
      }

      const due = [...candidates.values()]
        .filter((item) => item.scheduledFireAtMs <= nowMs)
        .sort((a, b) => a.scheduledFireAtMs - b.scheduledFireAtMs || a.operationKey.localeCompare(b.operationKey));

      if (due.length === 0) {
        const nextAlarmAtMs = await this.syncNextAlarm(state, armedReminders);
        return {
          processed: 0,
          sent: 0,
          replayed: 0,
          suppressed: 0,
          deferred: 0,
          deferredByRestore: false,
          rehydratedFromRtdb: reconciled.rehydratedFromRtdb,
          nextAlarmAtMs,
          details: [],
        };
      }

      let authState: StudentAuthorizationState;
      try {
        authState = await this.authorityReader.getStudentAuthorization(state.studentId);
      } catch {
        // Fail closed on authority read outage: defer and retry later
        const retryAtMs = (explicitNowMs ?? this.now()) + 60_000;
        await this.ctx.storage.setAlarm(retryAtMs);
        return {
          processed: 0,
          sent: 0,
          replayed: 0,
          suppressed: 0,
          deferred: due.length,
          deferredByRestore: false,
          rehydratedFromRtdb: reconciled.rehydratedFromRtdb,
          nextAlarmAtMs: retryAtMs,
          details: due.map((item) => ({
            operationKey: item.operationKey,
            targetKind: item.targetKind,
            targetId: item.targetId,
            outcome: 'deferred',
            status: 'deferred',
            reason: 'student_authority_unavailable',
          })),
        };
      }

      const nextLedger: Record<string, ReminderLedgerEntry> = { ...state.reminderLedger };
      const nextObligations = { ...state.obligationReminders };
      const nextArmed = { ...armedReminders };
      const details: DispatchDueRemindersDetail[] = [];
      let sent = 0;
      let replayed = 0;
      let suppressed = 0;
      let deferred = 0;
      let hitRestoreInBridge = false;

      const recordSuppression = (
        item: PendingStudyReminder,
        status: Exclude<ReminderLedgerStatus, 'sent'>,
        reason: string,
        atMs: number,
      ) => {
        nextLedger[item.operationKey] = {
          operationKey: item.operationKey,
          targetKind: item.targetKind,
          targetId: item.targetId,
          occurrenceKey: item.occurrenceKey,
          scheduledFireAtMs: item.scheduledFireAtMs,
          status,
          processedAtMs: atMs,
          reason,
        };
        delete nextArmed[item.operationKey];
        if (
          item.targetKind === 'academic_obligation'
          && nextObligations[item.targetId]?.operationKey === item.operationKey
        ) {
          nextObligations[item.targetId] = {
            ...nextObligations[item.targetId],
            status: 'suppressed',
            suppressedReason: reason,
            updatedAtMs: atMs,
          };
        }
        suppressed += 1;
        details.push({
          operationKey: item.operationKey,
          targetKind: item.targetKind,
          targetId: item.targetId,
          outcome: 'suppressed',
          status,
          reason,
        });
      };

      for (const item of due) {
        const checkNowMs = explicitNowMs ?? this.now();

        // 1. Recipient authorization check
        if (!authState.authorized) {
          recordSuppression(item, 'suppressed_unauthorized', authState.reason ?? 'recipient_unauthorized', checkNowMs);
          continue;
        }

        // 2. Staleness grace window check (evaluated against live serialized clock!)
        if (checkNowMs - item.scheduledFireAtMs > REMINDER_STALE_GRACE_MS) {
          recordSuppression(item, 'suppressed_stale', 'past_grace_window', checkNowMs);
          continue;
        }

        // 3. Target-specific authoritative suppression checks
        let titleToRender = item.title;

        if (item.targetKind === 'personal_event') {
          const occ = state.occurrences[item.occurrenceKey];
          if (!occ || occ.canceled || occ.eventId !== item.targetId) {
            recordSuppression(item, 'suppressed_canceled', 'event_canceled_or_deleted', checkNowMs);
            continue;
          }
          if (occ.status === 'done' || occ.status === 'skipped') {
            recordSuppression(item, 'suppressed_completed', `occurrence_${occ.status}`, checkNowMs);
            continue;
          }
          if (occ.reminderLeadMinutes === null) {
            recordSuppression(item, 'suppressed_canceled', 'reminder_disabled', checkNowMs);
            continue;
          }
          if (occ.startAtMs !== item.expectedTargetAtMs || occ.reminderLeadMinutes !== item.leadMinutes) {
            recordSuppression(item, 'suppressed_rescheduled', 'event_rescheduled', checkNowMs);
            continue;
          }
          titleToRender = occ.title;
        } else {
          const rem = state.obligationReminders[item.targetId];
          if (!rem || !rem.enabled || rem.status === 'disabled') {
            recordSuppression(item, 'suppressed_canceled', 'obligation_reminder_disabled', checkNowMs);
            continue;
          }
          if (rem.operationKey !== item.operationKey || rem.dueAtMs !== item.expectedTargetAtMs) {
            recordSuppression(item, 'suppressed_rescheduled', 'obligation_reminder_updated', checkNowMs);
            continue;
          }

          let hwAuthority: HomeworkObligationAuthorityState;
          try {
            hwAuthority = await this.authorityReader.getHomeworkObligationState(
              state.studentId,
              item.targetId,
              checkNowMs,
            );
          } catch {
            // FAIL CLOSED: never emit when Firestore/RTDB homework check returns 503/fails!
            deferred += 1;
            details.push({
              operationKey: item.operationKey,
              targetKind: item.targetKind,
              targetId: item.targetId,
              outcome: 'deferred',
              status: 'deferred',
              reason: 'homework_authority_unavailable',
            });
            continue;
          }

          if (!hwAuthority.exists || !hwAuthority.assigned) {
            recordSuppression(item, 'suppressed_unauthorized', 'homework_not_assigned', checkNowMs);
            continue;
          }
          if (hwAuthority.archived || hwAuthority.closed) {
            recordSuppression(item, 'suppressed_closed', 'homework_closed_or_archived', checkNowMs);
            continue;
          }
          if (hwAuthority.exempted) {
            recordSuppression(item, 'suppressed_completed', 'homework_exempted', checkNowMs);
            continue;
          }
          if (hwAuthority.completed) {
            recordSuppression(item, 'suppressed_completed', 'homework_already_submitted', checkNowMs);
            continue;
          }
          // Authoritative effective deadline check (catches teacher deadline extensions/changes or student overrides)
          if (
            hwAuthority.effectiveDueAtMs !== undefined
            && hwAuthority.effectiveDueAtMs !== item.expectedTargetAtMs
          ) {
            recordSuppression(item, 'suppressed_rescheduled', 'homework_deadline_changed', checkNowMs);
            continue;
          }
          titleToRender = hwAuthority.title || rem.title;
        }

        // 4. Deterministic notification ID & dispatch through shared NotificationBridgeObject producer (OQ 2)
        const notificationId = await deriveStudyReminderNotificationId(item.operationKey);
        let delivery: StudyReminderBridgeDeliveryResult;
        try {
          delivery = await this.notificationBridge.dispatchStudyReminder({
            studentId: state.studentId,
            notificationId,
            targetKind: item.targetKind,
            targetId: item.targetId,
            title: titleToRender,
            fallbackTitle: item.title,
            leadMinutes: item.leadMinutes,
            scheduledFireAtMs: item.scheduledFireAtMs,
          });
        } catch {
          deferred += 1;
          details.push({
            operationKey: item.operationKey,
            targetKind: item.targetKind,
            targetId: item.targetId,
            outcome: 'deferred',
            status: 'deferred',
            reason: 'notification_bridge_unavailable',
          });
          continue;
        }

        if (delivery === 'restore_in_progress') {
          hitRestoreInBridge = true;
          deferred += 1;
          details.push({
            operationKey: item.operationKey,
            targetKind: item.targetKind,
            targetId: item.targetId,
            outcome: 'deferred',
            status: 'deferred',
            reason: 'restore_in_progress',
          });
          continue;
        }

        if (delivery === 'conflict') {
          recordSuppression(item, 'suppressed_notice_invalid', 'notification_id_conflict', checkNowMs);
          continue;
        }

        nextLedger[item.operationKey] = {
          operationKey: item.operationKey,
          targetKind: item.targetKind,
          targetId: item.targetId,
          occurrenceKey: item.occurrenceKey,
          scheduledFireAtMs: item.scheduledFireAtMs,
          status: 'sent',
          notificationId,
          processedAtMs: checkNowMs,
        };
        delete nextArmed[item.operationKey];

        if (
          item.targetKind === 'academic_obligation'
          && nextObligations[item.targetId]?.operationKey === item.operationKey
        ) {
          nextObligations[item.targetId] = {
            ...nextObligations[item.targetId],
            status: 'sent',
            deliveredAtMs: checkNowMs,
            updatedAtMs: checkNowMs,
          };
        }

        if (delivery === 'created') {
          sent += 1;
        } else {
          replayed += 1;
        }
        details.push({
          operationKey: item.operationKey,
          targetKind: item.targetKind,
          targetId: item.targetId,
          outcome: delivery === 'created' ? 'sent' : 'replayed',
          status: 'sent',
          notificationId,
        });
      }

      const finalNowMs = explicitNowMs ?? this.now();
      const obligationTouched = details.some(
        (d) => d.targetKind === 'academic_obligation' && d.outcome !== 'deferred',
      );
      const nextRevisionToken = obligationTouched
        ? this.generateRevisionToken(state.version, finalNowMs)
        : state.mirrorRevisionToken;

      const nextState: StudentAgendaState = {
        ...state,
        ...(nextRevisionToken ? { mirrorRevisionToken: nextRevisionToken } : {}),
        obligationReminders: nextObligations,
        reminderLedger: nextLedger,
        updatedAtMs: finalNowMs,
      };

      // Mirror updated obligation reminder statuses to RTDB ONLY if no restore occurred mid-dispatch
      if (obligationTouched && !hitRestoreInBridge) {
        try {
          const restoringNow = await this.rtdbSink.isRestoreInProgress();
          if (restoringNow) {
            hitRestoreInBridge = true;
            nextState.mirrorRevisionToken = state.mirrorRevisionToken;
          } else {
            let expectedEtag = reconciled.rtdbEtag;
            let restoreChangedSnapshot = false;
            if (reconciled.rtdbSupported) {
              const latest = await this.rtdbSink.readAgendaSnapshot(nextState.studentId);
              if (latest.supported) {
                const latestToken = extractProjectionRevisionToken(latest.snapshot);
                const latestEtag = latest.etag ?? (latest.snapshot === null ? 'null_etag' : null);
                if (
                  latestToken !== reconciled.rtdbRevisionToken
                  || Boolean(reconciled.rtdbEtag && latestEtag && latestEtag !== reconciled.rtdbEtag)
                ) {
                  restoreChangedSnapshot = true;
                } else {
                  expectedEtag = latestEtag ?? expectedEtag;
                }
              }
            }
            if (restoreChangedSnapshot) {
              nextState.mirrorRevisionToken = state.mirrorRevisionToken;
            } else {
              await this.rtdbSink.mirrorAgenda(
                nextState.studentId,
                buildRtdbAgendaProjection(nextState),
                expectedEtag ? { expectedEtag } : undefined,
              );
            }
          }
        } catch {
          // Keep DO ledger committed (prevents duplicate notifications) and preserve previous revision token if mirror failed
          nextState.mirrorRevisionToken = state.mirrorRevisionToken;
        }
      }

      await this.saveBundleAtomic({ state: nextState, armedReminders: nextArmed });

      let nextAlarmAtMs: number | null;
      if (deferred > 0) {
        const retryAtMs = finalNowMs + 60_000;
        const futureEarliest = await this.syncNextAlarm(nextState, nextArmed, finalNowMs);
        nextAlarmAtMs = futureEarliest !== null ? Math.min(futureEarliest, retryAtMs) : retryAtMs;
        await this.ctx.storage.setAlarm(nextAlarmAtMs);
      } else {
        nextAlarmAtMs = await this.syncNextAlarm(nextState, nextArmed);
      }

      return {
        processed: details.length,
        sent,
        replayed,
        suppressed,
        deferred,
        deferredByRestore: hitRestoreInBridge,
        rehydratedFromRtdb: reconciled.rehydratedFromRtdb,
        nextAlarmAtMs,
        details,
      };
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const studentId = request.headers.get('X-Agenda-Student-Id')?.trim() ?? '';
    if (!SAFE_ID_PATTERN.test(studentId)) {
      return jsonResponse(401, { code: 'UNAUTHENTICATED', message: 'Missing trusted student identity.' });
    }

    const pathname = url.pathname;

    // GET /agenda
    if (request.method === 'GET' && pathname === '/agenda') {
      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const state = reconciled.bundle!.state;
        const events = Object.values(state.events)
          .filter((e) => !e.canceled)
          .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.startMinute - b.startMinute);
        const occurrences = Object.values(state.occurrences)
          .filter((o) => !o.canceled)
          .sort((a, b) => a.startAtMs - b.startAtMs);
        const obligationReminders = Object.values(state.obligationReminders)
          .sort((a, b) => a.dueAtMs - b.dueAtMs || a.homeworkId.localeCompare(b.homeworkId));

        return jsonResponse(200, {
          studentId: state.studentId,
          events,
          occurrences,
          obligationReminders,
          reminderPreferences: state.reminderPreferences,
          version: state.version,
          updatedAtMs: state.updatedAtMs,
        });
      });
    }

    // POST /agenda/events
    if (request.method === 'POST' && pathname === '/agenda/events') {
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;

      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const prevBundle = reconciled.bundle!;
        const result = createPersonalEvent(prevBundle.state, body.data as never, {
          nowMs,
          eventId: this.generateId(),
        });
        if (!result.ok) {
          return jsonResponse(result.httpStatus, {
            code: result.code,
            message: result.message,
            ...(result.conflict ? { conflict: result.conflict } : {}),
          });
        }
        const commit = await this.commitMutationAtomic(prevBundle, result.nextState, prevBundle.armedReminders, {
          supported: reconciled.rtdbSupported,
          etag: reconciled.rtdbEtag,
          revisionToken: reconciled.rtdbRevisionToken,
        });
        if (!commit.ok) return commit.response;
        return jsonResponse(201, {
          event: result.event,
          occurrences: result.occurrences,
          version: commit.state.version,
        });
      });
    }

    // PATCH /agenda/events/:eventId
    const eventMatch = /^\/agenda\/events\/([^/]+)$/u.exec(pathname);
    if (eventMatch && request.method === 'PATCH') {
      const eventId = decodeURIComponent(eventMatch[1]);
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;

      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const prevBundle = reconciled.bundle!;
        const result = updatePersonalEvent(prevBundle.state, eventId, body.data as never, { nowMs });
        if (!result.ok) {
          return jsonResponse(result.httpStatus, {
            code: result.code,
            message: result.message,
            ...(result.conflict ? { conflict: result.conflict } : {}),
          });
        }
        const commit = await this.commitMutationAtomic(prevBundle, result.nextState, prevBundle.armedReminders, {
          supported: reconciled.rtdbSupported,
          etag: reconciled.rtdbEtag,
          revisionToken: reconciled.rtdbRevisionToken,
        });
        if (!commit.ok) return commit.response;
        return jsonResponse(200, {
          event: result.event,
          occurrences: result.occurrences,
          unaffectedPastCount: result.unaffectedPastCount,
          version: commit.state.version,
        });
      });
    }

    // DELETE /agenda/events/:eventId
    if (eventMatch && request.method === 'DELETE') {
      const eventId = decodeURIComponent(eventMatch[1]);
      const parsedBody = await parseOptionalJsonBody(request);
      if (!parsedBody.ok) return parsedBody.response;
      const deleteInput = {
        scope: parsedBody.data.scope ?? url.searchParams.get('scope') ?? undefined,
        occurrenceId: parsedBody.data.occurrenceId ?? url.searchParams.get('occurrenceId') ?? undefined,
        occurrenceDate: parsedBody.data.occurrenceDate ?? url.searchParams.get('occurrenceDate') ?? undefined,
      };

      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const prevBundle = reconciled.bundle!;
        const result = deletePersonalEvent(prevBundle.state, eventId, deleteInput, { nowMs });
        if (!result.ok) {
          return jsonResponse(result.httpStatus, {
            code: result.code,
            message: result.message,
          });
        }
        const commit = await this.commitMutationAtomic(prevBundle, result.nextState, prevBundle.armedReminders, {
          supported: reconciled.rtdbSupported,
          etag: reconciled.rtdbEtag,
          revisionToken: reconciled.rtdbRevisionToken,
        });
        if (!commit.ok) return commit.response;
        return jsonResponse(200, {
          deletedOccurrenceIds: result.deletedOccurrenceIds,
          preservedPastCount: result.preservedPastCount,
          eventDeleted: result.eventDeleted,
          version: commit.state.version,
        });
      });
    }

    // PATCH /agenda/occurrences/:occurrenceId/status
    const occStatusMatch = /^\/agenda\/occurrences\/([^/]+)\/status$/u.exec(pathname);
    if (occStatusMatch && request.method === 'PATCH') {
      const occurrenceId = decodeURIComponent(occStatusMatch[1]);
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;

      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const prevBundle = reconciled.bundle!;
        const result = updateOccurrencePlanningStatus(prevBundle.state, occurrenceId, body.data.status, { nowMs });
        if (!result.ok) {
          return jsonResponse(result.httpStatus, {
            code: result.code,
            message: result.message,
          });
        }
        const commit = await this.commitMutationAtomic(prevBundle, result.nextState, prevBundle.armedReminders, {
          supported: reconciled.rtdbSupported,
          etag: reconciled.rtdbEtag,
          revisionToken: reconciled.rtdbRevisionToken,
        });
        if (!commit.ok) return commit.response;
        return jsonResponse(200, {
          occurrence: result.occurrence,
          version: commit.state.version,
        });
      });
    }

    // PUT /agenda/obligation-reminders/:homeworkId
    const obligationMatch = /^\/agenda\/obligation-reminders\/([^/]+)$/u.exec(pathname);
    if (obligationMatch && request.method === 'PUT') {
      const homeworkId = decodeURIComponent(obligationMatch[1]);
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;

      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const prevBundle = reconciled.bundle!;
        const result = upsertObligationReminder(prevBundle.state, homeworkId, body.data as never, { nowMs });
        if (!result.ok) {
          return jsonResponse(result.httpStatus, {
            code: result.code,
            message: result.message,
          });
        }
        const commit = await this.commitMutationAtomic(prevBundle, result.nextState, prevBundle.armedReminders, {
          supported: reconciled.rtdbSupported,
          etag: reconciled.rtdbEtag,
          revisionToken: reconciled.rtdbRevisionToken,
        });
        if (!commit.ok) return commit.response;
        return jsonResponse(200, {
          obligationReminder: result.obligationReminder,
          version: commit.state.version,
        });
      });
    }

    // PUT /agenda/preferences
    if (request.method === 'PUT' && pathname === '/agenda/preferences') {
      const body = await parseJsonBody(request);
      if (!body.ok) return body.response;

      return this.serialize(async () => {
        const nowMs = this.now();
        let reconciled: Awaited<ReturnType<StudentAgendaObject['loadReconciledBundle']>>;
        try {
          reconciled = await this.loadReconciledBundle(studentId, nowMs);
        } catch {
          return jsonResponse(503, { code: 'AGENDA_READ_FAILED', message: 'Unable to reconcile agenda state.' });
        }
        const prevBundle = reconciled.bundle!;
        const result = updateReminderPreferences(prevBundle.state, body.data as never, { nowMs });
        if (!result.ok) {
          return jsonResponse(result.httpStatus, {
            code: result.code,
            message: result.message,
          });
        }
        const commit = await this.commitMutationAtomic(prevBundle, result.nextState, prevBundle.armedReminders, {
          supported: reconciled.rtdbSupported,
          etag: reconciled.rtdbEtag,
          revisionToken: reconciled.rtdbRevisionToken,
        });
        if (!commit.ok) return commit.response;
        return jsonResponse(200, {
          reminderPreferences: result.reminderPreferences,
          version: commit.state.version,
        });
      });
    }

    // POST /agenda/internal/dispatch-due (QA/test deterministic alarm flush)
    if (request.method === 'POST' && pathname === '/agenda/internal/dispatch-due') {
      if (this.env.AGENDA_ALLOW_INTERNAL_DISPATCH !== 'true') {
        return jsonResponse(403, {
          code: 'DISPATCH_DISABLED',
          message: 'Internal dispatch trigger is disabled in this environment.',
        });
      }
      const parsedBody = await parseOptionalJsonBody(request);
      if (!parsedBody.ok) return parsedBody.response;
      let explicitNowMs: number | undefined;
      if (parsedBody.data.nowMs !== undefined) {
        if (this.env.AGENDA_ALLOW_TEST_CLOCK !== 'true') {
          return jsonResponse(403, {
            code: 'TEST_CLOCK_DISABLED',
            message: 'Test clock override is disabled in this environment.',
          });
        }
        if (
          typeof parsedBody.data.nowMs !== 'number'
          || !Number.isSafeInteger(parsedBody.data.nowMs)
          || parsedBody.data.nowMs <= 0
        ) {
          return jsonResponse(400, { code: 'INVALID_NOW_MS', message: 'nowMs must be a positive integer.' });
        }
        explicitNowMs = parsedBody.data.nowMs;
      }

      const dispatchResult = await this.dispatchDueReminders(explicitNowMs);
      return jsonResponse(200, dispatchResult as unknown as Record<string, unknown>);
    }

    return jsonResponse(404, { code: 'NOT_FOUND', message: 'Unknown agenda endpoint.' });
  }
}

async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: Response }> {
  try {
    const raw = await request.text();
    if (!raw.trim()) {
      return {
        ok: false,
        response: jsonResponse(400, { code: 'INVALID_JSON', message: 'JSON request body is required.' }),
      };
    }
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return {
        ok: false,
        response: jsonResponse(400, { code: 'INVALID_JSON', message: 'Request body must be a JSON object.' }),
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: jsonResponse(400, { code: 'INVALID_JSON', message: 'Malformed JSON body.' }),
    };
  }
}

async function parseOptionalJsonBody(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: Response }> {
  try {
    const raw = await request.text();
    if (!raw.trim()) return { ok: true, data: {} };
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return {
        ok: false,
        response: jsonResponse(400, { code: 'INVALID_JSON', message: 'Request body must be a JSON object.' }),
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: jsonResponse(400, { code: 'INVALID_JSON', message: 'Malformed JSON body.' }),
    };
  }
}

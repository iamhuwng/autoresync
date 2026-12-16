import { describe, expect, it, vi } from 'vitest';
import { buildRoute } from '../../src/constants/routes.ts';
import {
  buildCanonicalNotification,
  isCompatibleNotificationReplay,
  NOTIFICATION_MAX_BYTES,
  SAFE_ID_PATTERN,
  utf8ByteLength,
  type CanonicalNotificationRecord,
} from '../../src/services/notificationTemplates.ts';
import { createNotificationFirestoreBridge } from '../notification-firestore-bridge.ts';
import {
  AGENDA_TIME_ZONE,
  buildStudyReminderOperationKey,
  deriveStudyReminderNotificationId,
  localDateTimeToUtcMs,
  REMINDER_STALE_GRACE_MS,
  type RtdbAgendaProjection,
} from '../student-agenda-engine.ts';
import {
  createFirebaseAgendaAdapters,
  createNotificationBridgeClient,
  isRestoreFlagActive,
  StudentAgendaObject,
  type AgendaAuthorityReader,
  type AgendaRtdbSink,
  type HomeworkObligationAuthorityState,
  type NotificationBridgeClient,
  type StudentAgendaEnv,
  type StudentAgendaStateContextLike,
  type StudentAuthorizationState,
  type StudyReminderBridgeDeliveryResult,
  type StudyReminderBridgePayload,
} from '../student-agenda-object.ts';
import { createStudentAgendaWorker } from '../student-agenda-worker.ts';

type StudentAgendaStorageLike = StudentAgendaStateContextLike['storage'];

class MemoryDoStorage implements StudentAgendaStorageLike {
  readonly kv = new Map<string, unknown>();
  alarmAtMs: number | null = null;
  readonly alarmHistory: Array<number | null> = [];
  failNextSetAlarm = false;

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const val = this.kv.get(key);
    return val === undefined ? undefined : structuredClone(val) as T;
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    this.kv.set(key, structuredClone(value));
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    if (this.failNextSetAlarm) {
      this.failNextSetAlarm = false;
      throw new Error('simulated_alarm_failure');
    }
    const ms = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
    this.alarmAtMs = ms;
    this.alarmHistory.push(ms);
  }

  async getAlarm(): Promise<number | null> {
    return this.alarmAtMs;
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAtMs = null;
    this.alarmHistory.push(null);
  }
}

class MemoryRtdbSink implements AgendaRtdbSink {
  restoreFlag: unknown = false;
  mirrorDelayMs = 0;
  failNextMirror = false;
  readonly mirroredAgendas = new Map<string, RtdbAgendaProjection | null>();
  readonly etags = new Map<string, string>();
  etagSeq = 0;
  mirrorCallCount = 0;
  onBeforeMirror?: () => void;

  setSnapshotExternally(studentId: string, projection: RtdbAgendaProjection | null): void {
    this.mirroredAgendas.set(studentId, projection ? structuredClone(projection) : null);
    this.etagSeq += 1;
    this.etags.set(studentId, projection ? `etag_${this.etagSeq}` : 'null_etag');
  }

  async isRestoreInProgress(): Promise<boolean> {
    return isRestoreFlagActive(this.restoreFlag);
  }

  async readAgendaSnapshot(studentId: string): Promise<{ supported: boolean; snapshot: RtdbAgendaProjection | null; etag: string }> {
    const existing = this.mirroredAgendas.get(studentId) ?? null;
    const etag = this.etags.get(studentId) ?? (existing ? 'etag_0' : 'null_etag');
    return {
      supported: true,
      snapshot: existing ? structuredClone(existing) : null,
      etag,
    };
  }

  async mirrorAgenda(
    studentId: string,
    projection: RtdbAgendaProjection | null,
    options?: { expectedEtag?: string | null },
  ): Promise<void> {
    this.mirrorCallCount += 1;
    if (this.onBeforeMirror) {
      const hook = this.onBeforeMirror;
      this.onBeforeMirror = undefined;
      hook();
    }
    if (this.mirrorDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.mirrorDelayMs));
    }
    if (this.failNextMirror) {
      this.failNextMirror = false;
      throw new Error('simulated_rtdb_mirror_failure');
    }
    const currentEtag = this.etags.get(studentId) ?? (this.mirroredAgendas.get(studentId) ? 'etag_0' : 'null_etag');
    if (options?.expectedEtag && options.expectedEtag !== currentEtag) {
      throw new Error('rtdb_mirror_precondition_failed');
    }
    this.mirroredAgendas.set(studentId, projection ? structuredClone(projection) : null);
    this.etagSeq += 1;
    this.etags.set(studentId, projection ? `etag_${this.etagSeq}` : 'null_etag');
  }
}

class MemoryNotificationBridge implements NotificationBridgeClient {
  readonly notifications = new Map<string, Map<string, CanonicalNotificationRecord>>();
  readonly calls: StudyReminderBridgePayload[] = [];
  forceResult: StudyReminderBridgeDeliveryResult | null = null;

  async dispatchStudyReminder(payload: StudyReminderBridgePayload): Promise<StudyReminderBridgeDeliveryResult> {
    this.calls.push(structuredClone(payload));
    if (this.forceResult) return this.forceResult;

    const link = payload.targetKind === 'personal_event'
      ? buildRoute('STUDENT_AGENDA')
      : buildRoute('STUDENT_HOMEWORK_DETAIL', { homeworkId: payload.targetId });

    const record = buildCanonicalNotification({
      id: payload.notificationId,
      link,
      createdAt: payload.scheduledFireAtMs,
      template: {
        kind: 'study-reminder',
        targetKind: payload.targetKind,
        title: payload.title,
        fallbackTitle: payload.fallbackTitle,
        leadMinutes: payload.leadMinutes,
      },
    });
    if (!record) return 'conflict';

    let bucket = this.notifications.get(payload.studentId);
    if (!bucket) {
      bucket = new Map();
      this.notifications.set(payload.studentId, bucket);
    }
    const existing = bucket.get(payload.notificationId);
    if (!existing) {
      bucket.set(payload.notificationId, structuredClone(record));
      return 'created';
    }
    return isCompatibleNotificationReplay(
      existing as unknown as Record<string, unknown>,
      record,
      'study-reminder',
    )
      ? 'replayed'
      : 'conflict';
  }
}

class MemoryAuthorityReader implements AgendaAuthorityReader {
  readonly students = new Map<string, StudentAuthorizationState>();
  readonly homeworks = new Map<string, HomeworkObligationAuthorityState>();
  throwOnHomework = false;

  setStudent(studentId: string, state: StudentAuthorizationState) {
    this.students.set(studentId, state);
  }

  setHomework(studentId: string, homeworkId: string, state: HomeworkObligationAuthorityState) {
    this.homeworks.set(`${studentId}:${homeworkId}`, state);
  }

  async getStudentAuthorization(studentId: string): Promise<StudentAuthorizationState> {
    return this.students.get(studentId) ?? { authorized: true };
  }

  async getHomeworkObligationState(
    studentId: string,
    homeworkId: string,
  ): Promise<HomeworkObligationAuthorityState> {
    if (this.throwOnHomework) {
      throw new Error('homework_submissions_read_failed_503');
    }
    return (
      this.homeworks.get(`${studentId}:${homeworkId}`) ?? {
        exists: true,
        assigned: true,
        closed: false,
        archived: false,
        exempted: false,
        completed: false,
        title: 'Unit 4 Reading',
      }
    );
  }
}

const makeEnv = (overrides: Partial<StudentAgendaEnv> = {}): StudentAgendaEnv => ({
  FIREBASE_PROJECT_ID: 'temp-a1437',
  FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
  STUDENT_AGENDA_SERVICE_IDENTITY: 'student-agenda-runtime@temp-a1437.iam.gserviceaccount.com',
  STUDENT_AGENDA_GOOGLE_SA_KEY: '{"client_email":"student-agenda-runtime@temp-a1437.iam.gserviceaccount.com","private_key":"fake"}',
  STUDY_REMINDER_INTERNAL_SECRET: 'internal-study-reminder-secret-test',
  AGENDA_ALLOW_INTERNAL_DISPATCH: 'true',
  AGENDA_ALLOW_TEST_CLOCK: 'true',
  ...overrides,
});

function createHarness(options: {
  initialNowMs?: number;
  env?: Partial<StudentAgendaEnv>;
  notificationBridge?: NotificationBridgeClient;
} = {}) {
  let currentNowMs = options.initialNowMs ?? localDateTimeToUtcMs('2026-12-09', 8 * 60);
  let idCounter = 0;
  let revCounter = 0;
  const storage = new MemoryDoStorage();
  const rtdbSink = new MemoryRtdbSink();
  const authorityReader = new MemoryAuthorityReader();
  const notificationBridge = options.notificationBridge ?? new MemoryNotificationBridge();
  const env = makeEnv(options.env);

  const doInstance = new StudentAgendaObject(
    { storage },
    env,
    {
      rtdbSink,
      authorityReader,
      notificationBridge,
      now: () => currentNowMs,
      generateId: () => `evt_${++idCounter}`,
      generateRevisionToken: (version, nowMs) => `rev_${version}_${nowMs}_${++revCounter}`,
    },
  );

  const callDo = async (
    method: string,
    path: string,
    body?: Record<string, unknown>,
    studentId = 'student-1',
  ) => {
    const req = new Request(`https://agenda.worker.test${path}`, {
      method,
      headers: {
        'X-Agenda-Student-Id': studentId,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await doInstance.fetch(req);
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  };

  return {
    doInstance,
    storage,
    rtdbSink,
    authorityReader,
    notificationBridge: notificationBridge as MemoryNotificationBridge,
    env,
    callDo,
    getNowMs: () => currentNowMs,
    setNowMs: (ms: number) => {
      currentNowMs = ms;
    },
  };
}

describe('StudentAgendaObject — time model, recurrence, overlap, scoped edits & concurrency', () => {
  it('computes deterministic Asia/Ho_Chi_Minh (UTC+7) timestamps independent of host timezone', async () => {
    expect(localDateTimeToUtcMs('2026-12-10', 0)).toBe(Date.UTC(2026, 11, 9, 17, 0, 0, 0));
    expect(localDateTimeToUtcMs('2026-12-10', 9 * 60 + 30)).toBe(Date.UTC(2026, 11, 10, 2, 30, 0, 0));

    const { callDo, rtdbSink } = createHarness();
    const res = await callDo('POST', '/agenda/events', {
      title: 'IELTS Reading Practice',
      eventType: 'practice',
      localDate: '2026-12-10',
      startMinute: 9 * 60 + 30,
      durationMinutes: 60,
      linkedMaterial: {
        materialRefKind: 'full-test',
        materialId: 'cam-18-test-1',
        displayFallbackLabel: 'Cambridge 18 Test 1',
        secretExtraField: 'must-be-stripped',
      },
    });

    expect(res.status).toBe(201);
    const occurrences = res.json.occurrences as Array<Record<string, unknown>>;
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({
      timeZone: AGENDA_TIME_ZONE,
      localDate: '2026-12-10',
      startMinute: 570,
      durationMinutes: 60,
      startAtMs: Date.UTC(2026, 11, 10, 2, 30, 0, 0),
      endAtMs: Date.UTC(2026, 11, 10, 3, 30, 0, 0),
      status: 'planned',
      linkedMaterial: {
        materialRefKind: 'full-test',
        materialId: 'cam-18-test-1',
        displayFallbackLabel: 'Cambridge 18 Test 1',
      },
    });
    expect(occurrences[0].linkedMaterial).not.toHaveProperty('secretExtraField');
    expect(rtdbSink.mirroredAgendas.get('student-1')?.version).toBe(1);
    expect(rtdbSink.mirroredAgendas.get('student-1')?._meta.mirrorRevisionToken).toMatch(/^rev_1_/);

    const badDate = await callDo('POST', '/agenda/events', {
      title: 'Invalid Date',
      localDate: '2026-02-30',
      startMinute: 600,
      durationMinutes: 30,
    });
    expect(badDate.status).toBe(400);
    expect(badDate.json.code).toBe('INVALID_LOCAL_DATE');

    const draftLink = await callDo('POST', '/agenda/events', {
      title: 'Draft Link',
      localDate: '2026-12-11',
      startMinute: 600,
      durationMinutes: 30,
      linkedMaterial: {
        materialRefKind: 'draft',
        materialId: 'draft-1',
        displayFallbackLabel: 'Secret Draft',
      },
    });
    expect(draftLink.status).toBe(400);
    expect(draftLink.json.code).toBe('INVALID_LINKED_MATERIAL_KIND');
  });

  it('enforces finite recurrence bounds (hard-capped at 180), handles 2100-12-31 boundary cleanly, and supports daily/weekly/weekdays', async () => {
    const { callDo } = createHarness();

    const unbounded = await callDo('POST', '/agenda/events', {
      title: 'Infinite Study',
      localDate: '2026-12-10',
      startMinute: 540,
      durationMinutes: 45,
      recurrence: { frequency: 'daily' },
    });
    expect(unbounded.status).toBe(400);
    expect(unbounded.json.code).toBe('RECURRENCE_UNBOUNDED');

    const overCap = await callDo('POST', '/agenda/events', {
      title: 'Too Many',
      localDate: '2026-12-10',
      startMinute: 540,
      durationMinutes: 45,
      recurrence: { frequency: 'daily', maxOccurrences: 181 },
    });
    expect(overCap.status).toBe(400);
    expect(overCap.json.code).toBe('RECURRENCE_LIMIT_EXCEEDED');

    const overCapEndDate = await callDo('POST', '/agenda/events', {
      title: 'Year Daily',
      localDate: '2026-12-10',
      startMinute: 540,
      durationMinutes: 45,
      recurrence: { frequency: 'daily', endDate: '2027-12-10' },
    });
    expect(overCapEndDate.status).toBe(400);
    expect(overCapEndDate.json.code).toBe('RECURRENCE_LIMIT_EXCEEDED');

    // P2 #8: 2100-12-31 + daily recurrence returns structured 400 INVALID_RECURRENCE_RANGE (never throws)
    const rangeOverflow = await callDo('POST', '/agenda/events', {
      title: 'End of Century',
      localDate: '2100-12-30',
      startMinute: 540,
      durationMinutes: 45,
      recurrence: { frequency: 'daily', maxOccurrences: 5 },
    });
    expect(rangeOverflow.status).toBe(400);
    expect(rangeOverflow.json.code).toBe('INVALID_RECURRENCE_RANGE');

    const zeroDur = await callDo('POST', '/agenda/events', {
      title: 'Zero Duration',
      localDate: '2026-12-10',
      startMinute: 540,
      durationMinutes: 0,
    });
    expect(zeroDur.status).toBe(400);
    expect(zeroDur.json.code).toBe('INVALID_DURATION');

    const mwf = await callDo('POST', '/agenda/events', {
      title: 'MWF Listening',
      localDate: '2026-12-10',
      startMinute: 18 * 60,
      durationMinutes: 45,
      recurrence: { frequency: 'weekdays', weekdays: [1, 3, 5], maxOccurrences: 3 },
    });
    expect(mwf.status).toBe(201);
    expect((mwf.json.occurrences as Array<{ localDate: string }>).map((o) => o.localDate)).toEqual([
      '2026-12-11',
      '2026-12-14',
      '2026-12-16',
    ]);
  });

  it('rejects overlaps and duplicates atomically (including late repeat collisions) while allowing adjacent slots', async () => {
    const { callDo } = createHarness();

    const base = await callDo('POST', '/agenda/events', {
      title: 'Morning Reading',
      localDate: '2026-12-12',
      startMinute: 9 * 60,
      durationMinutes: 60,
    });
    expect(base.status).toBe(201);
    const baseEventId = (base.json.event as { eventId: string }).eventId;

    expect((await callDo('POST', '/agenda/events', {
      title: 'Morning Writing',
      localDate: '2026-12-12',
      startMinute: 10 * 60,
      durationMinutes: 60,
    })).status).toBe(201);

    expect((await callDo('POST', '/agenda/events', {
      title: 'Warmup Vocab',
      localDate: '2026-12-12',
      startMinute: 8 * 60,
      durationMinutes: 60,
    })).status).toBe(201);

    const duplicate = await callDo('POST', '/agenda/events', {
      title: 'Duplicate Reading',
      localDate: '2026-12-12',
      startMinute: 9 * 60,
      durationMinutes: 60,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json.code).toBe('OVERLAP_CONFLICT');
    expect(duplicate.json.conflict).toMatchObject({
      isDuplicate: true,
      conflictingEventId: baseEventId,
      conflictingTitle: 'Morning Reading',
    });

    const collidingSeries = await callDo('POST', '/agenda/events', {
      title: 'Daily Sprint',
      localDate: '2026-12-10',
      startMinute: 9 * 60 + 30,
      durationMinutes: 45,
      recurrence: { frequency: 'daily', maxOccurrences: 5 },
    });
    expect(collidingSeries.status).toBe(409);
    expect(((await callDo('GET', '/agenda')).json.occurrences as unknown[]).length).toBe(3);

    expect((await callDo('DELETE', `/agenda/events/${baseEventId}`)).status).toBe(200);
    expect((await callDo('POST', '/agenda/events', {
      title: 'Replacement Reading',
      localDate: '2026-12-12',
      startMinute: 9 * 60,
      durationMinutes: 60,
    })).status).toBe(201);
  });

  it('serializes concurrent two-device overlapping writes atomically: exactly 1 succeeds (201), 1 fails (409), 0 partial writes', async () => {
    const { callDo, rtdbSink } = createHarness();
    rtdbSink.mirrorDelayMs = 25;

    const [resA, resB] = await Promise.all([
      callDo('POST', '/agenda/events', {
        title: 'Device A Daily Series',
        localDate: '2026-12-10',
        startMinute: 19 * 60,
        durationMinutes: 60,
        recurrence: { frequency: 'daily', maxOccurrences: 4 },
      }),
      callDo('POST', '/agenda/events', {
        title: 'Device B Overlapping Block',
        localDate: '2026-12-12',
        startMinute: 19 * 60 + 30,
        durationMinutes: 60,
      }),
    ]);

    expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const winner = resA.status === 201 ? resA : resB;
    const expectedOccurrences = (winner.json.occurrences as unknown[]).length;

    const agenda = await callDo('GET', '/agenda');
    expect((agenda.json.events as unknown[]).length).toBe(1);
    expect((agenda.json.occurrences as unknown[]).length).toBe(expectedOccurrences);
    expect(agenda.json.version).toBe(1);
    expect(Object.values(rtdbSink.mirroredAgendas.get('student-1')!.occurrences)).toHaveLength(expectedOccurrences);
  });

  it('P1 #1: rolls back cleanly on RTDB mirror failure (retry succeeds 201, never 409) and on alarm failure', async () => {
    const { callDo, rtdbSink, storage } = createHarness();

    // Fail RTDB mirror on first attempt -> DO storage MUST remain untouched!
    rtdbSink.failNextMirror = true;
    const failed = await callDo('POST', '/agenda/events', {
      title: 'Atomic Event',
      localDate: '2026-12-10',
      startMinute: 10 * 60,
      durationMinutes: 60,
      reminderLeadMinutes: 15,
    });
    expect(failed.status).toBe(503);
    expect(failed.json.code).toBe('RTDB_MIRROR_FAILED');
    expect(storage.alarmAtMs).toBeNull();
    expect(((await callDo('GET', '/agenda')).json.occurrences as unknown[]).length).toBe(0);

    // Retrying the exact same slot succeeds 201 (not 409!) and arms the alarm
    const retried = await callDo('POST', '/agenda/events', {
      title: 'Atomic Event',
      localDate: '2026-12-10',
      startMinute: 10 * 60,
      durationMinutes: 60,
      reminderLeadMinutes: 15,
    });
    expect(retried.status).toBe(201);
    expect(storage.alarmAtMs).toBe(localDateTimeToUtcMs('2026-12-10', 10 * 60) - 15 * 60_000);

    // Fail setAlarm on next create -> DO storage rolls back to previous state!
    storage.failNextSetAlarm = true;
    const alarmFailed = await callDo('POST', '/agenda/events', {
      title: 'Alarm Failure Event',
      localDate: '2026-12-11',
      startMinute: 10 * 60,
      durationMinutes: 60,
      reminderLeadMinutes: 5,
    });
    expect(alarmFailed.status).toBe(503);
    expect(alarmFailed.json.code).toBe('ALARM_SCHEDULE_FAILED');
    expect((storage.kv.get('agenda_bundle_v1') as { state: { version: number } }).state.version).toBe(1);
  });

  it('P1 #3, P1 #5 & P2 #8: protects past/in-progress history, disambiguates colliding IDs, never opts into reminders, enforces 180 total cap & this_and_future anchor', async () => {
    const { callDo, setNowMs } = createHarness({
      initialNowMs: localDateTimeToUtcMs('2026-12-09', 7 * 60),
    });

    // Create 5-day series with reminderLeadMinutes: null
    const created = await callDo('POST', '/agenda/events', {
      title: 'Daily Grammar',
      localDate: '2026-12-10',
      startMinute: 10 * 60,
      durationMinutes: 60,
      recurrence: { frequency: 'daily', maxOccurrences: 5 }, // Dec 10, 11, 12, 13, 14
      reminderLeadMinutes: null,
    });
    expect(created.status).toBe(201);
    const eventId = (created.json.event as { eventId: string }).eventId;
    const occs = created.json.occurrences as Array<{ occurrenceId: string; localDate: string }>;

    // Opt ONLY Dec 12 into a 15-min reminder via this_occurrence (Dec 13 & 14 remain null)
    const optInDec12 = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'this_occurrence',
      occurrenceDate: '2026-12-12',
      reminderLeadMinutes: 15,
    });
    expect(optInDec12.status).toBe(200);

    // Advance clock to 2026-12-11 10:30 VN -> Dec 10 is past, Dec 11 (10:00–11:00) is IN PROGRESS!
    setNowMs(localDateTimeToUtcMs('2026-12-11', 10 * 60 + 30));

    // P1 #5: Series edit omitting reminderLeadMinutes MUST NOT copy Dec 12's 15m reminder onto Dec 13 & 14!
    const titleOnlyEdit = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'all_upcoming',
      title: 'Grammar Track',
    });
    expect(titleOnlyEdit.status).toBe(200);
    const afterTitleEdit = titleOnlyEdit.json.occurrences as Array<{
      localDate: string;
      reminderLeadMinutes: number | null;
    }>;
    expect(afterTitleEdit.find((o) => o.localDate === '2026-12-12')?.reminderLeadMinutes).toBe(15);
    expect(afterTitleEdit.find((o) => o.localDate === '2026-12-13')?.reminderLeadMinutes).toBeNull();
    expect(afterTitleEdit.find((o) => o.localDate === '2026-12-14')?.reminderLeadMinutes).toBeNull();

    // P1 #3: Moving an upcoming occurrence into the past -> rejected 409 PAST_OCCURRENCE_IMMUTABLE
    const moveToPast = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'this_occurrence',
      occurrenceDate: '2026-12-12',
      localDate: '2026-12-11',
      startMinute: 9 * 60,
    });
    expect(moveToPast.status).toBe(409);
    expect(moveToPast.json.code).toBe('PAST_OCCURRENCE_IMMUTABLE');

    // P2 #8: this_and_future anchored at Dec 13 CANNOT re-expand starting before Dec 13
    const backdateAnchor = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'this_and_future',
      occurrenceDate: '2026-12-13',
      localDate: '2026-12-12',
      recurrence: { frequency: 'daily', maxOccurrences: 3 },
    });
    expect(backdateAnchor.status).toBe(400);
    expect(backdateAnchor.json.code).toBe('INVALID_LOCAL_DATE');

    // P2 #8: preserved (2 past) + 179 new = 181 > 180 -> REJECTED 400 RECURRENCE_LIMIT_EXCEEDED
    const exceedTotalCap = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'all_upcoming',
      localDate: '2026-12-12',
      recurrence: { frequency: 'daily', maxOccurrences: 179 },
    });
    expect(exceedTotalCap.status).toBe(400);
    expect(exceedTotalCap.json.code).toBe('RECURRENCE_LIMIT_EXCEEDED');

    // P1 #3: Re-expanding series starting on Dec 11 at 15:00 (after in-progress 10:00 slot) MUST NOT overwrite preserved Dec 11 10:00 occurrence!
    const sameDayReexpand = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'all_upcoming',
      localDate: '2026-12-11',
      startMinute: 15 * 60,
      recurrence: { frequency: 'daily', maxOccurrences: 2 }, // Dec 11 15:00 + Dec 12 15:00
    });
    expect(sameDayReexpand.status).toBe(200);
    const afterReexpand = sameDayReexpand.json.occurrences as Array<{
      occurrenceId: string;
      localDate: string;
      startMinute: number;
      title: string;
    }>;
    // Original preserved Dec 11 10:00 occurrence is STILL intact alongside the new Dec 11 15:00 occurrence!
    const preservedDec11 = afterReexpand.find((o) => o.occurrenceId === occs[1].occurrenceId);
    expect(preservedDec11).toMatchObject({
      localDate: '2026-12-11',
      startMinute: 10 * 60,
      title: 'Daily Grammar',
    });
    const newDec11 = afterReexpand.find((o) => o.localDate === '2026-12-11' && o.startMinute === 15 * 60);
    expect(newDec11).toBeDefined();
    expect(newDec11!.occurrenceId).not.toBe(occs[1].occurrenceId);

    // P1 #3: Even if recurrence is changed to 'none', historical occurrences can NEVER be deleted!
    const changeToNone = await callDo('PATCH', `/agenda/events/${eventId}`, {
      scope: 'all_upcoming',
      localDate: '2026-12-15',
      startMinute: 15 * 60,
      recurrence: { frequency: 'none' },
    });
    expect(changeToNone.status).toBe(200);
    const delPastAfterNone = await callDo('DELETE', `/agenda/events/${eventId}`, {
      scope: 'this_occurrence',
      occurrenceId: occs[0].occurrenceId,
    });
    expect(delPastAfterNone.status).toBe(409);
    expect(delPastAfterNone.json.code).toBe('PAST_OCCURRENCE_IMMUTABLE');
  });
});

describe('StudentAgendaObject — Restore Guard, RTDB Restore Rehydration, NotificationBridgeObject & Suppression', () => {
  it('P1 #2: recognizes { active: true } restore flag, fails closed on read errors, and rehydrates DO + alarms from restored RTDB snapshot', async () => {
    const startA = localDateTimeToUtcMs('2026-12-10', 10 * 60);
    const fireA = startA - 15 * 60_000;
    const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });

    // Check live restore-execute.ts object format + boolean + fail-closed shapes
    expect(isRestoreFlagActive({ active: true, startedAt: 1700000000000, backupId: 'BK-1' })).toBe(true);
    expect(isRestoreFlagActive({ active: false })).toBe(false);
    expect(isRestoreFlagActive(true)).toBe(true);
    expect(isRestoreFlagActive(false)).toBe(false);
    expect(isRestoreFlagActive(null)).toBe(false);
    expect(isRestoreFlagActive({ unexpected: 'shape' })).toBe(true);

    // Create Event A with 15m reminder & capture RTDB backup snapshot
    const evA = await h.callDo('POST', '/agenda/events', {
      title: 'Event A From Backup',
      localDate: '2026-12-10',
      startMinute: 10 * 60,
      durationMinutes: 60,
      reminderLeadMinutes: 15,
    });
    expect(evA.status).toBe(201);
    const backupSnapshot = structuredClone(h.rtdbSink.mirroredAgendas.get('student-1')!);

    // Pause during active restore object `{ active: true, ... }` -> mutations return 503 & alarm defers
    h.rtdbSink.restoreFlag = { active: true, startedAt: h.getNowMs(), backupId: 'BK-99' };
    const blockedWrite = await h.callDo('POST', '/agenda/events', {
      title: 'Blocked During Restore',
      localDate: '2026-12-10',
      startMinute: 14 * 60,
      durationMinutes: 45,
    });
    expect(blockedWrite.status).toBe(503);
    expect(blockedWrite.json.code).toBe('RESTORE_IN_PROGRESS');
    const deferredAlarm = await h.doInstance.dispatchDueReminders(fireA);
    expect(deferredAlarm.deferredByRestore).toBe(true);
    expect(h.notificationBridge.calls).toHaveLength(0);

    // Clear restore flag, delete Event A, and add Event B (DO moves ahead to version 3)
    h.rtdbSink.restoreFlag = { active: false };
    await h.callDo('DELETE', `/agenda/events/${(evA.json.event as { eventId: string }).eventId}`);
    await h.callDo('POST', '/agenda/events', {
      title: 'Event B Post-Backup',
      localDate: '2026-12-10',
      startMinute: 15 * 60,
      durationMinutes: 60,
      reminderLeadMinutes: null,
    });
    expect(((await h.callDo('GET', '/agenda')).json.events as Array<{ title: string }>).map((e) => e.title)).toEqual([
      'Event B Post-Backup',
    ]);

    // Simulate r2-backup-worker restoring RTDB back to `backupSnapshot` (older _meta.mirrorRevisionToken!)
    h.rtdbSink.mirroredAgendas.set('student-1', backupSnapshot);

    // GET /agenda detects token mismatch, rehydrates DO from restored RTDB snapshot, and re-arms Event A's alarm!
    const afterRestore = await h.callDo('GET', '/agenda');
    expect(afterRestore.status).toBe(200);
    expect((afterRestore.json.events as Array<{ title: string }>).map((e) => e.title)).toEqual([
      'Event A From Backup',
    ]);
    expect(h.storage.alarmAtMs).toBe(fireA);

    // Fire alarm() -> restored Event A reminder delivers cleanly!
    h.setNowMs(fireA);
    await h.doInstance.alarm();
    expect(h.notificationBridge.notifications.get('student-1')?.size).toBe(1);

    // Simulate restoring RTDB to pre-agenda backup (null) -> DO rehydrates cleanly to empty & clears alarm
    h.rtdbSink.mirroredAgendas.set('student-1', null);
    const emptyAfterRestore = await h.callDo('GET', '/agenda');
    expect((emptyAfterRestore.json.events as unknown[]).length).toBe(0);
    expect(h.storage.alarmAtMs).toBeNull();
  });

  it('P1 #7: dispatches study reminders end-to-end through the real NotificationBridgeObject (/internal/study-reminder) with secret auth, Restore Guard & 412 replay', async () => {
    const rtdbStore = new Map<string, unknown>();
    rtdbStore.set('system_flags/restore_in_progress', { active: false });

    const mockBridgeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'mock-google-token', expires_in: 3600 });
      }
      const parsed = new URL(url);
      const path = parsed.pathname.replace(/^\//u, '').replace(/\.json$/u, '');
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET') {
        return Response.json(rtdbStore.has(path) ? rtdbStore.get(path) : null);
      }
      if (method === 'PUT') {
        const ifMatch = new Headers(init?.headers).get('If-Match');
        if (ifMatch === 'null_etag' && rtdbStore.has(path)) {
          return new Response('Precondition Failed', { status: 412 });
        }
        rtdbStore.set(path, JSON.parse(String(init?.body)));
        return Response.json(rtdbStore.get(path));
      }
      return new Response('Not Found', { status: 404 });
    });

    // Generate valid ephemeral RSA keypair for notification-firestore-auth.ts JWT signing
    const keyPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    );
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
    let bin = '';
    der.forEach((b) => { bin += String.fromCharCode(b); });
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin).match(/.{1,64}/gu)!.join('\n')}\n-----END PRIVATE KEY-----`;

    const realBridge = createNotificationFirestoreBridge(mockBridgeFetch as unknown as typeof fetch);
    const bridgeEnv = {
      FIREBASE_PROJECT_ID: 'temp-a1437',
      FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
      NOTIFICATION_COMMAND_SERVICE_IDENTITY: 'sa@temp-a1437.iam.gserviceaccount.com',
      NOTIFICATION_COMMAND_GOOGLE_SA_KEY: JSON.stringify({
        client_email: 'sa@temp-a1437.iam.gserviceaccount.com',
        private_key: pem,
      }),
      NOTIFICATION_RATE_LIMITER: { limit: async () => ({ success: true }) },
      STUDY_REMINDER_INTERNAL_SECRET: 'shared-internal-secret-123',
    };

    // Security check on /internal/study-reminder directly: reject browser Origin and wrong secret
    expect((await realBridge.fetch(new Request('https://bridge.internal/internal/study-reminder', {
      method: 'POST',
      headers: { Origin: 'https://hocthem.net', 'Content-Type': 'application/json', 'X-Internal-Study-Reminder-Secret': 'shared-internal-secret-123' },
      body: '{}',
    }), bridgeEnv)).status).toBe(403);

    expect((await realBridge.fetch(new Request('https://bridge.internal/internal/study-reminder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Study-Reminder-Secret': 'wrong-secret' },
      body: '{}',
    }), bridgeEnv)).status).toBe(403);

    // Wire StudentAgendaObject -> createNotificationBridgeClient -> real NotificationBridgeObject
    const envWithBridge = makeEnv({
      STUDY_REMINDER_INTERNAL_SECRET: 'shared-internal-secret-123',
      NOTIFICATION_BRIDGE_OBJECT: {
        idFromName: (name: string) => ({ name }) as unknown as DurableObjectId,
        get: () => ({
          fetch: (req: Request) => realBridge.fetch(req, bridgeEnv),
        }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    });

    const startMs = localDateTimeToUtcMs('2026-12-10', 10 * 60);
    const fireMs = startMs - 15 * 60_000;
    const h = createHarness({
      initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60),
      env: envWithBridge,
      notificationBridge: createNotificationBridgeClient(envWithBridge),
    });

    const ev = await h.callDo('POST', '/agenda/events', {
      title: 'Bridge End-to-End Reading',
      localDate: '2026-12-10',
      startMinute: 10 * 60,
      durationMinutes: 60,
      reminderLeadMinutes: 15,
    });
    expect(ev.status).toBe(201);
    const occ = (ev.json.occurrences as Array<{ occurrenceId: string; eventId: string }>)[0];
    const opKey = buildStudyReminderOperationKey({
      studentId: 'student-1',
      targetKind: 'personal_event',
      targetId: occ.eventId,
      occurrenceKey: occ.occurrenceId,
      leadMinutes: 15,
      scheduledFireAtMs: fireMs,
    });
    const expectedId = await deriveStudyReminderNotificationId(opKey);

    // Fire alarm() -> NotificationBridgeObject writes canonical notification to RTDB
    h.setNowMs(fireMs);
    await h.doInstance.alarm();

    const storedNotice = rtdbStore.get(`notifications/student-1/${expectedId}`) as CanonicalNotificationRecord;
    expect(storedNotice).toMatchObject({
      id: expectedId,
      type: 'info',
      title: 'Study reminder',
      message: 'Study block "Bridge End-to-End Reading" starts in 15 min.',
      link: '/student/agenda',
      read: false,
      createdAt: fireMs,
    });
    expect(SAFE_ID_PATTERN.test(storedNotice.id)).toBe(true);
    expect(utf8ByteLength(JSON.stringify(storedNotice))).toBeLessThanOrEqual(NOTIFICATION_MAX_BYTES);

    // Simulate student reading notice + DO losing ledger before ack -> 412 replay succeeds without clobbering read: true!
    rtdbStore.set(`notifications/student-1/${expectedId}`, { ...storedNotice, read: true });
    const bundle = (await h.storage.get<{ state: { reminderLedger: Record<string, unknown> }; armedReminders: Record<string, unknown> }>('agenda_bundle_v1'))!;
    bundle.state.reminderLedger = {};
    await h.storage.put('agenda_bundle_v1', bundle);

    const replay = await h.doInstance.dispatchDueReminders(fireMs + 5_000);
    expect(replay.replayed).toBe(1);
    expect(replay.sent).toBe(0);
    expect((rtdbStore.get(`notifications/student-1/${expectedId}`) as CanonicalNotificationRecord).read).toBe(true);
  });

  it('P1 #4 & P2 #9: checks live effective deadline, fails closed on Firestore 503, queries real course_enrollments schema, and captures clock inside serialized queue', async () => {
    const dueMs = localDateTimeToUtcMs('2026-12-10', 12 * 60);
    const fireMs = dueMs - 60 * 60_000;

    // 1. Live effective deadline changed by teacher override -> suppresses stale reminder!
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('PUT', '/agenda/obligation-reminders/hw_extended', {
        enabled: true,
        leadMinutes: 60,
        dueAtMs: dueMs,
        title: 'Extended Essay',
      });
      // Teacher extended deadline by 24h in Firestore
      h.authorityReader.setHomework('student-1', 'hw_extended', {
        exists: true,
        assigned: true,
        closed: false,
        archived: false,
        exempted: false,
        completed: false,
        effectiveDueAtMs: dueMs + 24 * 60 * 60_000,
      });
      const res = await h.doInstance.dispatchDueReminders(fireMs);
      expect(res.sent).toBe(0);
      expect(res.suppressed).toBe(1);
      expect(res.details[0]).toMatchObject({
        status: 'suppressed_rescheduled',
        reason: 'homework_deadline_changed',
      });
    }

    // 2. Firestore submission query returns 503 -> FAILS CLOSED (defers, emits 0, reschedules alarm)
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('PUT', '/agenda/obligation-reminders/hw_503', {
        enabled: true,
        leadMinutes: 60,
        dueAtMs: dueMs,
        title: 'Firestore Outage Homework',
      });
      h.authorityReader.throwOnHomework = true;
      const res = await h.doInstance.dispatchDueReminders(fireMs);
      expect(res.sent).toBe(0);
      expect(res.deferred).toBe(1);
      expect(res.details[0]).toMatchObject({
        outcome: 'deferred',
        reason: 'homework_authority_unavailable',
      });
      expect(h.notificationBridge.calls).toHaveLength(0);
      expect(h.storage.alarmAtMs).toBe(fireMs + 60_000);
    }

    // 3. Real createFirebaseAgendaAdapters tests: fail-closed restore flag, strict active user status allowlist, real course_enrollments query, and 503 submission failure
    {
      const keyPair = await crypto.subtle.generateKey(
        { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
        true,
        ['sign', 'verify'],
      );
      const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
      let bin = '';
      der.forEach((b) => { bin += String.fromCharCode(b); });
      const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin).match(/.{1,64}/gu)!.join('\n')}\n-----END PRIVATE KEY-----`;

      let submissionsStatus = 200;
      let restoreStatus = 500;
      const seenUrls: string[] = [];

      const adapterFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        seenUrls.push(url);
        if (url === 'https://oauth2.googleapis.com/token') {
          return Response.json({ access_token: 'tok', expires_in: 3600 });
        }
        if (url.includes('/system_flags/restore_in_progress.json')) {
          return new Response('err', { status: restoreStatus });
        }
        if (url.includes('/users/student-pending.json')) {
          return Response.json({ role: 'student', status: 'pending' });
        }
        if (url.includes('/users/student-active.json')) {
          return Response.json({ role: 'student', status: 'active' });
        }
        if (url.includes('/users/student-legacy.json')) {
          return Response.json({ role: 'student' });
        }
        if (url.includes('/documents/homework_assignments/hw_course')) {
          return Response.json({
            fields: {
              title: { stringValue: 'Course Essay' },
              status: { stringValue: 'active' },
              archived: { booleanValue: false },
              target: { mapValue: { fields: { type: { stringValue: 'course' }, courseId: { stringValue: 'course-ielts-7' } } } },
              scheduling: { mapValue: { fields: { dueDate: { integerValue: String(dueMs) } } } },
              studentOverrides: {
                mapValue: {
                  fields: {
                    'student-active': { mapValue: { fields: { dueDate: { integerValue: String(dueMs + 3600_000) } } } },
                  },
                },
              },
            },
          });
        }
        if (url.includes('/course_enrollments.json?orderBy=')) {
          return Response.json({
            enr_1: {
              id: 'enr_1',
              studentId: 'student-active',
              courseId: 'course-ielts-7',
              status: 'active',
              expiresAt: 0,
            },
          });
        }
        if (url.includes(':runQuery')) {
          if (submissionsStatus !== 200) return new Response('unavailable', { status: submissionsStatus });
          return Response.json([{ readTime: '2026-12-10T00:00:00Z' }]);
        }
        return new Response('null', { status: 404 });
      });

      const adapters = createFirebaseAgendaAdapters(
        makeEnv({
          STUDENT_AGENDA_SERVICE_IDENTITY: 'sa@temp-a1437.iam.gserviceaccount.com',
          STUDENT_AGENDA_GOOGLE_SA_KEY: JSON.stringify({
            client_email: 'sa@temp-a1437.iam.gserviceaccount.com',
            private_key: pem,
          }),
        }),
        adapterFetch as unknown as typeof fetch,
      );

      // Restore check fails closed on 500
      expect(await adapters.rtdbSink.isRestoreInProgress()).toBe(true);
      restoreStatus = 200;

      // P2 #10: Strict status allowlist rejects 'pending', allows 'active' and legacy omitted status
      expect(await adapters.authorityReader.getStudentAuthorization('student-pending')).toEqual({
        authorized: false,
        reason: 'disabled',
      });
      expect(await adapters.authorityReader.getStudentAuthorization('student-active')).toEqual({
        authorized: true,
      });
      expect(await adapters.authorityReader.getStudentAuthorization('student-legacy')).toEqual({
        authorized: true,
      });

      // P1 #4: Real course_enrollments flat query + studentOverride effectiveDueAtMs
      const hwState = await adapters.authorityReader.getHomeworkObligationState('student-active', 'hw_course', fireMs);
      expect(hwState).toMatchObject({
        exists: true,
        assigned: true,
        completed: false,
        effectiveDueAtMs: dueMs + 3600_000,
      });
      expect(seenUrls.some((u) => u.includes('/course_enrollments.json?orderBy='))).toBe(true);

      // P1 #4: Firestore 503 on homework_submissions throws (fails closed!)
      submissionsStatus = 503;
      await expect(
        adapters.authorityReader.getHomeworkObligationState('student-active', 'hw_course', fireMs),
      ).rejects.toThrow('homework_submissions_read_failed_503');
    }

    // 4. P2 #9: alarm() captures clock INSIDE serialized turn (not before waiting behind queued mutation)
    {
      const startMs = localDateTimeToUtcMs('2026-12-10', 10 * 60);
      const eventFireMs = startMs - 15 * 60_000;
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('POST', '/agenda/events', {
        title: 'Queued Alarm Event',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 45,
        reminderLeadMinutes: 15,
      });

      // Hold the DO queue with a slow mutation while clock is at fire time, then advance clock past stale window BEFORE slow mutation finishes
      h.setNowMs(eventFireMs);
      h.rtdbSink.mirrorDelayMs = 30;
      const slowMutation = h.callDo('PUT', '/agenda/preferences', { enabled: true });
      const alarmPromise = h.doInstance.alarm(); // enqueued while clock === eventFireMs!
      // Advance clock past grace window while alarm is waiting in queue
      h.setNowMs(eventFireMs + REMINDER_STALE_GRACE_MS + 5_000);
      await Promise.all([slowMutation, alarmPromise]);

      // Because alarm() captured clock INSIDE the serialized turn, it sees the stale clock and suppresses!
      expect(h.notificationBridge.calls).toHaveLength(0);
    }
  });

  it('suppresses canceled, rescheduled, done/skipped, completed/exempted/closed/unassigned homework, stale, and unauthorized reminders', async () => {
    const baseStart = localDateTimeToUtcMs('2026-12-10', 10 * 60);
    const fire15 = baseStart - 15 * 60_000;

    // Canceled
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      const ev = await h.callDo('POST', '/agenda/events', {
        title: 'Canceled Block',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 45,
        reminderLeadMinutes: 15,
      });
      await h.callDo('DELETE', `/agenda/events/${(ev.json.event as { eventId: string }).eventId}`);
      const res = await h.doInstance.dispatchDueReminders(fire15);
      expect(res.sent).toBe(0);
      expect(res.details[0].status).toBe('suppressed_canceled');
    }

    // Rescheduled
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      const ev = await h.callDo('POST', '/agenda/events', {
        title: 'Moved Block',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 45,
        reminderLeadMinutes: 15,
      });
      await h.callDo('PATCH', `/agenda/events/${(ev.json.event as { eventId: string }).eventId}`, {
        scope: 'this_occurrence',
        startMinute: 11 * 60,
      });
      expect((await h.doInstance.dispatchDueReminders(fire15)).details[0].status).toBe('suppressed_rescheduled');
      expect((await h.doInstance.dispatchDueReminders(localDateTimeToUtcMs('2026-12-10', 11 * 60) - 15 * 60_000)).sent).toBe(1);
    }

    // Done / skipped
    for (const status of ['done', 'skipped'] as const) {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      const ev = await h.callDo('POST', '/agenda/events', {
        title: `Event ${status}`,
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 45,
        reminderLeadMinutes: 15,
      });
      const occId = (ev.json.occurrences as Array<{ occurrenceId: string }>)[0].occurrenceId;
      await h.callDo('PATCH', `/agenda/occurrences/${occId}/status`, { status });
      expect((await h.doInstance.dispatchDueReminders(fire15)).details[0].status).toBe('suppressed_completed');
    }

    // Homework obligations: completed, exempted, closed, unassigned
    for (const [name, state, expectedStatus] of [
      ['completed', { exists: true, assigned: true, closed: false, archived: false, exempted: false, completed: true, effectiveDueAtMs: baseStart }, 'suppressed_completed'],
      ['exempted', { exists: true, assigned: true, closed: false, archived: false, exempted: true, completed: false, effectiveDueAtMs: baseStart }, 'suppressed_completed'],
      ['closed', { exists: true, assigned: true, closed: true, archived: false, exempted: false, completed: false, effectiveDueAtMs: baseStart }, 'suppressed_closed'],
      ['unassigned', { exists: true, assigned: false, closed: false, archived: false, exempted: false, completed: false, effectiveDueAtMs: baseStart }, 'suppressed_unauthorized'],
    ] as const) {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      h.authorityReader.setHomework('student-1', `hw_${name}`, state);
      await h.callDo('PUT', `/agenda/obligation-reminders/hw_${name}`, {
        enabled: true,
        leadMinutes: 15,
        dueAtMs: baseStart,
        title: `Homework ${name}`,
      });
      const res = await h.doInstance.dispatchDueReminders(fire15);
      expect(res.sent).toBe(0);
      expect(res.details[0].status).toBe(expectedStatus);
    }

    // Stale & unauthorized
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('POST', '/agenda/events', {
        title: 'Stale Session',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 45,
        reminderLeadMinutes: 15,
      });
      expect((await h.doInstance.dispatchDueReminders(fire15 + REMINDER_STALE_GRACE_MS + 1)).details[0].status).toBe('suppressed_stale');
    }
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('POST', '/agenda/events', {
        title: 'Disabled User',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 45,
        reminderLeadMinutes: 15,
      });
      h.authorityReader.setStudent('student-1', { authorized: false, reason: 'disabled' });
      expect((await h.doInstance.dispatchDueReminders(fire15)).details[0].status).toBe('suppressed_unauthorized');
    }
  });
});

describe('student-agenda-worker — CORS, auth, role enforcement, anti-spoofing & honest /health', () => {
  it('P2 #10: computes /health remindersEnabled honestly from live bindings and enforces CORS/auth/anti-spoofing', async () => {
    const harness = createHarness();
    const idFromName = vi.fn((name: string) => ({ name } as unknown as DurableObjectId));
    const get = vi.fn(() => ({ fetch: (req: Request) => harness.doInstance.fetch(req) }) as unknown as DurableObjectStub);
    const bridgeStub = createNotificationFirestoreBridge();
    const bridgeNamespace = {
      idFromName: vi.fn((name: string) => ({ name } as unknown as DurableObjectId)),
      get: vi.fn(() => ({
        fetch: (req: Request) => bridgeStub.fetch(req, makeEnv() as never),
      }) as unknown as DurableObjectStub),
    } as unknown as DurableObjectNamespace;
    const unsupportedBridgeNamespace = {
      idFromName: vi.fn((name: string) => ({ name } as unknown as DurableObjectId)),
      get: vi.fn(() => ({
        fetch: async () => new Response(JSON.stringify({ status: 'not_found' }), { status: 404 }),
      }) as unknown as DurableObjectStub),
    } as unknown as DurableObjectNamespace;
    const fullEnv = makeEnv({
      STUDENT_AGENDA_OBJECT: { idFromName, get } as unknown as DurableObjectNamespace,
      NOTIFICATION_BRIDGE_OBJECT: bridgeNamespace,
    });
    const unsupportedBridgeEnv = makeEnv({
      STUDENT_AGENDA_OBJECT: { idFromName, get } as unknown as DurableObjectNamespace,
      NOTIFICATION_BRIDGE_OBJECT: unsupportedBridgeNamespace,
    });
    const incompleteEnv = makeEnv({
      STUDENT_AGENDA_OBJECT: { idFromName, get } as unknown as DurableObjectNamespace,
      NOTIFICATION_BRIDGE_OBJECT: undefined,
      STUDY_REMINDER_INTERNAL_SECRET: undefined,
    });

    const authority = new MemoryAuthorityReader();
    authority.setStudent('student-auth-uid', { authorized: true });
    authority.setStudent('teacher-uid', { authorized: false, reason: 'not_student' });

    const worker = createStudentAgendaWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async (header) => {
          if (header === 'Bearer valid-student-token') return { valid: true, uid: 'student-auth-uid' };
          if (header === 'Bearer teacher-token') return { valid: true, uid: 'teacher-uid' };
          return { valid: false, reason: 'invalid_token' };
        },
      },
      authorityReaderFactory: () => authority,
    });

    // Incomplete bindings -> remindersEnabled: false (honest!)
    const partialHealth = await worker.fetch(
      new Request('https://agenda.worker.test/health', { method: 'GET', headers: { Origin: 'http://localhost:5180' } }),
      incompleteEnv,
    );
    expect(partialHealth.status).toBe(200);
    expect(await partialHealth.json()).toMatchObject({
      ok: true,
      service: 'student-agenda',
      remindersEnabled: false,
      storageReady: true,
      bridgeReady: false,
    });

    // Complete bindings with bridge returning 404 on study-reminder probe -> remindersEnabled: false!
    const unsupportedHealth = await worker.fetch(
      new Request('https://agenda.worker.test/health', { method: 'GET', headers: { Origin: 'http://localhost:5180' } }),
      unsupportedBridgeEnv,
    );
    expect(await unsupportedHealth.json()).toMatchObject({
      ok: true,
      service: 'student-agenda',
      remindersEnabled: false,
      storageReady: true,
      firebaseReady: true,
      bridgeReady: false,
    });

    // Complete bindings -> remindersEnabled: true
    const fullHealth = await worker.fetch(
      new Request('https://agenda.worker.test/health', { method: 'GET', headers: { Origin: 'http://localhost:5180' } }),
      fullEnv,
    );
    expect(await fullHealth.json()).toMatchObject({
      ok: true,
      service: 'student-agenda',
      remindersEnabled: true,
      storageReady: true,
      firebaseReady: true,
      bridgeReady: true,
    });

    // Disallowed origin -> 403
    expect((await worker.fetch(
      new Request('https://agenda.worker.test/health', { method: 'GET', headers: { Origin: 'https://evil.example' } }),
      fullEnv,
    )).status).toBe(403);

    // Spare vs production CORS isolation: spare accepts next.hocthem.net + spare web.app and rejects prod origins;
    // production accepts hocthem.net + kahut1.web.app and rejects next.hocthem.net + spare web.app.
    const spareAgendaEnv: StudentAgendaEnv = {
      ...fullEnv,
      FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021',
      STUDENT_AGENDA_ALLOWED_ORIGINS: 'https://luyentap-pdf-qa-20261021.web.app,https://next.hocthem.net',
    };
    const prodAgendaEnv: StudentAgendaEnv = {
      ...fullEnv,
      FIREBASE_PROJECT_ID: 'temp-a1437',
      STUDENT_AGENDA_ALLOWED_ORIGINS: undefined,
    };
    for (const origin of ['https://next.hocthem.net', 'https://luyentap-pdf-qa-20261021.web.app']) {
      const spareRes = await worker.fetch(new Request('https://agenda.worker.test/agenda', { method: 'OPTIONS', headers: { Origin: origin } }), spareAgendaEnv);
      expect(spareRes.status).toBe(204);
      expect(spareRes.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      const prodRes = await worker.fetch(new Request('https://agenda.worker.test/agenda', { method: 'OPTIONS', headers: { Origin: origin } }), prodAgendaEnv);
      expect(prodRes.status).toBe(403);
      expect(prodRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    for (const origin of ['https://hocthem.net', 'https://kahut1.web.app']) {
      const spareRes = await worker.fetch(new Request('https://agenda.worker.test/agenda', { method: 'OPTIONS', headers: { Origin: origin } }), spareAgendaEnv);
      expect(spareRes.status).toBe(403);
      expect(spareRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
      const prodRes = await worker.fetch(new Request('https://agenda.worker.test/agenda', { method: 'OPTIONS', headers: { Origin: origin } }), prodAgendaEnv);
      expect(prodRes.status).toBe(204);
      expect(prodRes.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    }

    // Unauth -> 401; Teacher -> 403
    expect((await worker.fetch(new Request('https://agenda.worker.test/agenda', { method: 'GET' }), fullEnv)).status).toBe(401);
    expect((await worker.fetch(
      new Request('https://agenda.worker.test/agenda', { method: 'GET', headers: { Authorization: 'Bearer teacher-token' } }),
      fullEnv,
    )).status).toBe(403);

    // Spoofed X-Agenda-Student-Id ignored; routed strictly to authUid
    const prefRes = await worker.fetch(
      new Request('https://agenda.worker.test/agenda/preferences', {
        method: 'PUT',
        headers: {
          Origin: 'http://localhost:5174',
          Authorization: 'Bearer valid-student-token',
          'Content-Type': 'application/json',
          'X-Agenda-Student-Id': 'victim-student-999',
        },
        body: JSON.stringify({ enabled: true, personalEventLeadMinutes: 15, academicObligationLeadMinutes: 60 }),
      }),
      fullEnv,
    );
    expect(prefRes.status).toBe(200);
    expect(idFromName).toHaveBeenCalledWith('student-auth-uid');
    expect(idFromName).not.toHaveBeenCalledWith('victim-student-999');
  });

  it('re-audit regressions: Wrangler bridge entry, setAlarm RTDB rollback, null-stripped RTDB rehydration, restore-race ETag, series past/start/move/title-only edge cases', async () => {
    // 1. P1 #7 & P2 #10: Real Wrangler entry NotificationBridgeObject supports /internal/study-reminder/health and /internal/study-reminder
    const { NotificationBridgeObject } = await import('../notification-release/notification-command-entry.js');
    const bridgeInstance = new NotificationBridgeObject(
      { storage: {} } as never,
      makeEnv({ STUDY_REMINDER_INTERNAL_SECRET: 'internal-test-secret' }) as never,
    );
    const bridgeHealthRes = await bridgeInstance.fetch(
      new Request('https://notification-bridge.internal/internal/study-reminder/health', {
        method: 'GET',
        headers: { 'X-Internal-Study-Reminder-Secret': 'internal-test-secret' },
      }),
    );
    expect(bridgeHealthRes.status).toBe(200);
    expect(await bridgeHealthRes.json()).toMatchObject({ ok: true, studyReminderSupported: true });
    // Bad secret rejected 403
    expect((await bridgeInstance.fetch(
      new Request('https://notification-bridge.internal/internal/study-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Internal-Study-Reminder-Secret': 'wrong' },
        body: JSON.stringify({}),
      }),
    )).status).toBe(403);

    // 2. P1 #1: Failed setAlarm rolls back BOTH DO storage AND RTDB mirror so retry succeeds 201 (never 409)
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      h.storage.failNextSetAlarm = true;
      const failed = await h.callDo('POST', '/agenda/events', {
        title: 'Alarm Rollback Session',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 60,
        reminderLeadMinutes: 15,
      });
      expect(failed.status).toBe(503);
      expect(failed.json.code).toBe('ALARM_SCHEDULE_FAILED');
      expect(h.rtdbSink.mirroredAgendas.get('student-1')).toBeNull();
      const retried = await h.callDo('POST', '/agenda/events', {
        title: 'Alarm Rollback Session',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 60,
        reminderLeadMinutes: 15,
      });
      expect(retried.status).toBe(201);
      expect(h.storage.alarmAtMs).not.toBeNull();
    }

    // 3. P1 #2a: RTDB stripping `reminderLeadMinutes: null` never produces NaN alarm or blocks valid reminders
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('POST', '/agenda/events', {
        title: 'No Reminder Event',
        localDate: '2026-12-10',
        startMinute: 9 * 60,
        durationMinutes: 30,
        reminderLeadMinutes: null,
      });
      await h.callDo('POST', '/agenda/events', {
        title: 'Valid Reminder Event',
        localDate: '2026-12-10',
        startMinute: 11 * 60,
        durationMinutes: 30,
        reminderLeadMinutes: 15,
      });
      // Simulate Firebase RTDB stripping null keys on restore
      const stripped = structuredClone(h.rtdbSink.mirroredAgendas.get('student-1')!);
      for (const occ of Object.values(stripped.occurrences)) {
        if (occ.reminderLeadMinutes === null) {
          delete (occ as unknown as Record<string, unknown>).reminderLeadMinutes;
        }
      }
      stripped._meta.mirrorRevisionToken = 'rev_restored_stripped';
      h.rtdbSink.setSnapshotExternally('student-1', stripped);
      const getRes = await h.callDo('GET', '/agenda');
      expect(getRes.status).toBe(200);
      expect(Number.isFinite(h.storage.alarmAtMs)).toBe(true);
      expect(h.storage.alarmAtMs).toBe(localDateTimeToUtcMs('2026-12-10', 11 * 60) - 15 * 60_000);
    }

    // 4. P1 #2b: A restore completed between initial read and RTDB mirror aborts with 409 RESTORE_CONFLICT (never overwrites restored snapshot)
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      await h.callDo('POST', '/agenda/events', {
        title: 'Pre-Backup Event',
        localDate: '2026-12-10',
        startMinute: 9 * 60,
        durationMinutes: 30,
      });
      const backupSnap = structuredClone(h.rtdbSink.mirroredAgendas.get('student-1')!);
      await h.callDo('POST', '/agenda/events', {
        title: 'Post-Backup Event',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 30,
      });
      // Restore completes right before mirrorAgenda executes
      h.rtdbSink.onBeforeMirror = () => {
        h.rtdbSink.setSnapshotExternally('student-1', backupSnap);
      };
      const raceSave = await h.callDo('POST', '/agenda/events', {
        title: 'Should Not Overwrite Restore',
        localDate: '2026-12-10',
        startMinute: 12 * 60,
        durationMinutes: 30,
      });
      expect(raceSave.status).toBe(409);
      expect(raceSave.json.code).toBe('RESTORE_CONFLICT');
      const liveTitles = Object.values(h.rtdbSink.mirroredAgendas.get('student-1')!.events).map((e) => e.title);
      expect(liveTitles).toEqual(['Pre-Backup Event']);
    }

    // 5. P1 #3: At 09:00, moving 10:00 two-day series to 08:00 rejects 409 (never silently drops today),
    //    and `all_upcoming` delete at exact 10:00 preserves the occurrence that just started!
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 9 * 60) });
      const created = await h.callDo('POST', '/agenda/events', {
        title: 'Morning Series',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 30,
        recurrence: { frequency: 'daily', maxOccurrences: 2 },
      });
      const eventId = (created.json.event as { eventId: string }).eventId;
      const movePast = await h.callDo('PATCH', `/agenda/events/${eventId}`, {
        scope: 'all_upcoming',
        localDate: '2026-12-10',
        startMinute: 8 * 60,
      });
      expect(movePast.status).toBe(409);
      expect(movePast.json.code).toBe('PAST_OCCURRENCE_IMMUTABLE');

      // At exact 10:00 start time, all_upcoming delete must preserve today's 10:00 occurrence and only delete tomorrow's
      h.setNowMs(localDateTimeToUtcMs('2026-12-10', 10 * 60));
      const del = await h.callDo('DELETE', `/agenda/events/${eventId}`, { scope: 'all_upcoming' });
      expect(del.status).toBe(200);
      expect(del.json.preservedPastCount).toBe(1);
      expect((del.json.deletedOccurrenceIds as string[])).toHaveLength(1);
    }

    // 6. P1 #5 & P2 #2: Moving a series preserves opted-out reminder override by occurrence position,
    //    and title-only series edit preserves per-occurrence custom startMinute & durationMinutes!
    {
      const h = createHarness({ initialNowMs: localDateTimeToUtcMs('2026-12-10', 8 * 60) });
      const created = await h.callDo('POST', '/agenda/events', {
        title: 'Daily Reading',
        localDate: '2026-12-10',
        startMinute: 10 * 60,
        durationMinutes: 30,
        recurrence: { frequency: 'daily', maxOccurrences: 2 },
        reminderLeadMinutes: 15,
      });
      const eventId = (created.json.event as { eventId: string }).eventId;
      const occs = created.json.occurrences as Array<{ occurrenceId: string; localDate: string }>;
      // Customize occurrence #2: disable reminder + move to 12:00 for 60m
      await h.callDo('PATCH', `/agenda/events/${eventId}`, {
        scope: 'this_occurrence',
        occurrenceId: occs[1].occurrenceId,
        startMinute: 12 * 60,
        durationMinutes: 60,
        reminderLeadMinutes: null,
      });
      // Title-only rename across all_upcoming preserves 12:00 / 60m and null reminder on occurrence #2!
      const renamed = await h.callDo('PATCH', `/agenda/events/${eventId}`, {
        scope: 'all_upcoming',
        title: 'Daily Reading Renamed',
      });
      expect(renamed.status).toBe(200);
      const renamedOccs = (renamed.json.occurrences as Array<{ startMinute: number; durationMinutes: number; reminderLeadMinutes: number | null }>);
      expect(renamedOccs[0]).toMatchObject({ startMinute: 10 * 60, durationMinutes: 30, reminderLeadMinutes: 15 });
      expect(renamedOccs[1]).toMatchObject({ startMinute: 12 * 60, durationMinutes: 60, reminderLeadMinutes: null });

      // Shift series to new dates (2026-12-12, 2026-12-13) omitting reminderLeadMinutes -> occurrence #2 stays opted out (null)!
      const shifted = await h.callDo('PATCH', `/agenda/events/${eventId}`, {
        scope: 'all_upcoming',
        localDate: '2026-12-12',
      });
      expect(shifted.status).toBe(200);
      const shiftedOccs = (shifted.json.occurrences as Array<{ localDate: string; reminderLeadMinutes: number | null }>);
      expect(shiftedOccs[0]).toMatchObject({ localDate: '2026-12-12', reminderLeadMinutes: 15 });
      expect(shiftedOccs[1]).toMatchObject({ localDate: '2026-12-13', reminderLeadMinutes: null });
    }
  });
});

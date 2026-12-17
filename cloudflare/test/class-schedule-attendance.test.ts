import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTeacherScheduleWorker,
  tick,
  type TeacherScheduleWorkerEnv,
} from '../teacher-schedule-worker.ts';
import {
  createFirebaseTeacherScheduleStore,
  type ScheduleStore,
} from '../teacher-schedule-store.ts';

vi.mock('../notification-firestore-auth.ts', () => ({ token: async () => 'mock-oauth-token' }));

/**
 * Full-fidelity in-memory Firebase RTDB + Firestore HTTP backend that exercises
 * the real `createFirebaseTeacherScheduleStore` (subrequest counter, ETag CAS,
 * `If-Match: null_etag`, atomic `PATCH /.json`, query filtering, request cache).
 */
function createMockFirebaseHarness(options: {
  subrequestLimit?: number;
  generateClassCode?: () => string;
  onFetch?: (info: { method: string; url: string; path: string }) => void;
} = {}) {
  const rtdb: Record<string, any> = {
    users: {
      t1: { role: 'teacher', status: 'active', displayName: 'Ms Linh' },
      t2: { role: 'teacher', status: 'active', displayName: 'Mr Nam' },
      admin1: { role: 'super_admin', status: 'active', displayName: 'Admin' },
      s1: { role: 'student', status: 'active', displayName: 'An' },
      s2: { role: 'student', status: 'active', displayName: 'Binh' },
      s3: {
        role: 'student',
        status: 'active',
        displayName: 'Chi',
        preferences: { notifications: { teacherAlerts: false } },
      },
      outsider: { role: 'student', status: 'active', displayName: 'Outsider' },
    },
    classes: {},
    game_sessions: {},
    student_classes: {},
    student_teacher_assignments: {},
    class_course_links: {},
    course_enrollments: {},
    class_attendance: {},
    notifications: {},
    teacher_schedules: {
      events: {},
      history: {},
      reminders: {},
      operations: {},
      lesson_notes: {},
    },
    system_flags: {
      restore_in_progress: false,
      restore_epoch: 1,
    },
  };

  const firestoreGroups: Array<{ id: string; teacherId: string; name: string; studentIds: string[] }> = [];
  const etags = new Map<string, number>();
  let totalFetches = 0;
  let lastStore: ScheduleStore | null = null;

  function getPath(segments: string[]): any {
    let cur: any = rtdb;
    for (const seg of segments) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[seg];
    }
    return cur === undefined ? null : cur;
  }

  function setPath(segments: string[], value: any): void {
    if (segments.length === 0) return;
    let cur: any = rtdb;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i];
      if (!cur[seg] || typeof cur[seg] !== 'object') cur[seg] = {};
      cur = cur[seg];
    }
    const last = segments[segments.length - 1];
    if (value === null || value === undefined) {
      delete cur[last];
    } else {
      cur[last] = structuredClone(value);
    }
    const full = segments.join('/');
    etags.set(full, (etags.get(full) ?? 0) + 1);
    // Also bump parent path ETags so parent snapshots reflect child updates
    for (let i = 1; i < segments.length; i += 1) {
      const prefix = segments.slice(0, i).join('/');
      etags.set(prefix, (etags.get(prefix) ?? 0) + 1);
    }
  }

  function etagFor(path: string): string {
    return `etag_${path}_${etags.get(path) ?? 0}`;
  }

  const fetcher: typeof fetch = async (input, init = {}) => {
    totalFetches += 1;
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(rawUrl);
    const method = (init.method || 'GET').toUpperCase();

    if (parsed.pathname.endsWith(':runQuery')) {
      options.onFetch?.({ method, url: rawUrl, path: ':runQuery' });
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const filter = body?.structuredQuery?.where?.fieldFilter;
      const fieldPath = filter?.field?.fieldPath;
      const op = filter?.op;
      const val = filter?.value?.stringValue;

      const matched = firestoreGroups.filter((g) => {
        if (fieldPath === 'teacherId' && op === 'EQUAL') return g.teacherId === val;
        if (fieldPath === 'studentIds' && op === 'ARRAY_CONTAINS') return g.studentIds.includes(val);
        return false;
      });
      return Response.json(
        matched.map((g) => ({
          document: {
            name: `projects/demo-luyentap-local/databases/(default)/documents/student_groups/${g.id}`,
            fields: {
              teacherId: { stringValue: g.teacherId },
              name: { stringValue: g.name },
              studentIds: { arrayValue: { values: g.studentIds.map((id) => ({ stringValue: id })) } },
            },
          },
        })),
      );
    }

    const cleanPath = parsed.pathname.replace(/^\/+/u, '').replace(/\.json$/u, '');
    const segments = cleanPath ? cleanPath.split('/').map(decodeURIComponent) : [];
    options.onFetch?.({ method, url: rawUrl, path: cleanPath });

    if (method === 'GET') {
      let value = getPath(segments);
      const orderBy = parsed.searchParams.get('orderBy');
      const equalTo = parsed.searchParams.get('equalTo');
      if (orderBy && equalTo && value && typeof value === 'object') {
        const field = JSON.parse(orderBy);
        const expected = JSON.parse(equalTo);
        const filtered: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
          if (v && typeof v === 'object' && (v as any)[field] === expected) {
            filtered[k] = v;
          }
        }
        value = filtered;
      }
      return Response.json(structuredClone(value), {
        headers: { etag: etagFor(cleanPath) },
      });
    }

    if (method === 'PUT') {
      const headers = new Headers(init.headers);
      const ifMatch = headers.get('If-Match');
      const current = getPath(segments);
      if (ifMatch === 'null_etag') {
        if (current !== null) return new Response(null, { status: 412 });
      } else if (ifMatch && ifMatch !== etagFor(cleanPath)) {
        return new Response(null, { status: 412 });
      }
      const nextVal = init.body ? JSON.parse(String(init.body)) : null;
      setPath(segments, nextVal);
      return Response.json(nextVal);
    }

    if (method === 'PATCH') {
      const updates = init.body ? (JSON.parse(String(init.body)) as Record<string, any>) : {};
      for (const [relPath, val] of Object.entries(updates)) {
        setPath(relPath.split('/').filter(Boolean), val);
      }
      return Response.json(updates);
    }

    return new Response(null, { status: 405 });
  };

  function makeStore(limit = options.subrequestLimit): ScheduleStore {
    const store = createFirebaseTeacherScheduleStore(
      {
        FIREBASE_DB_URL: 'http://127.0.0.1:10204',
        FIREBASE_PROJECT_ID: 'demo-luyentap-local',
        LOCAL_EMULATOR_AUTH: 'true',
        FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1:10205',
      },
      fetcher,
      limit !== undefined ? { subrequestLimit: limit } : {},
    );
    lastStore = store;
    return store;
  }

  async function call(
    uid: string,
    path: string,
    body?: unknown,
    method = body !== undefined ? 'POST' : 'GET',
    subrequestLimit?: number,
  ) {
    const store = makeStore(subrequestLimit ?? options.subrequestLimit);
    const worker = createTeacherScheduleWorker({
      FIREBASE_DB_URL: 'http://127.0.0.1:10204',
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true',
      FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1:10205',
      SCHEDULE_STORE: store,
      verifyTeacherToken: async (token: string) => ({ uid: token }),
      generateClassCode: options.generateClassCode,
    } as TeacherScheduleWorkerEnv);

    const response = await worker.fetch(
      new Request(`https://worker.test${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${uid}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
    const data = (await response.json()) as Record<string, any>;
    return { status: response.status, data, subrequestsUsed: store.budget.used };
  }

  function enrollStudent(classId: string, studentUid: string, name: string, joinedAt: number, status: 'active' | 'pending_approval' | 'removed' = 'active') {
    if (!rtdb.classes[classId].students) rtdb.classes[classId].students = {};
    rtdb.classes[classId].students[studentUid] = {
      id: studentUid,
      uid: studentUid,
      name,
      status,
      joinedAt,
      lastActiveAt: joinedAt,
      isOnline: false,
    };
    if (!rtdb.student_classes[studentUid]) rtdb.student_classes[studentUid] = {};
    rtdb.student_classes[studentUid][classId] = { joinedAt, status };
  }

  return {
    rtdb,
    firestoreGroups,
    makeStore,
    call,
    enrollStudent,
    setPath,
    getTotalFetches: () => totalFetches,
    getLastStore: () => lastStore,
  };
}

const DEFAULT_SLOT = {
  slotId: 'mwf',
  weekdays: [1, 3, 5] as const,
  startMinute: 540, // 09:00 VN
  durationMinutes: 90,
};

describe('class schedule & attendance worker suite', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 2030-01-01T00:00:00Z = 2030-01-01 07:00 GMT+7 (Tuesday)
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects generic PATCH /schedule/events/:id with 409 CLASS_OWNED for class-owned events', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-create-owned',
      classCode: 'CLS101',
      name: 'IELTS 6.5',
      term: { startDate: '2030-01-02', endDate: '2030-01-31' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 30, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);
    const eventId = created.data.events[0].eventId;

    const patchRes = await h.call(
      't1',
      `/schedule/events/${eventId}`,
      {
        title: 'Hacked title',
        localDate: '2030-01-04',
        startMinute: 600,
        durationMinutes: 60,
        scope: 'this_occurrence',
        occurrenceId: `${eventId}__2030-01-02`,
        expectedUpdatedAtMs: created.data.events[0].updatedAtMs,
      },
      'PATCH',
    );
    expect(patchRes.status).toBe(409);
    expect(patchRes.data.code).toBe('CLASS_OWNED');
  });

  it('POST /schedule/classes/create handles idempotency replay, IDEMPOTENCY_CONFLICT, code collision retry, and abandoned reserved stub recovery', async () => {
    let codeSeq = 0;
    const codes = ['TAKEN1', 'TAKEN2', 'FRESH3'];
    const h = createMockFirebaseHarness({
      generateClassCode: () => codes[codeSeq++] ?? 'FALLBK',
    });
    // Pre-occupy first 2 generated codes
    h.rtdb.classes.TAKEN1 = { id: 'TAKEN1', createdBy: 't2', status: 'active', name: 'Other 1' };
    h.rtdb.classes.TAKEN2 = { id: 'TAKEN2', createdBy: 't2', status: 'active', name: 'Other 2' };

    const payload = {
      operationId: 'op-create-1',
      name: 'Reading Pro',
      term: { startDate: '2030-01-02', endDate: '2030-01-31' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 25, allowLateJoin: true, requireEmail: false },
    };

    const first = await h.call('t1', '/schedule/classes/create', payload);
    expect(first.status).toBe(201);
    expect(first.data.classCode).toBe('FRESH3');
    expect(h.rtdb.classes.FRESH3.status).toBe('active');
    expect(h.rtdb.classes.FRESH3.scheduleRevision).toBe(1);
    expect(h.rtdb.game_sessions.FRESH3.classId).toBe('FRESH3');

    // Exact replay returns 201 with same classCode
    const replay = await h.call('t1', '/schedule/classes/create', payload);
    expect(replay.status).toBe(201);
    expect(replay.data.classCode).toBe('FRESH3');

    // Different payload with same operationId returns 409 IDEMPOTENCY_CONFLICT
    const conflict = await h.call('t1', '/schedule/classes/create', {
      ...payload,
      name: 'Different Name',
    });
    expect(conflict.status).toBe(409);
    expect(conflict.data.code).toBe('IDEMPOTENCY_CONFLICT');

    // Abandoned reserved stub (> 5 min old) is hidden from GET /schedule and swept by tick()
    const staleAt = Date.now() - 10 * 60 * 1000;
    h.rtdb.classes.STUB99 = {
      _reservedByOperationId: 'op-abandoned',
      _reservedAtMs: staleAt,
      createdBy: 't1',
    };
    h.rtdb.teacher_schedules.operations.t1['op-abandoned'] = {
      operationId: 'op-abandoned',
      ownerUid: 't1',
      kind: 'class_create',
      payloadHash: 'abc',
      phase: 'reserved',
      classCode: 'STUB99',
      createdAtMs: staleAt,
      updatedAtMs: staleAt,
    };

    const sched = await h.call('t1', '/schedule');
    expect(sched.status).toBe(200);
    expect(sched.data.classes.STUB99).toBeUndefined();

    await tick(h.makeStore(), Date.now());
    expect(h.rtdb.classes.STUB99).toBeUndefined();
    expect(h.rtdb.teacher_schedules.operations.t1['op-abandoned']).toBeUndefined();
  });

  it('PUT /schedule/classes/:id performs 3-step migration, rejects STALE_OPERATION, recovers migrating crashes, and allows paused edits', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-c1',
      classCode: 'MIG001',
      name: 'Grammar',
      term: { startDate: '2030-01-02', endDate: '2030-01-31' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 30, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);
    h.enrollStudent('MIG001', 's1', 'An', Date.parse('2029-12-20T00:00:00Z'));

    const oldEventId = created.data.events[0].eventId;
    const futureOccId = `${oldEventId}__2030-01-16`; // Wed Jan 16
    // Pre-excuse s1 on Jan 16 and set a custom reminder
    const preExcuse = await h.call(
      't1',
      `/attendance/classes/MIG001/${futureOccId}`,
      {
        operationId: 'op-preexcuse-1',
        records: { s1: { status: 'excused', note: 'Family trip' } },
        rollCallTaken: false,
      },
      'PUT',
    );
    expect(preExcuse.status).toBe(200);
    h.rtdb.teacher_schedules.reminders.s1 = { [futureOccId]: 30 };

    // Stale expectedScheduleRevision -> 409 STALE_OPERATION
    const staleRes = await h.call(
      't1',
      '/schedule/classes/MIG001',
      {
        operationId: 'op-upd-stale',
        expectedScheduleRevision: 99,
        effectiveFrom: '2030-01-14',
        schedule: { slots: [{ ...DEFAULT_SLOT, startMinute: 600 }] },
      },
      'PUT',
    );
    expect(staleRes.status).toBe(409);
    expect(staleRes.data.code).toBe('STALE_OPERATION');

    // Pause class first — verify PUT is STILL allowed on paused classes!
    const pauseRes = await h.call('t1', '/schedule/classes/MIG001/lifecycle', {
      operationId: 'op-pause-1',
      action: 'pause',
    });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.data.status).toBe('paused');

    // Valid 3-step update on paused class effective 2030-01-14
    const updated = await h.call(
      't1',
      '/schedule/classes/MIG001',
      {
        operationId: 'op-upd-1',
        expectedScheduleRevision: 1,
        effectiveFrom: '2030-01-14',
        schedule: { slots: [{ ...DEFAULT_SLOT, startMinute: 600 }] },
      },
      'PUT',
    );
    expect(updated.status).toBe(200);
    expect(updated.data.scheduleRevision).toBe(2);
    expect(updated.data.migratedAttendanceCount).toBe(1);
    expect(updated.data.migratedReminderCount).toBe(1);

    // Verify pre-excused attendance & reminder moved to new occurrenceId and old key nulled
    const newEvent = updated.data.events.find((e: any) => e.localDate === '2030-01-14');
    const newOccId = `${newEvent.eventId}__2030-01-16`;
    expect(h.rtdb.class_attendance.MIG001[newOccId].records.s1.status).toBe('excused');
    expect(h.rtdb.class_attendance.MIG001[futureOccId]).toBeUndefined();
    expect(h.rtdb.teacher_schedules.reminders.s1[newOccId]).toBe(30);
    expect(h.rtdb.teacher_schedules.reminders.s1[futureOccId]).toBeUndefined();

    // Simulate crash after Step 2 (events swapped, receipt still `migrating`, finalizePatch not yet applied)
    const crashOpId = 'op-crash-mig';
    const crashReq = {
      operationId: crashOpId,
      expectedScheduleRevision: 2,
      effectiveFrom: '2030-01-21',
      schedule: { slots: [{ ...DEFAULT_SLOT, startMinute: 660 }] },
    };
    const fakeNewEvId = 'cls_MIG001_mwf_20300121';
    h.rtdb.teacher_schedules.events.t1[fakeNewEvId] = {
      ...newEvent,
      eventId: fakeNewEvId,
      localDate: '2030-01-21',
      startMinute: 660,
    };
    const oldTime = Date.now() - 5 * 60 * 1000;
    h.rtdb.teacher_schedules.operations.t1[crashOpId] = {
      operationId: crashOpId,
      ownerUid: 't1',
      kind: 'class_update',
      payloadHash: 'dummy-for-tick',
      phase: 'migrating',
      classId: 'MIG001',
      expectedScheduleRevision: 2,
      migrationPlan: {
        classId: 'MIG001',
        expectedScheduleRevision: 2,
        nextEventIds: [fakeNewEvId],
        copiedAttendanceKeys: [],
        copiedReminderKeys: [],
        finalizePatch: {
          'classes/MIG001/scheduleRevision': 3,
          [`teacher_schedules/operations/t1/${crashOpId}`]: {
            operationId: crashOpId,
            ownerUid: 't1',
            kind: 'class_update',
            payloadHash: 'dummy-for-tick',
            phase: 'committed',
            classId: 'MIG001',
            response: { classId: 'MIG001', scheduleRevision: 3 },
            responseStatus: 200,
            createdAtMs: oldTime,
            updatedAtMs: Date.now(),
          },
        },
        response: { classId: 'MIG001', scheduleRevision: 3 },
      },
      createdAtMs: oldTime,
      updatedAtMs: oldTime,
    };

    // tick() sweeps abandoned migrating (>2m) and finishes Step 3 idempotently!
    await tick(h.makeStore(), Date.now());
    expect(h.rtdb.classes.MIG001.scheduleRevision).toBe(3);
    expect(h.rtdb.teacher_schedules.operations.t1[crashOpId].phase).toBe('committed');
    expect(crashReq.operationId).toBe(crashOpId);
  });

  it('lifecycle pause->resume & archive->restore materialize off exceptions preserving attended sessions, and delete cleans student_classes while keeping game_sessions', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-life-create',
      classCode: 'LIFE01',
      name: 'Speaking Lab',
      // Mon Jan 7, Wed Jan 9, Fri Jan 11, Mon Jan 14
      term: { startDate: '2030-01-07', endDate: '2030-01-21' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);
    const evId = created.data.events[0].eventId;
    h.enrollStudent('LIFE01', 's1', 'An', Date.parse('2030-01-01T00:00:00Z'));

    // Move to Mon Jan 7 10:00 VN (session at 09:00 VN already started & took attendance!)
    vi.setSystemTime(new Date('2030-01-07T03:00:00Z')); // 10:00 GMT+7
    const attJan7 = await h.call(
      't1',
      `/attendance/classes/LIFE01/${evId}__2030-01-07`,
      {
        operationId: 'op-att-jan7',
        records: { s1: { status: 'present' } },
        rollCallTaken: true,
      },
      'PUT',
    );
    expect(attJan7.status).toBe(200);

    // Pause on Mon Jan 7 at 10:30 VN (does NOT materialize exceptions at pause time)
    vi.setSystemTime(new Date('2030-01-07T03:30:00Z'));
    const paused = await h.call('t1', '/schedule/classes/LIFE01/lifecycle', {
      operationId: 'op-life-pause',
      action: 'pause',
    });
    expect(paused.status).toBe(200);
    expect(paused.data.materializedOffCount).toBe(0);
    expect(h.rtdb.classes.LIFE01.pausedAtMs).toBe(Date.now());

    // Advance to Sat Jan 12 10:00 VN (skipped Wed Jan 9 and Fri Jan 11) and resume
    vi.setSystemTime(new Date('2030-01-12T03:00:00Z'));
    const resumed = await h.call('t1', '/schedule/classes/LIFE01/lifecycle', {
      operationId: 'op-life-resume',
      action: 'resume',
    });
    expect(resumed.status).toBe(200);
    expect(resumed.data.status).toBe('active');
    expect(resumed.data.materializedOffCount).toBe(2);
    const ex = h.rtdb.teacher_schedules.events.t1[evId].exceptions;
    expect(ex['2030-01-07']).toBeUndefined(); // Attended session preserved!
    expect(ex['2030-01-09']).toMatchObject({ kind: 'off', canceled: true, reason: 'Class paused' });
    expect(ex['2030-01-11']).toMatchObject({ kind: 'off', canceled: true, reason: 'Class paused' });

    // Archive on Jan 13, then restore AFTER term end (Jan 25) -> transitions to completed!
    vi.setSystemTime(new Date('2030-01-13T00:00:00Z'));
    const archived = await h.call('t1', '/schedule/classes/LIFE01/lifecycle', {
      operationId: 'op-life-archive',
      action: 'archive',
    });
    expect(archived.status).toBe(200);
    expect(archived.data.status).toBe('archived');

    vi.setSystemTime(new Date('2030-01-25T00:00:00Z'));
    const restored = await h.call('t1', '/schedule/classes/LIFE01/lifecycle', {
      operationId: 'op-life-restore',
      action: 'restore',
    });
    expect(restored.status).toBe(200);
    expect(restored.data.status).toBe('completed');
    expect(restored.data.materializedOffCount).toBeGreaterThanOrEqual(4); // Jan 14, 16, 18, 21

    // Delete marks deleted, nulls student_classes/{s1}/LIFE01, leaves game_sessions untouched
    const deleted = await h.call('t1', '/schedule/classes/LIFE01/lifecycle', {
      operationId: 'op-life-delete',
      action: 'delete',
    });
    expect(deleted.status).toBe(200);
    expect(deleted.data.status).toBe('deleted');
    expect(h.rtdb.classes.LIFE01.status).toBe('deleted');
    expect(h.rtdb.student_classes.s1.LIFE01).toBeUndefined();
    expect(h.rtdb.game_sessions.LIFE01).toBeDefined();
  });

  it('POST /schedule/classes/:id/extend atomically updates expiring links & reactivates course_enrollments while preserving expiresAt === 0', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-ext-create',
      classCode: 'EXT001',
      name: 'Writing Band 7',
      term: { startDate: '2030-01-02', endDate: '2030-01-15' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);
    const oldEndAtMs = created.data.term.endAtMs;

    // Seed two linked courses: one expiring/expired, one permanent (expiresAt === 0)
    h.rtdb.class_course_links.linkExp = {
      id: 'linkExp',
      classId: 'EXT001',
      courseId: 'courseCopy1',
      originalCourseId: 'orig1',
      expiresAt: oldEndAtMs,
      isAutoEnroll: true,
    };
    h.rtdb.class_course_links.linkPerm = {
      id: 'linkPerm',
      classId: 'EXT001',
      courseId: 'courseCopy2',
      originalCourseId: 'orig2',
      expiresAt: 0,
      isAutoEnroll: true,
    };
    h.rtdb.course_enrollments.enr1 = {
      id: 'enr1',
      studentId: 's1',
      courseId: 'courseCopy1',
      sourceClassId: 'EXT001',
      status: 'expired',
      expiresAt: oldEndAtMs,
    };
    h.rtdb.course_enrollments.enrOtherClass = {
      id: 'enrOtherClass',
      studentId: 's2',
      courseId: 'courseCopy1',
      sourceClassId: 'OTHER',
      status: 'expired',
      expiresAt: oldEndAtMs,
    };

    // Advance past old term end so class is completed
    vi.setSystemTime(new Date('2030-01-20T00:00:00Z'));
    h.rtdb.classes.EXT001.status = 'completed';

    const ext = await h.call('t1', '/schedule/classes/EXT001/extend', {
      operationId: 'op-ext-1',
      customEndDate: '2030-02-28',
      extendLinkedCourses: true,
    });
    expect(ext.status).toBe(200);
    expect(ext.data.status).toBe('active');
    expect(ext.data.extendedCourseLinksCount).toBe(1);
    expect(ext.data.extendedCourseEnrollmentsCount).toBe(1);

    const newEndAtMs = ext.data.term.endAtMs;
    expect(h.rtdb.class_course_links.linkExp.expiresAt).toBe(newEndAtMs);
    expect(h.rtdb.class_course_links.linkPerm.expiresAt).toBe(0); // Preserved!
    expect(h.rtdb.course_enrollments.enr1.expiresAt).toBe(newEndAtMs);
    expect(h.rtdb.course_enrollments.enr1.status).toBe('active'); // Reactivated!
    expect(h.rtdb.course_enrollments.enrOtherClass.status).toBe('expired'); // Untouched!

    // Paused class stays paused after extend
    h.rtdb.classes.EXT001.status = 'paused';
    const extPaused = await h.call('t1', '/schedule/classes/EXT001/extend', {
      operationId: 'op-ext-paused',
      customEndDate: '2030-03-15',
    });
    expect(extPaused.status).toBe(200);
    expect(extPaused.data.status).toBe('paused');

    // Archived class rejected with 409
    h.rtdb.classes.EXT001.status = 'archived';
    const extArchived = await h.call('t1', '/schedule/classes/EXT001/extend', {
      operationId: 'op-ext-archived',
      customEndDate: '2030-03-31',
    });
    expect(extArchived.status).toBe(409);
  });

  it('POST /schedule/classes/:id/exceptions covers all 6 actions, SESSION_HAS_ATTENDANCE, MAKEUP_IN_USE, OVERLAP_CONFLICT, SHARED_CONFLICT + override, and batched notifyMany', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-exc-c1',
      classCode: 'EXC001',
      name: 'Listening',
      term: { startDate: '2030-01-07', endDate: '2030-01-25' },
      schedule: { slots: [DEFAULT_SLOT] }, // Mon/Wed/Fri 09:00-10:30
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);
    const evId = created.data.events[0].eventId;
    h.enrollStudent('EXC001', 's1', 'An', Date.parse('2030-01-01T00:00:00Z'));
    h.enrollStudent('EXC001', 's3', 'Chi', Date.parse('2030-01-01T00:00:00Z')); // opted out of alerts

    // Teacher t2 has a class with s1 on Tuesday Jan 8 at 14:00-15:30
    const t2Created = await h.call('t2', '/schedule/classes/create', {
      operationId: 'op-t2-c1',
      classCode: 'T2CLS1',
      name: 'Physics',
      term: { startDate: '2030-01-08', endDate: '2030-01-22' },
      schedule: { slots: [{ slotId: 'tue', weekdays: [2], startMinute: 840, durationMinutes: 90 }] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(t2Created.status).toBe(201);
    h.enrollStudent('T2CLS1', 's1', 'An', Date.parse('2030-01-01T00:00:00Z'));

    // 1. day_off with atomic paired makeup on Thu Jan 10 14:00
    const dayOff = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-dayoff',
      action: 'day_off',
      occurrenceId: `${evId}__2030-01-07`,
      reason: 'Holiday',
      pairedMakeup: { localDate: '2030-01-10', startMinute: 840, durationMinutes: 90 },
      notifyStudents: true,
    });
    expect(dayOff.status).toBe(200);
    expect(dayOff.data.createdEvents).toHaveLength(1);
    expect(dayOff.data.notifications.notifiedCount).toBe(2); // s1 gets canceled + created
    expect(dayOff.data.notifications.skippedCount).toBe(2); // s3 opted out of both
    const makeupEventId = dayOff.data.createdEvents[0].eventId;
    const makeupOccId = `${makeupEventId}__2030-01-10`;

    // 2. restore_day_off blocked with 409 MAKEUP_IN_USE while makeup is active
    const restoreBlocked = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-restore-blocked',
      action: 'restore_day_off',
      occurrenceId: `${evId}__2030-01-07`,
    });
    expect(restoreBlocked.status).toBe(409);
    expect(restoreBlocked.data.code).toBe('MAKEUP_IN_USE');
    expect(restoreBlocked.data.linkedMakeupEventId).toBe(makeupEventId);

    // 3. cancel_adhoc removes the makeup and unlinks back-pointer
    const cancelAdhoc = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-cancel-makeup',
      action: 'cancel_adhoc',
      occurrenceId: makeupOccId,
    });
    expect(cancelAdhoc.status).toBe(200);

    // Now restore_day_off succeeds!
    const restoreOk = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-restore-ok',
      action: 'restore_day_off',
      occurrenceId: `${evId}__2030-01-07`,
    });
    expect(restoreOk.status).toBe(200);

    // 4. extra session overlapping teacher's own Wed Jan 9 09:00 -> 409 OVERLAP_CONFLICT even with override
    const selfOverlap = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-self-overlap',
      action: 'extra',
      localDate: '2030-01-09',
      startMinute: 540,
      durationMinutes: 60,
      override: true,
    });
    expect(selfOverlap.status).toBe(409);
    expect(selfOverlap.data.code).toBe('OVERLAP_CONFLICT');

    // 5. extra session overlapping t2's Tue Jan 8 14:00 (shared student s1) -> 409 SHARED_CONFLICT, succeeds with override
    const sharedConflict = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-shared-1',
      action: 'extra',
      localDate: '2030-01-08',
      startMinute: 840,
      durationMinutes: 60,
    });
    expect(sharedConflict.status).toBe(409);
    expect(sharedConflict.data.code).toBe('SHARED_CONFLICT');

    const sharedOverride = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-shared-2',
      action: 'extra',
      localDate: '2030-01-08',
      startMinute: 840,
      durationMinutes: 60,
      override: true,
    });
    expect(sharedOverride.status).toBe(200);

    // 6. reschedule Wed Jan 9 to Thu Jan 10 16:00 (preserves occurrenceId)
    const rescheduled = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-resched',
      action: 'reschedule',
      occurrenceId: `${evId}__2030-01-09`,
      localDate: '2030-01-10',
      startMinute: 960,
      durationMinutes: 90,
      reason: 'Room maintenance',
    });
    expect(rescheduled.status).toBe(200);
    expect(rescheduled.data.affectedOccurrences[0].occurrenceId).toBe(`${evId}__2030-01-09`);
    expect(rescheduled.data.affectedOccurrences[0].localDate).toBe('2030-01-10');

    // Standalone makeup action
    const standaloneMakeup = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-makeup',
      action: 'makeup',
      localDate: '2030-01-12',
      startMinute: 600,
      durationMinutes: 60,
    });
    expect(standaloneMakeup.status).toBe(200);

    // SESSION_HAS_ATTENDANCE blocks day_off once attendance is recorded
    await h.call(
      't1',
      `/attendance/classes/EXC001/${evId}__2030-01-11`,
      {
        operationId: 'op-pre-att',
        records: { s1: { status: 'excused' } },
        rollCallTaken: false,
      },
      'PUT',
    );
    const blockedDayOff = await h.call('t1', '/schedule/classes/EXC001/exceptions', {
      operationId: 'op-ex-blocked-att',
      action: 'day_off',
      occurrenceId: `${evId}__2030-01-11`,
    });
    expect(blockedDayOff.status).toBe(409);
    expect(blockedDayOff.data.code).toBe('SESSION_HAS_ATTENDANCE');
  });

  it('attendance GET/PUT enforces upcoming excused-only, snapshots removed student names, CAS-overwrites stale [!], and rejects SESSION_CANCELED & STALE_OPERATION', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-att-c1',
      classCode: 'ATT001',
      name: 'IELTS Core',
      term: { startDate: '2030-01-02', endDate: '2030-01-15' },
      schedule: { slots: [DEFAULT_SLOT] }, // Wed Jan 2, Fri Jan 4
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    const evId = created.data.events[0].eventId;
    const occJan2 = `${evId}__2030-01-02`;
    const occJan4 = `${evId}__2030-01-04`;
    h.enrollStudent('ATT001', 's1', 'Nguyen An', Date.parse('2029-12-25T00:00:00Z'));
    h.enrollStudent('ATT001', 's2', 'Tran Binh', Date.parse('2029-12-25T00:00:00Z'));

    // Upcoming Jan 4: present is rejected with 400 UPCOMING_EXCUSED_ONLY
    const badUpcoming = await h.call(
      't1',
      `/attendance/classes/ATT001/${occJan4}`,
      {
        operationId: 'op-up-bad',
        records: { s1: { status: 'present' } },
        rollCallTaken: true,
      },
      'PUT',
    );
    expect(badUpcoming.status).toBe(400);
    expect(badUpcoming.data.code).toBe('UPCOMING_EXCUSED_ONLY');

    // Upcoming Jan 4: excused succeeds with rollCallTaken: false, rosterSnapshot: null
    const okUpcoming = await h.call(
      't1',
      `/attendance/classes/ATT001/${occJan4}`,
      {
        operationId: 'op-up-ok',
        records: { s1: { status: 'excused', note: 'Doctor' } },
        rollCallTaken: true, // coerced to false for upcoming
      },
      'PUT',
    );
    expect(okUpcoming.status).toBe(200);
    expect(okUpcoming.data.attendance.rollCallTaken).toBe(false);
    expect(okUpcoming.data.attendance.rosterSnapshot).toBeNull();

    // Mark Jan 4 as day off? First mark Jan 7 as day off and verify PUT attendance returns 409 SESSION_CANCELED
    const occJan7 = `${evId}__2030-01-07`;
    await h.call('t1', '/schedule/classes/ATT001/exceptions', {
      operationId: 'op-off-jan7',
      action: 'day_off',
      occurrenceId: occJan7,
    });
    const canceledAtt = await h.call(
      't1',
      `/attendance/classes/ATT001/${occJan7}`,
      {
        operationId: 'op-att-canceled',
        records: { s1: { status: 'excused' } },
        rollCallTaken: false,
      },
      'PUT',
    );
    expect(canceledAtt.status).toBe(409);
    expect(canceledAtt.data.code).toBe('SESSION_CANCELED');

    // Advance past Jan 2 session start; seed stale ['!'] history sentinel
    vi.setSystemTime(new Date('2030-01-02T04:00:00Z')); // 11:00 VN
    h.rtdb.teacher_schedules.history[occJan2] = ['!'];

    const rollCall = await h.call(
      't1',
      `/attendance/classes/ATT001/${occJan2}`,
      {
        operationId: 'op-rc-jan2',
        expectedUpdatedAtMs: null,
        records: {
          s1: { status: 'present' },
          s2: { status: 'late', note: '10m' },
        },
        rollCallTaken: true,
      },
      'PUT',
    );
    expect(rollCall.status).toBe(200);
    expect(rollCall.data.overwroteStaleHistory).toBe(true);
    expect(h.rtdb.teacher_schedules.history[occJan2]).toEqual(['s1', 's2']);
    expect(rollCall.data.attendance.rosterSnapshot).toEqual([
      { id: 's1', name: 'Nguyen An' },
      { id: 's2', name: 'Tran Binh' },
    ]);

    // Stale expectedUpdatedAtMs -> 409 STALE_OPERATION
    const staleAtt = await h.call(
      't1',
      `/attendance/classes/ATT001/${occJan2}`,
      {
        operationId: 'op-rc-stale',
        expectedUpdatedAtMs: 12345,
        records: { s1: { status: 'absent' } },
        rollCallTaken: true,
      },
      'PUT',
    );
    expect(staleAtt.status).toBe(409);
    expect(staleAtt.data.code).toBe('STALE_OPERATION');

    // Hard-delete s2 from class roster and verify GET ledger STILL preserves "Tran Binh" from rosterSnapshot!
    delete h.rtdb.classes.ATT001.students.s2;
    const ledger = await h.call('t1', '/attendance/classes/ATT001');
    expect(ledger.status).toBe(200);
    const formerRow = ledger.data.students.find((r: any) => r.studentId === 's2');
    expect(formerRow).toBeDefined();
    expect(formerRow.name).toBe('Tran Binh');
    expect(formerRow.isFormer).toBe(true);
  });

  it('GET /attendance/classes/:id/me & lesson-notes enforce student isolation, bundling, archived/off rejections, and empty clear', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-me-c1',
      classCode: 'ME001',
      name: 'Vocab Studio',
      term: { startDate: '2030-01-02', endDate: '2030-01-10' },
      schedule: { slots: [DEFAULT_SLOT] }, // Jan 2, Jan 4, Jan 7, Jan 9
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    const evId = created.data.events[0].eventId;
    const occJan2 = `${evId}__2030-01-02`;
    const occJan4 = `${evId}__2030-01-04`;
    h.enrollStudent('ME001', 's1', 'An', Date.parse('2029-12-25T00:00:00Z'));
    h.enrollStudent('ME001', 's2', 'Binh', Date.parse('2029-12-25T00:00:00Z'));
    h.enrollStudent('ME001', 's3', 'Pending', Date.parse('2029-12-25T00:00:00Z'), 'pending_approval');

    vi.setSystemTime(new Date('2030-01-02T05:00:00Z'));
    await h.call(
      't1',
      `/attendance/classes/ME001/${occJan2}`,
      {
        operationId: 'op-me-rc',
        records: {
          s1: { status: 'present' },
          s2: { status: 'absent', note: 'Secret sibling note' },
        },
        rollCallTaken: true,
      },
      'PUT',
    );

    // Save lesson note on Jan 2
    const putNote = await h.call(
      't1',
      `/schedule/classes/ME001/lesson-notes/${occJan2}`,
      { operationId: 'op-note-1', text: '  Unit 4 reading practice  ' },
      'PUT',
    );
    expect(putNote.status).toBe(200);
    expect(putNote.data.lessonNote.text).toBe('Unit 4 reading practice');
    expect(h.rtdb.teacher_schedules.lesson_notes.ME001[occJan2].text).toBe('Unit 4 reading practice');

    // Enrolled student s1 accesses GET /attendance/classes/ME001/me (precedes student deny block!)
    const meRes = await h.call('s1', '/attendance/classes/ME001/me');
    expect(meRes.status).toBe(200);
    expect(meRes.data.studentId).toBe('s1');
    expect(meRes.data.lessonNotes[occJan2].text).toBe('Unit 4 reading practice');
    const serialized = JSON.stringify(meRes.data);
    expect(serialized).not.toContain('s2');
    expect(serialized).not.toContain('Binh');
    expect(serialized).not.toContain('Secret sibling note');

    // Direct GET /schedule/classes/ME001/lesson-notes allowed for enrolled student, denied for outsider & pending
    expect((await h.call('s1', '/schedule/classes/ME001/lesson-notes')).status).toBe(200);
    expect((await h.call('outsider', '/schedule/classes/ME001/lesson-notes')).status).toBe(403);
    expect((await h.call('s3', '/attendance/classes/ME001/me')).status).toBe(403);
    expect((await h.call('outsider', '/attendance/classes/ME001/me')).status).toBe(403);

    // Mark Jan 4 as day off -> PUT lesson note on off session returns 409 SESSION_CANCELED
    await h.call('t1', '/schedule/classes/ME001/exceptions', {
      operationId: 'op-me-off',
      action: 'day_off',
      occurrenceId: occJan4,
    });
    const offNote = await h.call(
      't1',
      `/schedule/classes/ME001/lesson-notes/${occJan4}`,
      { operationId: 'op-note-off', text: 'Should fail' },
      'PUT',
    );
    expect(offNote.status).toBe(409);
    expect(offNote.data.code).toBe('SESSION_CANCELED');

    // Empty text clears/deletes lesson note node
    const clearNote = await h.call(
      't1',
      `/schedule/classes/ME001/lesson-notes/${occJan2}`,
      { operationId: 'op-note-clear', text: '   ' },
      'PUT',
    );
    expect(clearNote.status).toBe(200);
    expect(clearNote.data.lessonNote).toBeNull();
    expect(h.rtdb.teacher_schedules.lesson_notes.ME001?.[occJan2]).toBeUndefined();

    // Term-managed completed class STILL permits student /me read
    vi.setSystemTime(new Date('2030-01-15T00:00:00Z'));
    const meCompleted = await h.call('s1', '/attendance/classes/ME001/me');
    expect(meCompleted.status).toBe(200);

    // Archived class rejects PUT lesson note with 409 and denies student /me
    h.rtdb.classes.ME001.status = 'archived';
    const archNote = await h.call(
      't1',
      `/schedule/classes/ME001/lesson-notes/${occJan2}`,
      { operationId: 'op-note-arch', text: 'Nope' },
      'PUT',
    );
    expect(archNote.status).toBe(409);
    expect((await h.call('s1', '/attendance/classes/ME001/me')).status).toBe(403);
  });

  it('super_admin resolves ownerUid = cls.createdBy and rejects conflicting ownerUid with 400', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-adm-c1',
      classCode: 'ADM001',
      name: 'Teacher T1 Class',
      term: { startDate: '2030-01-02', endDate: '2030-01-20' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);

    // super_admin reads class schedule (resolves t1's calendar!)
    const adminGet = await h.call('admin1', '/schedule/classes/ADM001');
    expect(adminGet.status).toBe(200);
    expect(adminGet.data.ownerUid).toBe('t1');
    expect(adminGet.data.slots).toHaveLength(1);

    // Conflicting ownerUid query param -> 400 INVALID_OWNER
    const badQuery = await h.call('admin1', '/schedule/classes/ADM001?ownerUid=t2');
    expect(badQuery.status).toBe(400);
    expect(badQuery.data.code).toBe('INVALID_OWNER');

    // Conflicting ownerUid body param -> 400 INVALID_OWNER
    const badBody = await h.call('admin1', '/schedule/classes/ADM001/lifecycle', {
      operationId: 'op-adm-bad',
      ownerUid: 't2',
      action: 'pause',
    });
    expect(badBody.status).toBe(400);
    expect(badBody.data.code).toBe('INVALID_OWNER');

    // Matching ownerUid (or omitted) succeeds for super_admin
    const adminPause = await h.call('admin1', '/schedule/classes/ADM001/lifecycle', {
      operationId: 'op-adm-pause',
      action: 'pause',
    });
    expect(adminPause.status).toBe(200);
    expect(h.rtdb.classes.ADM001.status).toBe('paused');
    expect(h.rtdb.teacher_schedules.operations.t1['op-adm-pause'].phase).toBe('committed');
  });

  it('aborts with 503 RESTORING when system_flags/restore_epoch changes mid-operation', async () => {
    let fenceReads = 0;
    const h = createMockFirebaseHarness({
      onFetch: ({ path }) => {
        if (path === 'system_flags') {
          fenceReads += 1;
          if (fenceReads === 2) {
            // Simulate restore starting & incrementing restore_epoch right before commit!
            h.rtdb.system_flags.restore_epoch = 2;
          }
        }
      },
    });

    const res = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-fence-race',
      classCode: 'FENCE1',
      name: 'Race Class',
      term: { startDate: '2030-01-02', endDate: '2030-01-20' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(res.status).toBe(503);
    expect(res.data.code).toBe('RESTORING');
    // Stub and receipt cleaned up cleanly!
    expect(h.rtdb.classes.FENCE1).toBeUndefined();
    expect(h.rtdb.teacher_schedules.operations.t1?.['op-fence-race']).toBeUndefined();
  });

  it('enforces 15-teacher & 30-student subrequest budgets (student GET <= 14, conflict pre-filter, tick <= 35, and 503 BUDGET_EXCEEDED fail-closed)', async () => {
    const profileFetches: string[] = [];
    const h = createMockFirebaseHarness({
      onFetch: ({ path }) => {
        if (path.startsWith('users/')) profileFetches.push(path);
      },
    });

    // Seed 15 teachers and 30 students
    for (let t = 1; t <= 15; t += 1) {
      const tId = `teacher_${t}`;
      h.rtdb.users[tId] = { role: 'teacher', status: 'active', displayName: `Teacher ${t}` };
      const cId = `CLS_${t}`;
      // Teacher 1 teaches Mon/Wed/Fri 09:00; Teacher 2 collides on Mon/Wed/Fri 09:00;
      // Teachers 3..15 teach on completely different non-overlapping hours/days!
      const startMinute = t <= 2 ? 540 : 660 + (t % 5) * 90;
      const weekdays = t <= 2 ? [1, 3, 5] : [2, 4];
      const res = await h.call(tId, '/schedule/classes/create', {
        operationId: `op-seed-${t}`,
        classCode: cId,
        name: `Class ${t}`,
        term: { startDate: '2030-01-02', endDate: '2030-01-31' },
        schedule: { slots: [{ slotId: 'main', weekdays, startMinute, durationMinutes: 60 }] },
        settings: { maxStudents: 50, allowLateJoin: true, requireEmail: false },
      });
      expect(res.status).toBe(201);
    }

    for (let s = 1; s <= 30; s += 1) {
      const sId = `stu_${s}`;
      h.rtdb.users[sId] = { role: 'student', status: 'active', displayName: `Student ${s}` };
      h.enrollStudent('CLS_1', sId, `Student ${s}`, Date.parse('2029-12-20T00:00:00Z'));
    }
    // Student 1 is also in Teacher 2's colliding class
    h.enrollStudent('CLS_2', 'stu_1', 'Student 1', Date.parse('2029-12-20T00:00:00Z'));
    // Add a stale ['!'] history entry and an old >365d history entry
    h.rtdb.teacher_schedules.history['old_ev__2028-01-01'] = ['stu_1'];
    h.rtdb.teacher_schedules.history['empty_ev__2030-01-01'] = ['!'];

    // 1. GET /schedule/student/stu_1 must stay <= 14 subrequests even with 15 teachers & 30 students!
    profileFetches.length = 0;
    const studentAgenda = await h.call('stu_1', '/schedule/student/stu_1');
    expect(studentAgenda.status).toBe(200);
    expect(studentAgenda.subrequestsUsed).toBeLessThanOrEqual(14);
    expect(studentAgenda.data.occurrences.length).toBeGreaterThan(0);
    // Cross-teacher conflict annotated cleanly
    expect(studentAgenda.data.occurrences.some((o: any) => Boolean(o.conflictTeacherName))).toBe(true);

    // 2. check-student-conflicts pre-filters in memory: NEVER fetches profiles for non-colliding teachers 3..15!
    profileFetches.length = 0;
    const conflictCheck = await h.call('teacher_1', '/schedule/classes/CLS_1/check-student-conflicts', {});
    expect(conflictCheck.status).toBe(200);
    expect(conflictCheck.data.conflicts.length).toBeGreaterThan(0);
    expect(conflictCheck.subrequestsUsed).toBeLessThanOrEqual(12);
    expect(profileFetches).toContain('users/teacher_2');
    for (let t = 3; t <= 15; t += 1) {
      expect(profileFetches).not.toContain(`users/teacher_${t}`);
    }

    // 3. Bounded round-robin tick() stays <= 35 subrequests, prunes >365d history, and transitions expired classes!
    vi.setSystemTime(new Date('2030-02-05T00:00:00Z')); // Past Jan 31 term end
    h.rtdb.classes.CLS_1.status = 'paused'; // Verify paused expired class ALSO transitions to completed!
    const tickStore = h.makeStore(35);
    await tick(tickStore, Date.now());
    expect(tickStore.budget.used).toBeLessThanOrEqual(35);
    expect(h.rtdb.teacher_schedules.tick_cursor).toBeDefined();
    expect(h.rtdb.teacher_schedules.history['old_ev__2028-01-01']).toBeUndefined(); // Pruned (>365d)!
    // Run additional ticks to finish sweeping all 15 teachers via cursor
    for (let round = 0; round < 5; round += 1) {
      const nextStore = h.makeStore(35);
      await tick(nextStore, Date.now());
      expect(nextStore.budget.used).toBeLessThanOrEqual(35);
    }
    expect(h.rtdb.classes.CLS_1.status).toBe('completed');
    expect(h.rtdb.classes.CLS_2.status).toBe('completed');

    // 4. Tight budget ceiling fails closed with 503 BUDGET_EXCEEDED BEFORE any partial write!
    const eventsBefore = structuredClone(h.rtdb.teacher_schedules.events.teacher_1);
    const budgetExceeded = await h.call(
      'teacher_1',
      '/schedule/classes/create',
      {
        operationId: 'op-budget-fail',
        classCode: 'BUDGET1',
        name: 'Should Fail Closed',
        term: { startDate: '2030-03-01', endDate: '2030-03-20' },
        schedule: { slots: [DEFAULT_SLOT] },
        settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
      },
      'POST',
      3, // Artificially tiny ceiling
    );
    expect(budgetExceeded.status).toBe(503);
    expect(budgetExceeded.data.code).toBe('BUDGET_EXCEEDED');
    expect(h.rtdb.classes.BUDGET1).toBeUndefined();
    expect(h.rtdb.teacher_schedules.events.teacher_1).toEqual(eventsBefore);
  });

  it('recovers from PUT migrating crash via same-operationId retry and cleans up copies on 412 CAS conflict', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-rec-c1',
      classCode: 'REC001',
      name: 'Recovery Class',
      term: { startDate: '2030-01-02', endDate: '2030-01-31' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    expect(created.status).toBe(201);
    const oldEv = created.data.events[0];
    const oldOccId = `${oldEv.eventId}__2030-01-16`;
    h.enrollStudent('REC001', 's1', 'An', Date.parse('2029-12-25T00:00:00Z'));

    // Pre-excuse Jan 16
    await h.call(
      't1',
      `/attendance/classes/REC001/${oldOccId}`,
      {
        operationId: 'op-rec-exc',
        records: { s1: { status: 'excused' } },
        rollCallTaken: false,
      },
      'PUT',
    );

    // Trigger 412 during Step 2 by bumping events/{t1} ETag right when migrating receipt is written!
    let injectedRace = false;
    const hRace = createMockFirebaseHarness({
      onFetch: ({ method, path }) => {
        if (!injectedRace && method === 'PATCH' && path === '') {
          injectedRace = true;
          hRace.setPath(['teacher_schedules', 'events', 't1', 'concurrent_other'], {
            eventId: 'concurrent_other',
            teacherId: 't1',
            title: 'Other',
            localDate: '2030-02-01',
            startMinute: 900,
            durationMinutes: 30,
            target: { kind: 'private' },
            recurrence: { frequency: 'none' },
            canceled: false,
            notifyStudents: false,
            createdAtMs: Date.now(),
            updatedAtMs: Date.now(),
          });
        }
      },
    });
    // Seed hRace class & pre-excused doc
    Object.assign(hRace.rtdb.classes, structuredClone(h.rtdb.classes));
    Object.assign(hRace.rtdb.teacher_schedules.events, structuredClone(h.rtdb.teacher_schedules.events));
    Object.assign(hRace.rtdb.class_attendance, structuredClone(h.rtdb.class_attendance));

    const raced = await hRace.call(
      't1',
      '/schedule/classes/REC001',
      {
        operationId: 'op-rec-412',
        expectedScheduleRevision: 1,
        effectiveFrom: '2030-01-14',
        schedule: { slots: [{ ...DEFAULT_SLOT, startMinute: 600 }] },
      },
      'PUT',
    );
    expect(raced.status).toBe(409);
    expect(raced.data.code).toBe('STALE_OPERATION');
    // Original pre-excused doc preserved, copied attendance key & migrating receipt cleaned up!
    expect(Object.keys(hRace.rtdb.class_attendance.REC001)).toEqual([oldOccId]);
    expect(hRace.rtdb.teacher_schedules.operations.t1?.['op-rec-412']).toBeUndefined();

    // Also test direct same-operationId HTTP retry recovery after crash between Step 2 and Step 3!
    let patchCount = 0;
    const hCrash = createMockFirebaseHarness({
      onFetch: ({ method, path }) => {
        if (method === 'PATCH' && path === '') {
          patchCount += 1;
          if (patchCount === 2) {
            // Simulate hard Worker crash right before Step 3 Finalize-PATCH executes
            throw new Error('simulated_crash_before_step3');
          }
        }
      },
    });
    Object.assign(hCrash.rtdb.classes, structuredClone(h.rtdb.classes));
    Object.assign(hCrash.rtdb.teacher_schedules.events, structuredClone(h.rtdb.teacher_schedules.events));
    Object.assign(hCrash.rtdb.class_attendance, structuredClone(h.rtdb.class_attendance));

    const retryBody = {
      operationId: 'op-rec-retry-step3',
      expectedScheduleRevision: 1,
      effectiveFrom: '2030-01-14',
      schedule: { slots: [{ ...DEFAULT_SLOT, startMinute: 600 }] },
    };
    const crashed = await hCrash.call('t1', '/schedule/classes/REC001', retryBody, 'PUT');
    expect(crashed.status).toBe(503);
    // Events were swapped in Step 2, receipt is still 'migrating', scheduleRevision still 1
    expect(hCrash.rtdb.teacher_schedules.operations.t1['op-rec-retry-step3'].phase).toBe('migrating');
    expect(hCrash.rtdb.classes.REC001.scheduleRevision).toBe(1);

    // Same-operationId HTTP retry detects Step 2 already committed and idempotently finishes Step 3!
    const recovered = await hCrash.call('t1', '/schedule/classes/REC001', retryBody, 'PUT');
    expect(recovered.status).toBe(200);
    expect(recovered.data.scheduleRevision).toBe(2);
    expect(hCrash.rtdb.classes.REC001.scheduleRevision).toBe(2);
    expect(hCrash.rtdb.teacher_schedules.operations.t1['op-rec-retry-step3'].phase).toBe('committed');
    expect(hCrash.rtdb.class_attendance.REC001[oldOccId]).toBeUndefined();
  });

  it('tick() snapshots only students with joinedAt <= occurrence.startAtMs for active/completed classes and skips paused/archived classes', async () => {
    const h = createMockFirebaseHarness();
    const created = await h.call('t1', '/schedule/classes/create', {
      operationId: 'op-hist-c1',
      classCode: 'HIST01',
      name: 'History Filter',
      term: { startDate: '2030-01-02', endDate: '2030-01-20' },
      schedule: { slots: [DEFAULT_SLOT] }, // Wed Jan 2 09:00 VN = 02:00Z
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    const evId = created.data.events[0].eventId;
    const occJan2 = `${evId}__2030-01-02`;

    // s1 joined before session, s2 joined AFTER session started
    h.enrollStudent('HIST01', 's1', 'Early An', Date.parse('2030-01-01T00:00:00Z'));
    h.enrollStudent('HIST01', 's2', 'Late Binh', Date.parse('2030-01-03T00:00:00Z'));

    // Also create a paused class whose started session must NOT be snapshotted
    const pausedCreated = await h.call('t2', '/schedule/classes/create', {
      operationId: 'op-hist-c2',
      classCode: 'HIST02',
      name: 'Paused Class',
      term: { startDate: '2030-01-02', endDate: '2030-01-20' },
      schedule: { slots: [DEFAULT_SLOT] },
      settings: { maxStudents: 20, allowLateJoin: true, requireEmail: false },
    });
    const pausedOcc = `${pausedCreated.data.events[0].eventId}__2030-01-02`;
    h.rtdb.classes.HIST02.status = 'paused';

    vi.setSystemTime(new Date('2030-01-04T00:00:00Z'));
    await tick(h.makeStore(35), Date.now());

    expect(h.rtdb.teacher_schedules.history[occJan2]).toEqual(['s1']);
    expect(h.rtdb.teacher_schedules.history[pausedOcc]).toBeUndefined();
  });

  it('store fails closed in emulator mode for protected Firebase projects', () => {
    for (const projectId of ['temp-a1437', 'luyentap-pdf-qa-20261021']) {
      expect(() =>
        createFirebaseTeacherScheduleStore({
          FIREBASE_DB_URL: 'http://127.0.0.1:10204',
          FIREBASE_PROJECT_ID: projectId,
          LOCAL_EMULATOR_AUTH: 'true',
          FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1:10205',
        }),
      ).toThrow(/emulator_protected_project/u);
    }
  });
});

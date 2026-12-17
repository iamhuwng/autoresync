import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkClassStudentConflicts,
  ClassScheduleWorkerError,
  createClassWithSchedule,
  createOperationId,
  extendClassTerm,
  getClassAttendance,
  getClassLessonNotes,
  getClassScheduleDetail,
  getStudentMyAttendance,
  isClassScheduleWorkerError,
  runClassException,
  runClassLifecycle,
  saveClassAttendance,
  saveClassLessonNote,
  updateClassSchedule,
} from '../classScheduleAttendance.service';
import {
  getTeacherScheduleWorkerBaseUrl,
  isTeacherScheduleWorkerConfigured,
} from '../teacherSchedule.service';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('teacherSchedule.service worker configuration gate', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns false when VITE_TEACHER_SCHEDULE_WORKER_URL is empty or invalid', () => {
    vi.stubEnv('VITE_TEACHER_SCHEDULE_WORKER_URL', '');
    expect(getTeacherScheduleWorkerBaseUrl()).toBe('');
    expect(isTeacherScheduleWorkerConfigured()).toBe(false);

    vi.stubEnv('VITE_TEACHER_SCHEDULE_WORKER_URL', 'not-a-valid-url');
    expect(isTeacherScheduleWorkerConfigured()).toBe(false);

    vi.stubEnv('VITE_TEACHER_SCHEDULE_WORKER_URL', 'ftp://example.com');
    expect(isTeacherScheduleWorkerConfigured()).toBe(false);
  });

  it('returns true and trims trailing slashes for valid http/https URLs', () => {
    vi.stubEnv('VITE_TEACHER_SCHEDULE_WORKER_URL', 'https://schedule.hocthem.net///');
    expect(getTeacherScheduleWorkerBaseUrl()).toBe('https://schedule.hocthem.net');
    expect(isTeacherScheduleWorkerConfigured()).toBe(true);

    vi.stubEnv('VITE_TEACHER_SCHEDULE_WORKER_URL', 'http://127.0.0.1:8792/');
    expect(isTeacherScheduleWorkerConfigured()).toBe(true);
  });
});

describe('classScheduleAttendance.service', () => {
  const baseOptions = {
    baseUrl: 'https://schedule.hocthem.net',
    getIdToken: vi.fn().mockResolvedValue('id-token-123'),
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('generates valid Worker-compatible operation IDs', () => {
    const op1 = createOperationId('create');
    const op2 = createOperationId('create');
    expect(op1).toMatch(/^create_[A-Za-z0-9_-]+$/u);
    expect(op1).not.toBe(op2);
  });

  it('throws ClassScheduleWorkerError(503 WORKER_UNCONFIGURED) when Worker URL is absent', async () => {
    vi.stubEnv('VITE_TEACHER_SCHEDULE_WORKER_URL', '');
    await expect(
      getClassScheduleDetail('CLS101', { getIdToken: async () => 'tok' }),
    ).rejects.toMatchObject({
      name: 'ClassScheduleWorkerError',
      status: 503,
      code: 'WORKER_UNCONFIGURED',
    });
  });

  it('calls all 12 class schedule, attendance & lesson note routes with exact methods and payloads', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        auth: headers.get('Authorization'),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      return makeJsonResponse({ ok: true });
    }) as unknown as typeof fetch;

    const opts = { ...baseOptions, fetcher };

    await createClassWithSchedule(
      {
        operationId: 'op_create_1',
        name: 'IELTS 6.5',
        term: { startDate: '2026-12-20', endDate: '2027-03-19' },
        schedule: { slots: [{ slotId: 'slot-1', weekdays: [1, 3, 5], startMinute: 1080, durationMinutes: 90 }] },
        settings: { maxStudents: 30, allowLateJoin: true, requireEmail: false },
      },
      opts,
    );

    await getClassScheduleDetail('CLS/1', { ...opts, ownerUid: 'teacher-1' });
    await updateClassSchedule(
      'CLS1',
      {
        operationId: 'op_upd_1',
        expectedScheduleRevision: 2,
        effectiveFrom: '2026-12-22',
        schedule: { slots: [{ slotId: 'slot-1', weekdays: [2, 4], startMinute: 1110, durationMinutes: 90 }] },
      },
      opts,
    );
    await checkClassStudentConflicts('CLS1', { ...opts, ownerUid: 'teacher-1' });
    await runClassLifecycle('CLS1', { operationId: 'op_life_1', action: 'pause' }, opts);
    await extendClassTerm(
      'CLS1',
      { operationId: 'op_ext_1', preset: '1_month', extendLinkedCourses: true },
      opts,
    );
    await runClassException(
      'CLS1',
      { operationId: 'op_exc_1', action: 'day_off', occurrenceId: 'ev1__2026-12-22', reason: 'Holiday' },
      opts,
    );
    await getClassAttendance('CLS1', { ...opts, ownerUid: 'teacher-1' });
    await saveClassAttendance(
      'CLS1',
      'ev1__2026-12-22',
      {
        operationId: 'op_att_1',
        expectedUpdatedAtMs: null,
        records: { s1: { status: 'present' } },
        rollCallTaken: true,
      },
      opts,
    );
    await getStudentMyAttendance('CLS1', opts);
    await getClassLessonNotes('CLS1', { ...opts, ownerUid: 'teacher-1' });
    await saveClassLessonNote(
      'CLS1',
      'ev1__2026-12-22',
      { operationId: 'op_note_1', text: 'Unit 4 listening review' },
      opts,
    );

    expect(calls).toHaveLength(12);
    expect(calls.every((c) => c.auth === 'Bearer id-token-123')).toBe(true);

    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://schedule.hocthem.net/schedule/classes/create',
      body: expect.objectContaining({ operationId: 'op_create_1', name: 'IELTS 6.5' }),
    });
    expect(calls[1]).toMatchObject({
      method: 'GET',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS%2F1?ownerUid=teacher-1',
    });
    expect(calls[2]).toMatchObject({
      method: 'PUT',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1',
      body: expect.objectContaining({ operationId: 'op_upd_1', expectedScheduleRevision: 2 }),
    });
    expect(calls[3]).toMatchObject({
      method: 'POST',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1/check-student-conflicts',
      body: { ownerUid: 'teacher-1' },
    });
    expect(calls[4]).toMatchObject({
      method: 'POST',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1/lifecycle',
      body: { operationId: 'op_life_1', action: 'pause' },
    });
    expect(calls[5]).toMatchObject({
      method: 'POST',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1/extend',
      body: { operationId: 'op_ext_1', preset: '1_month', extendLinkedCourses: true },
    });
    expect(calls[6]).toMatchObject({
      method: 'POST',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1/exceptions',
      body: expect.objectContaining({ action: 'day_off', occurrenceId: 'ev1__2026-12-22' }),
    });
    expect(calls[7]).toMatchObject({
      method: 'GET',
      url: 'https://schedule.hocthem.net/attendance/classes/CLS1?ownerUid=teacher-1',
    });
    expect(calls[8]).toMatchObject({
      method: 'PUT',
      url: 'https://schedule.hocthem.net/attendance/classes/CLS1/ev1__2026-12-22',
      body: expect.objectContaining({ operationId: 'op_att_1', rollCallTaken: true }),
    });
    expect(calls[9]).toMatchObject({
      method: 'GET',
      url: 'https://schedule.hocthem.net/attendance/classes/CLS1/me',
    });
    expect(calls[10]).toMatchObject({
      method: 'GET',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1/lesson-notes?ownerUid=teacher-1',
    });
    expect(calls[11]).toMatchObject({
      method: 'PUT',
      url: 'https://schedule.hocthem.net/schedule/classes/CLS1/lesson-notes/ev1__2026-12-22',
      body: { operationId: 'op_note_1', text: 'Unit 4 listening review' },
    });
  });

  it('preserves status, code, conflicts, and linkedMakeup details in ClassScheduleWorkerError', async () => {
    const conflictItem = {
      studentIds: ['stu-1'],
      classOccurrenceId: 'ev_a__2026-12-22',
      otherOccurrenceId: 'ev_b__2026-12-22',
      otherTeacherId: 'teacher-2',
      otherTeacherName: 'Mr. Minh',
      otherTitle: 'Physics 10A',
      localDate: '2026-12-22',
      startAtMs: 1_800_000_000_000,
      endAtMs: 1_800_003_600_000,
    };

    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        makeJsonResponse(
          {
            code: 'SHARED_CONFLICT',
            message: 'A student also has "Physics 10A" with Mr. Minh on 2026-12-22.',
            conflicts: [conflictItem],
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        makeJsonResponse(
          {
            code: 'MAKEUP_IN_USE',
            message: 'Linked makeup session exists.',
            linkedMakeupEventId: 'mk-1',
            linkedMakeupOccurrenceId: 'mk-1__2026-12-25',
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        makeJsonResponse(
          {
            code: 'RESTORING',
            message: 'Schedule changes are temporarily paused during maintenance.',
          },
          503,
        ),
      ) as unknown as typeof fetch;

    const opts = { ...baseOptions, fetcher };

    let err1: unknown;
    try {
      await runClassLifecycle('CLS1', { operationId: 'op1', action: 'resume' }, opts);
    } catch (e) {
      err1 = e;
    }
    expect(isClassScheduleWorkerError(err1)).toBe(true);
    expect(err1).toBeInstanceOf(ClassScheduleWorkerError);
    const typed1 = err1 as ClassScheduleWorkerError;
    expect(typed1.status).toBe(409);
    expect(typed1.code).toBe('SHARED_CONFLICT');
    expect(typed1.conflicts).toEqual([conflictItem]);
    expect(typed1.conflict).toEqual(conflictItem);

    let err2: unknown;
    try {
      await runClassException(
        'CLS1',
        { operationId: 'op2', action: 'restore_day_off', occurrenceId: 'ev__2026-12-22' },
        opts,
      );
    } catch (e) {
      err2 = e;
    }
    expect(isClassScheduleWorkerError(err2)).toBe(true);
    expect((err2 as ClassScheduleWorkerError).code).toBe('MAKEUP_IN_USE');
    expect((err2 as ClassScheduleWorkerError).linkedMakeupEventId).toBe('mk-1');
    expect((err2 as ClassScheduleWorkerError).linkedMakeupOccurrenceId).toBe('mk-1__2026-12-25');

    let err3: unknown;
    try {
      await saveClassAttendance(
        'CLS1',
        'ev__2026-12-22',
        { operationId: 'op3', records: {}, rollCallTaken: false },
        opts,
      );
    } catch (e) {
      err3 = e;
    }
    expect(isClassScheduleWorkerError(err3)).toBe(true);
    expect((err3 as ClassScheduleWorkerError).status).toBe(503);
    expect((err3 as ClassScheduleWorkerError).code).toBe('RESTORING');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGet, mockRef, mockAuth } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockRef: vi.fn((_db: unknown, path: string) => ({ path })),
  mockAuth: {
    currentUser: {
      uid: 'student-1',
      getIdToken: vi.fn(async () => 'firebase-token-123'),
    } as { uid: string; getIdToken: () => Promise<string> } | null,
  },
}));

vi.mock('firebase/database', () => ({
  get: (...args: unknown[]) => mockGet(...args),
  ref: (...args: unknown[]) => mockRef(...args),
}));

vi.mock('./firebase', () => ({
  auth: mockAuth,
  database: {},
}));

import {
  AgendaApiError,
  MAX_RECURRENCE_OCCURRENCES,
  addDaysToVietnamDate,
  buildVietnamWeekDays,
  checkAgendaCapability,
  clearStudentAgendaCache,
  createEvent,
  dayOfWeekForVietnamDate,
  deleteEvent,
  expandClientRecurrenceDates,
  fetchAgenda,
  findClientOverlapPreview,
  formatMinuteAs24h,
  formatOverlapConflictMessage,
  formatVietnamLocalDate,
  formatVietnamTime24,
  getCachedStudentAgenda,
  intervalsOverlap,
  parseTimeInputToMinute,
  readRtdbAgendaSnapshot,
  setAgendaWorkerUrlOverrideForTests,
  setObligationReminder,
  updateEvent,
  updateOccurrenceStatus,
  updateReminderPreferences,
  vietnamDateTimeToUtcMs,
  type PersonalAgendaOccurrence,
} from './studentAgenda.service';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('studentAgenda.service (PRD 0064 Stream P)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearStudentAgendaCache();
    setAgendaWorkerUrlOverrideForTests('http://localhost:8788');
    mockAuth.currentUser = {
      uid: 'student-1',
      getIdToken: vi.fn(async () => 'firebase-token-123'),
    };
  });

  afterEach(() => {
    setAgendaWorkerUrlOverrideForTests(undefined);
    clearStudentAgendaCache();
  });

  describe('explicit Asia/Ho_Chi_Minh (UTC+7) calendar & time math', () => {
    it('maps midnight Vietnam time deterministically to 17:00 UTC previous calendar day', () => {
      const midnightVnUtcMs = vietnamDateTimeToUtcMs('2026-12-08', 0);
      expect(midnightVnUtcMs).toBe(Date.UTC(2026, 11, 7, 17, 0, 0));
      expect(formatVietnamLocalDate(midnightVnUtcMs)).toBe('2026-12-08');
      expect(formatVietnamTime24(midnightVnUtcMs)).toBe('00:00');

      // 23:30 Vietnam time = 16:30 UTC same calendar day
      const lateNightUtcMs = vietnamDateTimeToUtcMs('2026-12-08', 23 * 60 + 30);
      expect(lateNightUtcMs).toBe(Date.UTC(2026, 11, 8, 16, 30, 0));
      expect(formatVietnamLocalDate(lateNightUtcMs)).toBe('2026-12-08');
      expect(formatVietnamTime24(lateNightUtcMs)).toBe('23:30');
    });

    it('computes Mon-Sun Vietnam week strip and date arithmetic without local Date getters', () => {
      // 2026-12-08 is a Tuesday
      expect(dayOfWeekForVietnamDate('2026-12-08')).toBe(2);
      expect(addDaysToVietnamDate('2026-12-30', 3)).toBe('2027-01-02');
      const week = buildVietnamWeekDays('2026-12-08', '2026-12-08');
      expect(week.map((d) => d.dateKey)).toEqual([
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
      ]);
      expect(week[0].dow).toBe('Mon');
      expect(week[1].isToday).toBe(true);
      expect(week[6].dow).toBe('Sun');
      expect(formatMinuteAs24h(18 * 60 + 30)).toBe('18:30');
      expect(parseTimeInputToMinute('09:45')).toBe(585);
      expect(parseTimeInputToMinute('25:00')).toBeNull();
    });
  });

  describe('fail-closed capability gating (PR-4, ST-4)', () => {
    it('returns false/false when worker URL is absent', async () => {
      setAgendaWorkerUrlOverrideForTests('');
      const fetcher = vi.fn();
      const cap = await checkAgendaCapability({ forceRefresh: true, fetcher });
      expect(cap).toEqual({ agendaAvailable: false, remindersEnabled: false });
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('returns false/false when /health fails or network rejects', async () => {
      const failFetch = vi.fn().mockRejectedValue(new Error('offline'));
      expect(await checkAgendaCapability({ forceRefresh: true, fetcher: failFetch })).toEqual({
        agendaAvailable: false,
        remindersEnabled: false,
      });

      const http503 = vi.fn().mockResolvedValue(jsonResponse(503, { ok: false }));
      expect(await checkAgendaCapability({ forceRefresh: true, fetcher: http503 })).toEqual({
        agendaAvailable: false,
        remindersEnabled: false,
      });
    });

    it('distinguishes agendaAvailable vs remindersEnabled from /health', async () => {
      const agendaOnly = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          ok: true,
          service: 'student-agenda',
          storageReady: true,
          remindersEnabled: false,
        }),
      );
      expect(await checkAgendaCapability({ forceRefresh: true, fetcher: agendaOnly })).toEqual({
        agendaAvailable: true,
        remindersEnabled: false,
      });

      const full = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          ok: true,
          service: 'student-agenda',
          storageReady: true,
          remindersEnabled: true,
        }),
      );
      expect(await checkAgendaCapability({ forceRefresh: true, fetcher: full })).toEqual({
        agendaAvailable: true,
        remindersEnabled: true,
      });
    });
  });

  describe('recurrence validation & overlap preview (AG-4, AG-6)', () => {
    it('rejects unbounded recurrence and recurrence over 180 occurrences', () => {
      expect(expandClientRecurrenceDates('2026-12-08', { frequency: 'daily' }).ok).toBe(false);
      expect(
        expandClientRecurrenceDates('2026-12-08', {
          frequency: 'daily',
          maxOccurrences: MAX_RECURRENCE_OCCURRENCES + 1,
        }).ok,
      ).toBe(false);
      expect(
        expandClientRecurrenceDates('2026-12-08', {
          frequency: 'daily',
          endDate: '2026-12-01',
        }).ok,
      ).toBe(false);
    });

    it('expands selected weekdays accurately', () => {
      // Tue (2) & Thu (4) starting Tue 2026-12-08 for 4 occurrences
      const res = expandClientRecurrenceDates('2026-12-08', {
        frequency: 'weekdays',
        weekdays: [2, 4],
        maxOccurrences: 4,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.dates).toEqual(['2026-12-08', '2026-12-10', '2026-12-15', '2026-12-17']);
      }
    });

    it('allows adjacent intervals and flags overlaps/duplicates with exact message', () => {
      const start = vietnamDateTimeToUtcMs('2026-12-08', 18 * 60);
      const end = start + 90 * 60_000; // 18:00–19:30

      // Adjacent before (17:00–18:00) and after (19:30–20:00) are allowed
      expect(intervalsOverlap(start - 60 * 60_000, start, start, end)).toBe(false);
      expect(intervalsOverlap(end, end + 30 * 60_000, start, end)).toBe(false);

      const existing: PersonalAgendaOccurrence[] = [
        {
          occurrenceId: 'evt-1__2026-12-08',
          eventId: 'evt-1',
          studentId: 'student-1',
          occurrenceIndex: 0,
          title: 'IELTS Foundations',
          eventType: 'class',
          timeZone: 'Asia/Ho_Chi_Minh',
          localDate: '2026-12-08',
          startMinute: 18 * 60,
          durationMinutes: 90,
          startAtMs: start,
          endAtMs: end,
          status: 'planned',
          reminderLeadMinutes: null,
          canceled: false,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
      ];

      // Adjacent 19:30–20:00 allowed
      expect(
        findClientOverlapPreview({
          localDate: '2026-12-08',
          startMinute: 19 * 60 + 30,
          durationMinutes: 30,
          recurrence: { frequency: 'none' },
          existingOccurrences: existing,
        }),
      ).toBeNull();

      // Overlapping 18:15–18:45 rejected
      const conflict = findClientOverlapPreview({
        localDate: '2026-12-08',
        startMinute: 18 * 60 + 15,
        durationMinutes: 30,
        recurrence: { frequency: 'none' },
        existingOccurrences: existing,
      });
      expect(conflict).not.toBeNull();
      expect(formatOverlapConflictMessage(conflict!)).toBe(
        'That time overlaps IELTS Foundations on Tuesday, 8 Dec. Nothing was saved.',
      );
    });
  });

  describe('authoritative Worker REST calls & fail-closed PERMISSION_DENIED (CJ-5)', () => {
    it('handles 409 OVERLAP_CONFLICT cleanly with formatted conflict message', async () => {
      const start = vietnamDateTimeToUtcMs('2026-12-08', 18 * 60);
      const fetcher = vi.fn().mockResolvedValue(
        jsonResponse(409, {
          code: 'OVERLAP_CONFLICT',
          message: 'Event overlaps with "IELTS Foundations".',
          conflict: {
            isDuplicate: false,
            conflictingEventId: 'evt-1',
            conflictingOccurrenceId: 'evt-1__2026-12-08',
            conflictingTitle: 'IELTS Foundations',
            conflictingStartAtMs: start,
            conflictingEndAtMs: start + 90 * 60_000,
            proposedStartAtMs: start + 15 * 60_000,
            proposedEndAtMs: start + 45 * 60_000,
          },
        }),
      );

      await expect(
        createEvent(
          'student-1',
          {
            title: 'Personal reading',
            eventType: 'study',
            localDate: '2026-12-08',
            startMinute: 18 * 60 + 15,
            durationMinutes: 30,
            recurrence: { frequency: 'none' },
          },
          { fetcher },
        ),
      ).rejects.toMatchObject({
        status: 409,
        code: 'OVERLAP_CONFLICT',
        message: 'That time overlaps IELTS Foundations on Tuesday, 8 Dec. Nothing was saved.',
      });
    });

    it('clears cached agenda immediately on 403/PERMISSION_DENIED from Worker or RTDB fallback', async () => {
      const okFetch = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          studentId: 'student-1',
          events: [],
          occurrences: [],
          obligationReminders: [],
          reminderPreferences: {
            enabled: false,
            personalEventLeadMinutes: 15,
            academicObligationLeadMinutes: 60,
            updatedAtMs: 100,
          },
          version: 1,
          updatedAtMs: 100,
        }),
      );

      await fetchAgenda('student-1', { fetcher: okFetch });
      expect(getCachedStudentAgenda('student-1')).not.toBeNull();

      // Now simulate 403 FORBIDDEN -> cache MUST be cleared immediately
      const forbiddenFetch = vi.fn().mockResolvedValue(
        jsonResponse(403, { code: 'FORBIDDEN', message: 'Disabled account' }),
      );
      await expect(fetchAgenda('student-1', { fetcher: forbiddenFetch })).rejects.toBeInstanceOf(
        AgendaApiError,
      );
      expect(getCachedStudentAgenda('student-1')).toBeNull();

      // Re-seed cache then trigger RTDB PERMISSION_DENIED
      await fetchAgenda('student-1', { fetcher: okFetch });
      expect(getCachedStudentAgenda('student-1')).not.toBeNull();
      mockGet.mockRejectedValueOnce({ code: 'PERMISSION_DENIED', message: 'Permission denied' });
      await expect(readRtdbAgendaSnapshot('student-1')).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
        isPermissionDenied: true,
      });
      expect(getCachedStudentAgenda('student-1')).toBeNull();
    });

    it('sends correct HTTP methods and paths for update, delete, status, obligation reminder, and preferences', async () => {
      const fetcher = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/agenda/events/evt-1') && init?.method === 'PATCH') {
          return jsonResponse(200, {
            event: { eventId: 'evt-1', updatedAtMs: 10 },
            occurrences: [],
            unaffectedPastCount: 1,
            version: 2,
          });
        }
        if (url.includes('/agenda/events/evt-1') && init?.method === 'DELETE') {
          return jsonResponse(200, {
            deletedOccurrenceIds: ['evt-1__2026-12-08'],
            preservedPastCount: 0,
            eventDeleted: true,
            version: 3,
          });
        }
        if (url.endsWith('/agenda/occurrences/occ-1/status') && init?.method === 'PATCH') {
          return jsonResponse(200, {
            occurrence: { occurrenceId: 'occ-1', status: 'done', updatedAtMs: 20 },
            version: 4,
          });
        }
        if (url.endsWith('/agenda/obligation-reminders/hw-1') && init?.method === 'PUT') {
          return jsonResponse(200, {
            obligationReminder: { homeworkId: 'hw-1', enabled: true, leadMinutes: 30, updatedAtMs: 30 },
            version: 5,
          });
        }
        if (url.endsWith('/agenda/preferences') && init?.method === 'PUT') {
          return jsonResponse(200, {
            reminderPreferences: {
              enabled: true,
              personalEventLeadMinutes: 15,
              academicObligationLeadMinutes: 30,
              updatedAtMs: 40,
            },
            version: 6,
          });
        }
        return jsonResponse(404, { code: 'NOT_FOUND' });
      });

      const upd = await updateEvent('student-1', 'evt-1', { scope: 'all_upcoming', title: 'Renamed' }, { fetcher });
      expect(upd.unaffectedPastCount).toBe(1);

      const del = await deleteEvent('student-1', 'evt-1', { scope: 'this_occurrence', occurrenceId: 'evt-1__2026-12-08' }, { fetcher });
      expect(del.eventDeleted).toBe(true);

      const stat = await updateOccurrenceStatus('student-1', 'occ-1', 'done', { fetcher });
      expect(stat.occurrence.status).toBe('done');

      const rem = await setObligationReminder('student-1', 'hw-1', { enabled: true, leadMinutes: 30, dueAtMs: 1000000, title: 'HW 1' }, { fetcher });
      expect(rem.obligationReminder.leadMinutes).toBe(30);

      const pref = await updateReminderPreferences('student-1', { enabled: true, academicObligationLeadMinutes: 30 }, { fetcher });
      expect(pref.reminderPreferences.enabled).toBe(true);
    });
  });
});

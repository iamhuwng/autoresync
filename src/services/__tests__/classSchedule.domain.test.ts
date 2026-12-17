import { describe, expect, it } from 'vitest';
import {
  getEffectiveClassStatus,
  isTermAwareActiveOrCompleted,
  normalizeClassStatus,
  type ClassScheduleSlot,
  type ClassTerm,
} from '../../types/class.types.ts';
import {
  addVietnamDays,
  buildScheduleOccurrences,
  canonicalJsonStringify,
  diffVietnamDays,
  expandScheduleDates,
  isValidVietnamDateKey,
  localDateTimeToVietnamUtcMs,
  termEndDateToVietnamUtcMs,
  vietnamDateKeyFromMs,
  type TeacherScheduleEvent,
} from '../teacherSchedule.domain.ts';
import {
  buildClassScheduleEvents,
  buildClassScheduleSummary,
  computeTermEndDateFromPreset,
  extractActiveSlotsFromClassEvents,
  planClassTermExtension,
  planClassTimetableUpdate,
  planLifecyclePauseRestoreOffExceptions,
  validateClassTermAndSlots,
  validateExceptionOperation,
} from '../classSchedule.domain.ts';

function makeTerm(startDate: string, endDate: string, plannedSessionCount: number): ClassTerm {
  return {
    startDate,
    endDate,
    endAtMs: termEndDateToVietnamUtcMs(endDate),
    plannedSessionCount,
  };
}

describe('ClassStatus normalization & effective status', () => {
  it('maps legacy raw completed without term to archived, and term-managed completed to completed', () => {
    expect(normalizeClassStatus('completed', false)).toBe('archived');
    expect(normalizeClassStatus('completed', true)).toBe('completed');
    expect(normalizeClassStatus('active', false)).toBe('active');
    expect(normalizeClassStatus('paused', true)).toBe('paused');
    expect(normalizeClassStatus('archived', true)).toBe('archived');
    expect(normalizeClassStatus('deleted', true)).toBe('deleted');
    expect(normalizeClassStatus('waiting', false)).toBe('active');
    expect(normalizeClassStatus('in-progress', false)).toBe('active');
    expect(normalizeClassStatus('inactive', false)).toBe('active');
    expect(normalizeClassStatus('results', true)).toBe('archived');
    expect(normalizeClassStatus(undefined, false)).toBe('active');
  });

  it('evaluates isTermAwareActiveOrCompleted safely for legacy vs term-managed classes', () => {
    expect(isTermAwareActiveOrCompleted('active', false)).toBe(true);
    expect(isTermAwareActiveOrCompleted('active', true)).toBe(true);
    expect(isTermAwareActiveOrCompleted('completed', false)).toBe(false);
    expect(isTermAwareActiveOrCompleted('completed', true)).toBe(true);
    expect(isTermAwareActiveOrCompleted('paused', true)).toBe(false);
    expect(isTermAwareActiveOrCompleted('archived', true)).toBe(false);
    expect(isTermAwareActiveOrCompleted('deleted', true)).toBe(false);
    expect(isTermAwareActiveOrCompleted(undefined, true)).toBe(false);
    expect(isTermAwareActiveOrCompleted(null, false)).toBe(false);
    expect(isTermAwareActiveOrCompleted('unknown', true)).toBe(false);
    expect(isTermAwareActiveOrCompleted('inactive', true)).toBe(false);
  });

  it('transitions active and paused classes to completed after term.endAtMs while leaving archived/deleted untouched', () => {
    const term = makeTerm('2026-05-01', '2026-05-31', 12);
    expect(getEffectiveClassStatus({ status: 'active', term }, term.endAtMs)).toBe('active');
    expect(getEffectiveClassStatus({ status: 'active', term }, term.endAtMs + 1)).toBe('completed');
    expect(getEffectiveClassStatus({ status: 'paused', term }, term.endAtMs)).toBe('paused');
    expect(getEffectiveClassStatus({ status: 'paused', term }, term.endAtMs + 1)).toBe('completed');
    expect(getEffectiveClassStatus({ status: 'archived', term }, term.endAtMs + 10_000)).toBe('archived');
    expect(getEffectiveClassStatus({ status: 'deleted', term }, term.endAtMs + 10_000)).toBe('deleted');
    expect(getEffectiveClassStatus({ status: 'completed', term: null }, Date.now())).toBe('archived');
  });
});

describe('Strict Vietnam calendar helpers, caps & canonical JSON', () => {
  it('validates strict calendar YYYY-MM-DD dates and rejects impossible dates', () => {
    expect(isValidVietnamDateKey('2026-05-01')).toBe(true);
    expect(isValidVietnamDateKey('2024-02-29')).toBe(true);
    expect(isValidVietnamDateKey('2028-02-29')).toBe(true);
    expect(isValidVietnamDateKey('2026-02-29')).toBe(false);
    expect(isValidVietnamDateKey('2026-02-30')).toBe(false);
    expect(isValidVietnamDateKey('2026-04-31')).toBe(false);
    expect(isValidVietnamDateKey('2026-13-01')).toBe(false);
    expect(isValidVietnamDateKey('2026-00-10')).toBe(false);
    expect(isValidVietnamDateKey('2026-5-01')).toBe(false);
    expect(isValidVietnamDateKey('not-a-date')).toBe(false);
  });

  it('computes exact GMT+7 term endAtMs (23:59:59.999+07:00) and vietnamDateKeyFromMs', () => {
    const endAtMs = termEndDateToVietnamUtcMs('2026-05-31');
    expect(new Date(endAtMs).toISOString()).toBe('2026-05-31T16:59:59.999Z');
    expect(vietnamDateKeyFromMs(endAtMs)).toBe('2026-05-31');
    expect(vietnamDateKeyFromMs(endAtMs + 1)).toBe('2026-06-01');
    expect(diffVietnamDays('2026-05-01', '2026-05-31')).toBe(30);
    expect(() => termEndDateToVietnamUtcMs('2026-02-30')).toThrow(RangeError);
  });

  it('serializes canonical JSON deterministically regardless of key order and omits undefined properties', () => {
    const a = {
      z: 1,
      a: { d: undefined, c: [1, undefined, { b: true, a: 'hi' }], a: null },
      b: undefined,
    };
    const b = {
      a: { a: null, c: [1, undefined, { a: 'hi', b: true }] },
      z: 1,
    };
    expect(canonicalJsonStringify(a)).toBe(canonicalJsonStringify(b));
    expect(canonicalJsonStringify(a)).toBe('{"a":{"a":null,"c":[1,null,{"a":"hi","b":true}]},"z":1}');
  });

  it('keeps 180-occurrence cap for non-class events and enables 366-occurrence cap + includeCanceled for class events', () => {
    const nonClassEvent: TeacherScheduleEvent = {
      eventId: 'ev_generic',
      teacherId: 't1',
      title: 'Daily Standup',
      localDate: '2026-01-01',
      startMinute: 540,
      durationMinutes: 30,
      target: { kind: 'private' },
      recurrence: { frequency: 'daily', endDate: '2026-12-31' },
      canceled: false,
      notifyStudents: false,
      createdAtMs: 1,
      updatedAtMs: 1,
    };
    expect(expandScheduleDates(nonClassEvent)).toHaveLength(180);

    const classEvent: TeacherScheduleEvent = {
      ...nonClassEvent,
      eventId: 'ev_class',
      target: { kind: 'class', id: 'c1', label: 'Class 8A' },
      classSchedule: { classId: 'c1', slotId: 's1', occurrenceKind: 'regular', effectiveFrom: '2026-01-01' },
      exceptions: {
        '2026-01-03': { kind: 'off', canceled: true, reason: 'Holiday', originalDate: '2026-01-03' },
      },
    };
    // 2026 has 365 days; 1 day is canceled off
    expect(expandScheduleDates(classEvent)).toHaveLength(364);
    expect(expandScheduleDates(classEvent, 0, { includeCanceled: true })).toHaveLength(365);

    const withCanceled = buildScheduleOccurrences([classEvent], 0, { includeCanceled: true });
    const offRow = withCanceled.find((o) => o.occurrenceId === 'ev_class__2026-01-03');
    expect(offRow).toMatchObject({
      canceled: true,
      exceptionKind: 'off',
      exceptionReason: 'Holiday',
      originalDate: '2026-01-03',
    });
  });
});

describe('validateClassTermAndSlots, presets & builders', () => {
  const mwfSlot: ClassScheduleSlot = {
    slotId: 'mwf',
    weekdays: [5, 1, 3],
    startMinute: 1080, // 18:00
    durationMinutes: 90,
  };

  it('accepts valid multi-slot timetables including adjacent non-overlapping same-day slots', () => {
    const res = validateClassTermAndSlots({
      startDate: '2026-06-01', // Mon
      endDate: '2026-06-30',
      todayKey: '2026-06-01',
      requireFutureOrTodayStart: true,
      slots: [
        mwfSlot,
        { slotId: 'sat_am', weekdays: [6], startMinute: 540, durationMinutes: 60 },
        { slotId: 'sat_am2', weekdays: [6], startMinute: 600, durationMinutes: 60 }, // adjacent, non-overlapping
      ],
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.normalizedSlots[0].weekdays).toEqual([1, 3, 5]);
      expect(res.term.endAtMs).toBe(termEndDateToVietnamUtcMs('2026-06-30'));
      expect(res.term.plannedSessionCount).toBe(res.generatedSessionCount);
      expect(res.generatedSessionCount).toBe(21); // 13 MWF + 4 sat_am + 4 sat_am2
    }
  });

  it('rejects impossible dates, past starts, >366 days, >366 occurrences, overlaps, midnight crossing, and mismatches', () => {
    expect(
      validateClassTermAndSlots({ startDate: '2026-02-30', endDate: '2026-03-30', slots: [mwfSlot] }),
    ).toMatchObject({ valid: false, code: 'INVALID_START_DATE' });

    expect(
      validateClassTermAndSlots({
        startDate: '2026-05-31',
        endDate: '2026-06-30',
        todayKey: '2026-06-01',
        requireFutureOrTodayStart: true,
        slots: [mwfSlot],
      }),
    ).toMatchObject({ valid: false, code: 'START_DATE_IN_PAST' });

    expect(
      validateClassTermAndSlots({ startDate: '2026-06-01', endDate: '2027-06-03', slots: [mwfSlot] }),
    ).toMatchObject({ valid: false, code: 'TERM_SPAN_EXCEEDED' });

    // Intra-class overlap on Wednesday
    expect(
      validateClassTermAndSlots({
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        slots: [
          mwfSlot,
          { slotId: 'wed_overlap', weekdays: [3], startMinute: 1110, durationMinutes: 60 },
        ],
      }),
    ).toMatchObject({ valid: false, code: 'INTRA_CLASS_OVERLAP' });

    // Crosses midnight
    expect(
      validateClassTermAndSlots({
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        slots: [{ slotId: 'late', weekdays: [1], startMinute: 1400, durationMinutes: 60 }],
      }),
    ).toMatchObject({ valid: false, code: 'SLOT_CROSSES_MIDNIGHT' });

    // Zero matching sessions (Tuesday only range with Wednesday slot)
    expect(
      validateClassTermAndSlots({
        startDate: '2026-06-02', // Tue
        endDate: '2026-06-02',
        slots: [{ slotId: 'wed', weekdays: [3], startMinute: 600, durationMinutes: 60 }],
      }),
    ).toMatchObject({ valid: false, code: 'NO_MATCHING_SESSIONS' });

    // Exceeds 366 occurrences across 2 daily slots over 200 days (= 400 > 366)
    expect(
      validateClassTermAndSlots({
        startDate: '2026-06-01',
        endDate: addVietnamDays('2026-06-01', 199),
        slots: [
          { slotId: 'am', weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 540, durationMinutes: 60 },
          { slotId: 'pm', weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 900, durationMinutes: 60 },
        ],
      }),
    ).toMatchObject({ valid: false, code: 'OCCURRENCE_CAP_EXCEEDED' });

    // Planned count mismatch
    expect(
      validateClassTermAndSlots({
        startDate: '2026-06-01',
        endDate: '2026-06-07',
        slots: [mwfSlot],
        plannedSessionCount: 99,
      }),
    ).toMatchObject({ valid: false, code: 'PLANNED_SESSION_COUNT_MISMATCH' });
  });

  it('computes term end dates from 1_month, 3_months, n_sessions, and custom presets', () => {
    const oneMo = computeTermEndDateFromPreset('2026-05-01', [mwfSlot], '1_month');
    expect(oneMo).toMatchObject({ ok: true, endDate: '2026-05-31' });

    const threeMo = computeTermEndDateFromPreset('2026-01-01', [mwfSlot], '3_months');
    expect(threeMo).toMatchObject({ ok: true, endDate: '2026-03-31' });

    const tenSessions = computeTermEndDateFromPreset('2026-06-01', [mwfSlot], { kind: 'n_sessions', count: 10 });
    expect(tenSessions).toMatchObject({ ok: true, endDate: '2026-06-22', plannedSessionCount: 10 });

    // Requesting 60 Monday-only sessions exceeds 366 days (~420 days)
    const tooLong = computeTermEndDateFromPreset(
      '2026-06-01',
      [{ slotId: 'mon', weekdays: [1], startMinute: 600, durationMinutes: 60 }],
      { kind: 'n_sessions', count: 60 },
    );
    expect(tooLong).toMatchObject({ ok: false, code: 'TERM_SPAN_EXCEEDED' });
  });

  it('builds class events using recurrence.endDate only (never maxOccurrences) and concise summary', () => {
    const slots: ClassScheduleSlot[] = [
      { slotId: 's_sat', weekdays: [6], startMinute: 540, durationMinutes: 90, location: 'Room 201' },
      { slotId: 's_mw', weekdays: [3, 1], startMinute: 1080, durationMinutes: 90 },
    ];
    const events = buildClassScheduleEvents({
      classId: 'CLS8A',
      className: 'Grade 8A',
      teacherId: 't1',
      term: { startDate: '2026-06-01', endDate: '2026-08-31' },
      slots,
      nowMs: 12345,
    });
    expect(events).toHaveLength(2);
    for (const ev of events) {
      expect(ev.recurrence.endDate).toBe('2026-08-31');
      expect(ev.recurrence.maxOccurrences).toBeUndefined();
      expect(ev.target).toEqual({ kind: 'class', id: 'CLS8A', label: 'Grade 8A' });
      expect(ev.classSchedule?.occurrenceKind).toBe('regular');
    }
    expect(events[0].classSchedule?.location).toBe('Room 201');

    const summary = buildClassScheduleSummary(slots, 12345);
    expect(summary).toEqual({
      label: 'Mon, Wed 18:00–19:30 · Sat 09:00–10:30',
      slotCount: 2,
      weekdays: [1, 3, 6],
      updatedAtMs: 12345,
    });
  });
});

describe('planClassTimetableUpdate (legacy bootstrap & mid-term split)', () => {
  const slotA: ClassScheduleSlot = { slotId: 'slot_mw', weekdays: [1, 3], startMinute: 1080, durationMinutes: 90 };

  it('bootstraps a legacy class without an existing term or regular events', () => {
    const plan = planClassTimetableUpdate({
      classId: 'LEGACY1',
      className: 'Legacy 9A',
      teacherId: 't1',
      existingTerm: null,
      existingClassEvents: [],
      nextTerm: { startDate: '2026-06-01', endDate: '2026-06-30' },
      nextSlots: [slotA],
      effectiveFrom: '2026-06-01',
      nowMs: 1000,
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.isLegacyBootstrap).toBe(true);
      expect(plan.createdEvents).toHaveLength(1);
      expect(plan.term.plannedSessionCount).toBe(9); // June 2026 has 5 Mons + 4 Weds = 9
    }
  });

  it('preserves BOTH forward and backward cross-boundary reschedules and migrates attendance/reminders by slotId then unique weekday', () => {
    const initialEvents = buildClassScheduleEvents({
      classId: 'C1',
      className: 'IELTS 6.5',
      teacherId: 't1',
      term: { startDate: '2026-06-01', endDate: '2026-06-30' },
      slots: [
        { slotId: 'slot_mw', weekdays: [1, 3], startMinute: 1080, durationMinutes: 90 },
        { slotId: 'slot_fri', weekdays: [5], startMinute: 1080, durationMinutes: 90 },
      ],
      nowMs: 1000,
    });

    // Forward cross-boundary move: Wed 2026-06-10 (< effectiveFrom 2026-06-15) moved forward to Tue 2026-06-16 (>= effectiveFrom)
    // Backward cross-boundary move: Mon 2026-06-15 (>= effectiveFrom) moved backward to Sun 2026-06-14 (< effectiveFrom)
    const mwEvent: TeacherScheduleEvent = {
      ...initialEvents[0],
      exceptions: {
        '2026-06-10': {
          kind: 'moved',
          canceled: false,
          originalDate: '2026-06-10',
          localDate: '2026-06-16',
          startMinute: 1080,
          durationMinutes: 90,
        },
        '2026-06-15': {
          kind: 'moved',
          canceled: false,
          originalDate: '2026-06-15',
          localDate: '2026-06-14',
          startMinute: 600,
          durationMinutes: 90,
        },
      },
    };
    const friEvent = initialEvents[1];

    const backwardOldId = `${mwEvent.eventId}__2026-06-15`;
    const slotMatchOldId = `${mwEvent.eventId}__2026-06-17`; // Wed, same slotId 'slot_mw'
    const weekdayFallbackOldId = `${friEvent.eventId}__2026-06-19`; // Fri, slotId renamed to 'slot_fri_renamed'

    const plan = planClassTimetableUpdate({
      classId: 'C1',
      className: 'IELTS 6.5',
      teacherId: 't1',
      existingTerm: makeTerm('2026-06-01', '2026-06-30', 13),
      existingClassEvents: [mwEvent, friEvent],
      nextSlots: [
        { slotId: 'slot_mw', weekdays: [1, 3], startMinute: 1140, durationMinutes: 90 }, // shifted to 19:00
        { slotId: 'slot_fri_renamed', weekdays: [5], startMinute: 1140, durationMinutes: 90 },
      ],
      effectiveFrom: '2026-06-15',
      existingAttendanceOccurrenceIds: [backwardOldId, slotMatchOldId, weekdayFallbackOldId],
      existingReminderOccurrenceIds: [slotMatchOldId, weekdayFallbackOldId],
      nowMs: 2000,
    });

    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const nextOccurrences = buildScheduleOccurrences(plan.nextAllClassEvents, 2000);

    // 1. Forward cross-boundary move preserved on truncated mwEvent with exact original occurrenceId!
    const forwardPreserved = nextOccurrences.find((o) => o.occurrenceId === `${mwEvent.eventId}__2026-06-10`);
    expect(forwardPreserved).toMatchObject({
      localDate: '2026-06-16',
      originalDate: '2026-06-10',
      exceptionKind: 'moved',
    });

    // 2. Backward cross-boundary move preserved as frozen single-date event on 2026-06-14!
    expect(plan.preservedBackwardEvents).toHaveLength(1);
    const backwardPreserved = nextOccurrences.find(
      (o) => o.eventId === plan.preservedBackwardEvents[0].eventId,
    );
    expect(backwardPreserved).toMatchObject({
      localDate: '2026-06-14',
      originalDate: '2026-06-15',
      exceptionKind: 'moved',
      startMinute: 600,
    });

    // 3. Migrations cover preserved_backward, slot_id, and unique_weekday fallback
    expect(plan.attendanceMigrations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromOccurrenceId: backwardOldId,
          toOccurrenceId: `${plan.preservedBackwardEvents[0].eventId}__2026-06-15`,
          matchStrategy: 'preserved_backward',
        }),
        expect.objectContaining({
          fromOccurrenceId: slotMatchOldId,
          matchStrategy: 'slot_id',
        }),
        expect.objectContaining({
          fromOccurrenceId: weekdayFallbackOldId,
          matchStrategy: 'unique_weekday',
        }),
      ]),
    );
    expect(plan.reminderMigrations).toHaveLength(2);
    expect(plan.obsoleteAttendanceOccurrenceIds).toEqual([]);

    // 4. Re-running a timetable update at the same effectiveFrom preserves the already-extracted backward event intact
    const secondPlan = planClassTimetableUpdate({
      classId: 'C1',
      className: 'IELTS 6.5',
      teacherId: 't1',
      existingTerm: plan.term,
      existingClassEvents: plan.nextAllClassEvents,
      nextSlots: [
        { slotId: 'slot_mw', weekdays: [1, 3], startMinute: 1200, durationMinutes: 90 },
      ],
      effectiveFrom: '2026-06-15',
      nowMs: 3000,
    });
    expect(secondPlan.ok).toBe(true);
    if (secondPlan.ok) {
      expect(secondPlan.preservedBackwardEvents).toHaveLength(0);
      expect(secondPlan.keptEvents.some((e) => e.eventId === plan.preservedBackwardEvents[0].eventId)).toBe(true);
    }
  });

  it('refuses ambiguous same-weekday fallback when two slots share a weekday with changed slotIds', () => {
    const initialEvents = buildClassScheduleEvents({
      classId: 'AMB1',
      className: 'Weekend Split',
      teacherId: 't1',
      term: { startDate: '2026-06-01', endDate: '2026-06-30' },
      slots: [
        { slotId: 'sat_am', weekdays: [6], startMinute: 540, durationMinutes: 90 },
        { slotId: 'sat_pm', weekdays: [6], startMinute: 900, durationMinutes: 90 },
      ],
      nowMs: 1000,
    });
    const oldSatAmId = `${initialEvents[0].eventId}__2026-06-20`;
    const plan = planClassTimetableUpdate({
      classId: 'AMB1',
      className: 'Weekend Split',
      teacherId: 't1',
      existingTerm: makeTerm('2026-06-01', '2026-06-30', 8),
      existingClassEvents: initialEvents,
      nextSlots: [
        { slotId: 'sat_new_1', weekdays: [6], startMinute: 540, durationMinutes: 90 },
        { slotId: 'sat_new_2', weekdays: [6], startMinute: 900, durationMinutes: 90 },
      ],
      effectiveFrom: '2026-06-15',
      existingAttendanceOccurrenceIds: [oldSatAmId],
      nowMs: 2000,
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.attendanceMigrations).toEqual([]);
      expect(plan.obsoleteAttendanceOccurrenceIds).toEqual([oldSatAmId]);
    }
  });

  it('enforces the 366-session total cap across frozen + new regular events', () => {
    const dailyEvent = buildClassScheduleEvents({
      classId: 'CAP1',
      className: 'Intensive',
      teacherId: 't1',
      term: { startDate: '2026-01-01', endDate: '2026-07-01' }, // 182 days
      slots: [{ slotId: 'd1', weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 540, durationMinutes: 60 }],
      nowMs: 1000,
    });
    // Effective from 2026-07-02 with 2 daily slots until 2026-10-31 (122 * 2 = 244 + 182 frozen = 426 > 366)
    const plan = planClassTimetableUpdate({
      classId: 'CAP1',
      className: 'Intensive',
      teacherId: 't1',
      existingTerm: makeTerm('2026-01-01', '2026-07-01', 182),
      existingClassEvents: dailyEvent,
      nextTerm: { startDate: '2026-01-01', endDate: '2026-10-31' },
      nextSlots: [
        { slotId: 'd1', weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 540, durationMinutes: 60 },
        { slotId: 'd2', weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 900, durationMinutes: 60 },
      ],
      effectiveFrom: '2026-07-02',
      nowMs: 2000,
    });
    expect(plan).toMatchObject({ ok: false, code: 'OCCURRENCE_CAP_EXCEEDED' });
  });
});

describe('planClassTermExtension', () => {
  const mwfSlot: ClassScheduleSlot = { slotId: 'mwf', weekdays: [1, 3, 5], startMinute: 1080, durationMinutes: 90 };

  it('uses max(today, oldEnd + 1) so late extensions never back-create fake past sessions', () => {
    const oldTerm = makeTerm('2026-05-01', '2026-05-31', 13);
    const events = buildClassScheduleEvents({
      classId: 'EXT1',
      className: 'Grade 10',
      teacherId: 't1',
      term: oldTerm,
      slots: [mwfSlot],
      nowMs: 1000,
    });

    // Late extension on a completed class when today is 2026-06-15 (gap: June 1..June 14!)
    const lateExt = planClassTermExtension({
      classId: 'EXT1',
      className: 'Grade 10',
      teacherId: 't1',
      currentStatus: 'completed',
      oldTerm,
      existingClassEvents: events,
      preset: '1_month',
      todayKey: '2026-06-15',
      nowMs: localDateTimeToVietnamUtcMs('2026-06-15', 600),
    });

    expect(lateExt.ok).toBe(true);
    if (!lateExt.ok) return;
    expect(lateExt.effectiveFrom).toBe('2026-06-15');
    expect(lateExt.isGapExtension).toBe(true);
    expect(lateExt.nextStatus).toBe('active');
    expect(lateExt.createdEvents).toHaveLength(1);
    const allDates = buildScheduleOccurrences(lateExt.nextAllClassEvents, 0).map((o) => o.localDate);
    // No fake sessions between 2026-06-01 and 2026-06-14!
    expect(allDates.filter((d) => d >= '2026-06-01' && d < '2026-06-15')).toEqual([]);
    expect(allDates.some((d) => d === '2026-06-15')).toBe(true);
  });

  it('extends contiguous terms in-place, keeps paused classes paused, and rejects archived/deleted classes', () => {
    const oldTerm = makeTerm('2026-05-01', '2026-05-31', 13);
    const events = buildClassScheduleEvents({
      classId: 'EXT2',
      className: 'Grade 11',
      teacherId: 't1',
      term: oldTerm,
      slots: [mwfSlot],
      nowMs: 1000,
    });

    const pausedExt = planClassTermExtension({
      classId: 'EXT2',
      className: 'Grade 11',
      teacherId: 't1',
      currentStatus: 'paused',
      oldTerm,
      existingClassEvents: events,
      preset: { kind: 'n_sessions', count: 6 },
      todayKey: '2026-05-20',
      nowMs: localDateTimeToVietnamUtcMs('2026-05-20', 600),
    });
    expect(pausedExt.ok).toBe(true);
    if (pausedExt.ok) {
      expect(pausedExt.effectiveFrom).toBe('2026-06-01');
      expect(pausedExt.isGapExtension).toBe(false);
      expect(pausedExt.nextStatus).toBe('paused');
      expect(pausedExt.updatedEvents).toHaveLength(1);
      expect(pausedExt.createdEvents).toHaveLength(0);
      expect(pausedExt.addedSessionCount).toBe(6);
    }

    expect(
      planClassTermExtension({
        classId: 'EXT2',
        className: 'Grade 11',
        teacherId: 't1',
        currentStatus: 'archived',
        oldTerm,
        existingClassEvents: events,
        preset: '1_month',
        todayKey: '2026-05-20',
      }),
    ).toMatchObject({ ok: false, code: 'CLASS_NOT_EXTENDABLE' });
  });
});

describe('planLifecyclePauseRestoreOffExceptions', () => {
  it('materializes off exceptions only in [pausedAtMs, min(nowMs, endAtMs)) and preserves earlier same-day & attended sessions', () => {
    const term = makeTerm('2026-06-01', '2026-06-15', 7);
    const events = buildClassScheduleEvents({
      classId: 'LIFE1',
      className: 'Speaking',
      teacherId: 't1',
      term,
      slots: [
        { slotId: 'morning', weekdays: [1], startMinute: 540, durationMinutes: 60 }, // Mon 09:00
        { slotId: 'evening', weekdays: [1, 3], startMinute: 1080, durationMinutes: 60 }, // Mon/Wed 18:00
      ],
      nowMs: 1000,
    });
    const occs = buildScheduleOccurrences(events, 0);
    const monMorning = occs.find((o) => o.localDate === '2026-06-01' && o.startMinute === 540)!;
    const monEvening = occs.find((o) => o.localDate === '2026-06-01' && o.startMinute === 1080)!;
    const wedEvening = occs.find((o) => o.localDate === '2026-06-03' && o.startMinute === 1080)!;
    const nextMonMorning = occs.find((o) => o.localDate === '2026-06-08' && o.startMinute === 540)!;

    // Paused on Mon 2026-06-01 at 12:00 (after morning 09:00, before evening 18:00)
    // Resumed on Mon 2026-06-08 at 12:00; wedEvening already had attendance!
    const pausedAtMs = localDateTimeToVietnamUtcMs('2026-06-01', 720);
    const resumeAtMs = localDateTimeToVietnamUtcMs('2026-06-08', 720);

    const plan = planLifecyclePauseRestoreOffExceptions({
      action: 'resume',
      classEvents: events,
      pausedOrArchivedAtMs: pausedAtMs,
      nowMs: resumeAtMs,
      termEndAtMs: term.endAtMs,
      attendedOccurrenceIds: [wedEvening.occurrenceId],
    });

    expect(plan.reason).toBe('Class paused');
    expect(plan.transitionToCompleted).toBe(false);
    const offIds = plan.materializedExceptions.map((m) => m.occurrenceId);
    expect(offIds).not.toContain(monMorning.occurrenceId); // started before pausedAtMs
    expect(offIds).not.toContain(wedEvening.occurrenceId); // has attendance
    expect(offIds).toContain(monEvening.occurrenceId);
    expect(offIds).toContain(nextMonMorning.occurrenceId);
    for (const item of plan.materializedExceptions) {
      expect(item.exception).toMatchObject({ kind: 'off', canceled: true, reason: 'Class paused' });
    }

    // Restoring after term.endAtMs sets transitionToCompleted = true and uses 'Class archived'
    const restoreAfterEnd = planLifecyclePauseRestoreOffExceptions({
      action: 'restore',
      classEvents: events,
      pausedOrArchivedAtMs: pausedAtMs,
      nowMs: term.endAtMs + 86_400_000,
      termEndAtMs: term.endAtMs,
      attendedOccurrenceIds: [],
    });
    expect(restoreAfterEnd.reason).toBe('Class archived');
    expect(restoreAfterEnd.transitionToCompleted).toBe(true);
  });
});

describe('validateExceptionOperation (all 6 ScheduleExceptionActions)', () => {
  const baseTerm = makeTerm('2026-06-01', '2026-06-30', 9);
  const baseEvents = buildClassScheduleEvents({
    classId: 'EXC1',
    className: 'Grammar',
    teacherId: 't1',
    term: baseTerm,
    slots: [{ slotId: 'mw', weekdays: [1, 3], startMinute: 1080, durationMinutes: 90 }],
    nowMs: 1000,
  });
  const baseOccurrences = buildScheduleOccurrences(baseEvents, 0);
  const june3Occ = baseOccurrences.find((o) => o.localDate === '2026-06-03')!;

  it('handles day_off with atomic paired makeup, MAKEUP_IN_USE guard on restore_day_off, and cancel_adhoc back-link cleanup', () => {
    // Blocks day_off if session has attendance
    expect(
      validateExceptionOperation({
        action: 'day_off',
        classId: 'EXC1',
        className: 'Grammar',
        teacherId: 't1',
        classEvents: baseEvents,
        occurrenceId: june3Occ.occurrenceId,
        attendedOccurrenceIds: [june3Occ.occurrenceId],
        nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 600),
      }),
    ).toMatchObject({ ok: false, code: 'SESSION_HAS_ATTENDANCE' });

    // Retroactive past day_off defaults notifyStudents to false
    const pastOff = validateExceptionOperation({
      action: 'day_off',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: baseEvents,
      occurrenceId: june3Occ.occurrenceId,
      reason: 'Storm',
      nowMs: localDateTimeToVietnamUtcMs('2026-06-05', 600),
    });
    expect(pastOff.ok).toBe(true);
    if (pastOff.ok) {
      expect(pastOff.notificationPlans[0].defaultNotifyStudents).toBe(false);
    }

    // Atomic day_off + pairedMakeup
    const pairedOff = validateExceptionOperation({
      action: 'day_off',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: baseEvents,
      occurrenceId: june3Occ.occurrenceId,
      reason: 'Holiday',
      pairedMakeup: { localDate: '2026-06-04', startMinute: 1080, durationMinutes: 90 },
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 600),
    });
    expect(pairedOff.ok).toBe(true);
    if (!pairedOff.ok) return;
    expect(pairedOff.createdEvents).toHaveLength(1);
    expect(pairedOff.createdEvents[0].classSchedule?.occurrenceKind).toBe('makeup');
    const makeupOccId = `${pairedOff.createdEvents[0].eventId}__2026-06-04`;

    // restore_day_off without keepMakeup fails with MAKEUP_IN_USE
    const blockedRestore = validateExceptionOperation({
      action: 'restore_day_off',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: pairedOff.nextAllClassEvents,
      occurrenceId: june3Occ.occurrenceId,
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 700),
    });
    expect(blockedRestore).toMatchObject({
      ok: false,
      code: 'MAKEUP_IN_USE',
      linkedMakeupOccurrenceId: makeupOccId,
    });

    // restore_day_off with keepMakeup: true succeeds
    const allowedRestore = validateExceptionOperation({
      action: 'restore_day_off',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: pairedOff.nextAllClassEvents,
      occurrenceId: june3Occ.occurrenceId,
      keepMakeup: true,
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 700),
    });
    expect(allowedRestore.ok).toBe(true);

    // cancel_adhoc on linked makeup clears back-link so restore_day_off works without keepMakeup
    const cancelMakeup = validateExceptionOperation({
      action: 'cancel_adhoc',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: pairedOff.nextAllClassEvents,
      occurrenceId: makeupOccId,
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 700),
    });
    expect(cancelMakeup.ok).toBe(true);
    if (!cancelMakeup.ok) return;

    const cleanRestore = validateExceptionOperation({
      action: 'restore_day_off',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: cancelMakeup.nextAllClassEvents,
      occurrenceId: june3Occ.occurrenceId,
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 800),
    });
    expect(cleanRestore.ok).toBe(true);
  });

  it('handles reschedule (stable occurrenceId), extra, standalone makeup, and cancel_adhoc guards', () => {
    const moved = validateExceptionOperation({
      action: 'reschedule',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: baseEvents,
      occurrenceId: june3Occ.occurrenceId,
      localDate: '2026-06-04',
      startMinute: 1140,
      durationMinutes: 90,
      reason: 'Teacher workshop',
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 600),
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.affectedOccurrences[0]).toMatchObject({
      occurrenceId: june3Occ.occurrenceId, // stable!
      localDate: '2026-06-04',
      originalDate: '2026-06-03',
      startMinute: 1140,
      exceptionKind: 'moved',
      exceptionReason: 'Teacher workshop',
    });

    // Extra session overlapping the moved session fails with OVERLAP_CONFLICT
    const overlapExtra = validateExceptionOperation({
      action: 'extra',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: moved.nextAllClassEvents,
      localDate: '2026-06-04',
      startMinute: 1170,
      durationMinutes: 60,
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 700),
    });
    expect(overlapExtra).toMatchObject({ ok: false, code: 'OVERLAP_CONFLICT' });

    // Non-overlapping extra succeeds
    const validExtra = validateExceptionOperation({
      action: 'extra',
      classId: 'EXC1',
      className: 'Grammar',
      teacherId: 't1',
      classEvents: moved.nextAllClassEvents,
      localDate: '2026-06-06',
      startMinute: 540,
      durationMinutes: 90,
      title: 'Mock Exam',
      nowMs: localDateTimeToVietnamUtcMs('2026-06-01', 700),
    });
    expect(validExtra.ok).toBe(true);
    if (!validExtra.ok) return;
    expect(validExtra.createdEvents[0].classSchedule?.occurrenceKind).toBe('extra');

    // cancel_adhoc rejects regular sessions with USE_DAY_OFF
    expect(
      validateExceptionOperation({
        action: 'cancel_adhoc',
        classId: 'EXC1',
        className: 'Grammar',
        teacherId: 't1',
        classEvents: validExtra.nextAllClassEvents,
        occurrenceId: june3Occ.occurrenceId,
      }),
    ).toMatchObject({ ok: false, code: 'USE_DAY_OFF' });

    // cancel_adhoc rejects ad-hoc session with attendance
    const extraOccId = validExtra.affectedOccurrences[0].occurrenceId;
    expect(
      validateExceptionOperation({
        action: 'cancel_adhoc',
        classId: 'EXC1',
        className: 'Grammar',
        teacherId: 't1',
        classEvents: validExtra.nextAllClassEvents,
        occurrenceId: extraOccId,
        attendedOccurrenceIds: [extraOccId],
      }),
    ).toMatchObject({ ok: false, code: 'SESSION_HAS_ATTENDANCE' });
  });

  it('handles events with missing recurrence defensively without throwing', () => {
    const legacyExtraWithoutRecurrence = {
      eventId: 'evt_legacy_extra',
      teacherId: 't1',
      title: 'Legacy Extra',
      localDate: '2026-06-06',
      startMinute: 540,
      durationMinutes: 90,
      target: { kind: 'class' as const, id: 'EXC1', label: 'Grammar' },
      canceled: false,
      notifyStudents: true,
      classSchedule: { classId: 'EXC1', occurrenceKind: 'extra' as const },
      createdAtMs: 1000,
      updatedAtMs: 1000,
    } as unknown as TeacherScheduleEvent;

    const mixedEvents = [...baseEvents, legacyExtraWithoutRecurrence];
    const occurrences = buildScheduleOccurrences(mixedEvents, 0, { includeCanceled: true });
    expect(occurrences.some((occ) => occ.eventId === 'evt_legacy_extra' && occ.localDate === '2026-06-06')).toBe(true);
    expect(extractActiveSlotsFromClassEvents(mixedEvents)).toHaveLength(1);
  });
});

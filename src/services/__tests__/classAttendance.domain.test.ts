import { describe, expect, it } from 'vitest';
import type { ClassAttendance, LessonNote } from '../../types/classAttendance.types.ts';
import {
  localDateTimeToVietnamUtcMs,
  type TeacherScheduleOccurrence,
} from '../teacherSchedule.domain.ts';
import {
  buildAttendanceCsv,
  buildClassAttendanceLedger,
  buildStudentMyAttendance,
  computeAttendanceStats,
  filterRosterJoinedBeforeSession,
  FORMER_STUDENT_LABEL,
  formatAttendanceRate,
  resolveAttendanceRoster,
  sanitizeCsvCell,
  stripHistorySentinel,
  validateAttendanceWrite,
  type ClassStudentRosterInput,
} from '../classAttendance.domain.ts';

function makeOccurrence(
  occurrenceId: string,
  localDate: string,
  startMinute: number,
  overrides: Partial<TeacherScheduleOccurrence> = {},
): TeacherScheduleOccurrence {
  const startAtMs = localDateTimeToVietnamUtcMs(localDate, startMinute);
  return {
    occurrenceId,
    eventId: occurrenceId.split('__')[0],
    teacherId: 't1',
    title: 'Class 8A',
    localDate,
    startMinute,
    durationMinutes: 90,
    startAtMs,
    endAtMs: startAtMs + 90 * 60_000,
    target: { kind: 'class', id: 'c1', label: 'Class 8A' },
    isPast: false,
    classSchedule: { classId: 'c1', slotId: 's1', occurrenceKind: 'regular' },
    ...overrides,
  };
}

describe('stripHistorySentinel & filterRosterJoinedBeforeSession', () => {
  it('strips "!" sentinel, non-strings, empty strings, and duplicates', () => {
    expect(stripHistorySentinel(['!'])).toEqual([]);
    expect(stripHistorySentinel(['!', 's1', '', '  ', 123, null, 's2', 's1', '!'])).toEqual(['s1', 's2']);
    expect(stripHistorySentinel(null)).toEqual([]);
    expect(stripHistorySentinel(undefined)).toEqual([]);
  });

  it('filters active students joined on or before session start and skips removed/pending_approval', () => {
    const startAtMs = localDateTimeToVietnamUtcMs('2026-06-03', 1080);
    const students: Record<string, ClassStudentRosterInput> = {
      s1: { id: 's1', uid: 's1', name: 'An Nguyen', status: 'active', joinedAt: startAtMs - 10_000 },
      s2: { id: 's2', uid: 's2', name: 'Binh Tran', status: 'active', joinedAt: startAtMs }, // exact boundary included
      s3: { id: 's3', uid: 's3', name: 'Cuong Le', status: 'active', joinedAt: startAtMs + 1 }, // late joiner excluded
      s4: { id: 's4', uid: 's4', name: 'Dung Pham', status: 'removed', joinedAt: startAtMs - 10_000 },
      s5: { id: 's5', uid: 's5', name: 'Em Vu', status: 'pending_approval', joinedAt: startAtMs - 10_000 },
    };
    expect(filterRosterJoinedBeforeSession(students, startAtMs)).toEqual([
      { id: 's1', name: 'An Nguyen' },
      { id: 's2', name: 'Binh Tran' },
    ]);
  });
});

describe('resolveAttendanceRoster', () => {
  const startAtMs = localDateTimeToVietnamUtcMs('2026-06-03', 1080);
  const currentStudents: Record<string, ClassStudentRosterInput> = {
    s1: { id: 's1', uid: 's1', name: 'An Updated', status: 'active', joinedAt: startAtMs - 5000 },
    s4: { id: 's4', uid: 's4', name: 'Late Joiner', status: 'active', joinedAt: startAtMs + 5000 },
  };

  it('resolves display names via currentStudents > rosterSnapshot > "Former student" and supports late joiners', () => {
    const resolved = resolveAttendanceRoster({
      occurrenceStartAtMs: startAtMs,
      isPastOrStarted: true,
      historyIds: ['!', 's1', 's2', 's3'],
      attendance: {
        rosterSnapshot: [
          { id: 's1', name: 'An Old Name' },
          { id: 's2', name: 'Removed Student Snapshot' },
        ],
        records: {},
      },
      currentClassStudents: currentStudents,
      includeLateJoinerIds: ['s4'],
    });

    expect(resolved.members).toEqual([
      { id: 's1', name: 'An Updated' },
      { id: 's3', name: FORMER_STUDENT_LABEL },
      { id: 's4', name: 'Late Joiner' },
      { id: 's2', name: 'Removed Student Snapshot' },
    ]);
    expect(resolved.lateJoinerCandidates).toEqual([]);
  });

  it('treats ["!"] as empty roster by default and recovers joined-before students when allowStaleSentinelRecovery is true', () => {
    const ledgerView = resolveAttendanceRoster({
      occurrenceStartAtMs: startAtMs,
      isPastOrStarted: true,
      historyIds: ['!'],
      attendance: null,
      currentClassStudents: currentStudents,
      allowStaleSentinelRecovery: false,
    });
    expect(ledgerView.members).toEqual([]);
    expect(ledgerView.hasStaleEmptySentinel).toBe(true);
    expect(ledgerView.lateJoinerCandidates).toEqual([
      { id: 's1', name: 'An Updated' },
      { id: 's4', name: 'Late Joiner' },
    ]);

    const rollCallView = resolveAttendanceRoster({
      occurrenceStartAtMs: startAtMs,
      isPastOrStarted: true,
      historyIds: ['!'],
      attendance: null,
      currentClassStudents: currentStudents,
      allowStaleSentinelRecovery: true,
    });
    expect(rollCallView.members).toEqual([{ id: 's1', name: 'An Updated' }]);
    expect(rollCallView.lateJoinerCandidates).toEqual([{ id: 's4', name: 'Late Joiner' }]);
  });
});

describe('validateAttendanceWrite', () => {
  const occ = makeOccurrence('ev1__2026-06-03', '2026-06-03', 1080);
  const currentStudents: Record<string, ClassStudentRosterInput> = {
    s1: { id: 's1', uid: 's1', name: 'An', status: 'active', joinedAt: occ.startAtMs - 5000 },
    s2: { id: 's2', uid: 's2', name: 'Binh', status: 'active', joinedAt: occ.startAtMs - 5000 },
    s3: { id: 's3', uid: 's3', name: 'Late Cuong', status: 'active', joinedAt: occ.startAtMs + 5000 },
  };

  it('rejects canceled day-off sessions with SESSION_CANCELED', () => {
    const offOcc = makeOccurrence('ev1__2026-06-03', '2026-06-03', 1080, {
      canceled: true,
      exceptionKind: 'off',
    });
    const res = validateAttendanceWrite({
      classId: 'c1',
      occurrence: offOcc,
      nowMs: offOcc.startAtMs + 1000,
      records: { s1: { status: 'present' } },
      rollCallTaken: true,
      currentClassStudents: currentStudents,
      actorUid: 't1',
    });
    expect(res).toMatchObject({ valid: false, code: 'SESSION_CANCELED' });
  });

  it('enforces excused-only with rollCallTaken=false and rosterSnapshot=null before session starts', () => {
    const beforeStart = occ.startAtMs - 60_000;

    for (const forbidden of ['present', 'late', 'absent'] as const) {
      expect(
        validateAttendanceWrite({
          classId: 'c1',
          occurrence: occ,
          nowMs: beforeStart,
          records: { s1: { status: forbidden } },
          rollCallTaken: true,
          currentClassStudents: currentStudents,
          actorUid: 't1',
        }),
      ).toMatchObject({ valid: false, code: 'UPCOMING_EXCUSED_ONLY' });
    }

    const okRes = validateAttendanceWrite({
      classId: 'c1',
      occurrence: occ,
      nowMs: beforeStart,
      records: { s1: { status: 'excused', note: 'Family trip' } },
      rollCallTaken: true, // must be forced to false!
      currentClassStudents: currentStudents,
      actorUid: 't1',
    });
    expect(okRes.valid).toBe(true);
    if (okRes.valid) {
      expect(okRes.isUpcoming).toBe(true);
      expect(okRes.attendance.rollCallTaken).toBe(false);
      expect(okRes.attendance.rosterSnapshot).toBeNull();
      expect(okRes.attendance.records.s1).toEqual({
        status: 'excused',
        note: 'Family trip',
        updatedAtMs: beforeStart,
        updatedBy: 't1',
      });
    }
  });

  it('allows all 4 statuses after start, snapshots roster names, supports late joiners, and flags stale sentinel overwrite', () => {
    const afterStart = occ.startAtMs + 60_000;
    const res = validateAttendanceWrite({
      classId: 'c1',
      occurrence: occ,
      nowMs: afterStart,
      records: {
        s1: { status: 'present' },
        s2: { status: 'late', note: '10m late' },
        s3: { status: 'absent' },
      },
      rollCallTaken: true,
      includeLateJoinerIds: ['s3'],
      historyIds: ['!'],
      currentClassStudents: currentStudents,
      actorUid: 't1',
    });

    expect(res.valid).toBe(true);
    if (!res.valid) return;
    expect(res.isUpcoming).toBe(false);
    expect(res.shouldOverwriteStaleHistorySentinel).toBe(true);
    expect(res.attendance.rollCallTaken).toBe(true);
    expect(res.attendance.rosterSnapshot).toEqual([
      { id: 's1', name: 'An' },
      { id: 's2', name: 'Binh' },
      { id: 's3', name: 'Late Cuong' },
    ]);
    expect(res.attendance.includeLateJoinerIds).toEqual(['s3']);
  });
});

describe('computeAttendanceStats & formatAttendanceRate', () => {
  it('excludes excused from denominator and formats 90% (18/20)', () => {
    const statuses = [
      ...Array.from({ length: 16 }, () => 'present' as const),
      ...Array.from({ length: 2 }, () => 'late' as const),
      ...Array.from({ length: 2 }, () => 'absent' as const),
      ...Array.from({ length: 5 }, () => 'excused' as const),
    ];
    const stats = computeAttendanceStats(statuses);
    expect(stats).toEqual({
      present: 16,
      late: 2,
      absent: 2,
      excused: 5,
      attendedTotal: 18,
      countedTotal: 20,
      totalMarked: 25,
      rate: 0.9,
      ratePercent: 90,
      rateLabel: '90% (18/20)',
    });
    expect(formatAttendanceRate(stats)).toBe('90% (18/20)');
  });

  it('returns null rate and em-dash label when only excused or no records exist', () => {
    const onlyExcused = computeAttendanceStats(['excused', 'excused']);
    expect(onlyExcused.rate).toBeNull();
    expect(onlyExcused.ratePercent).toBeNull();
    expect(onlyExcused.rateLabel).toBe('—');
    expect(onlyExcused.excused).toBe(2);
    expect(computeAttendanceStats([]).rateLabel).toBe('—');
  });
});

describe('buildClassAttendanceLedger & buildStudentMyAttendance', () => {
  const occ1 = makeOccurrence('ev1__2026-06-01', '2026-06-01', 1080, { isPast: true });
  const occ2Off = makeOccurrence('ev1__2026-06-03', '2026-06-03', 1080, {
    isPast: true,
    canceled: true,
    exceptionKind: 'off',
    exceptionReason: 'Holiday',
  });
  const occ3 = makeOccurrence('ev1__2026-06-05', '2026-06-05', 1080, { isPast: true });
  const nowMs = localDateTimeToVietnamUtcMs('2026-06-10', 600);

  const attendanceByOccurrenceId: Record<string, ClassAttendance> = {
    [occ1.occurrenceId]: {
      occurrenceId: occ1.occurrenceId,
      classId: 'c1',
      records: {
        s1: { status: 'present', updatedAtMs: 100, updatedBy: 't1' },
        s2: { status: 'absent', note: 'No show', updatedAtMs: 100, updatedBy: 't1' },
        s_removed: { status: 'late', updatedAtMs: 100, updatedBy: 't1' },
      },
      rollCallTaken: true,
      rosterSnapshot: [
        { id: 's1', name: 'An' },
        { id: 's2', name: 'Binh' },
        { id: 's_removed', name: 'Linh Former' },
      ],
      updatedAtMs: 100,
      updatedBy: 't1',
    },
    [occ3.occurrenceId]: {
      occurrenceId: occ3.occurrenceId,
      classId: 'c1',
      records: {
        s1: { status: 'excused', note: 'Doctor', updatedAtMs: 200, updatedBy: 't1' },
        s2: { status: 'present', updatedAtMs: 200, updatedBy: 't1' },
      },
      rollCallTaken: true,
      rosterSnapshot: [
        { id: 's1', name: 'An' },
        { id: 's2', name: 'Binh' },
      ],
      updatedAtMs: 200,
      updatedBy: 't1',
    },
  };

  const lessonNotesByOccurrenceId: Record<string, LessonNote> = {
    [occ1.occurrenceId]: {
      occurrenceId: occ1.occurrenceId,
      classId: 'c1',
      text: 'Unit 1 Past Simple',
      updatedAtMs: 150,
      updatedBy: 't1',
    },
    [occ2Off.occurrenceId]: {
      occurrenceId: occ2Off.occurrenceId,
      classId: 'c1',
      text: 'Should be hidden on off session',
      updatedAtMs: 160,
      updatedBy: 't1',
    },
  };

  const currentStudents: Record<string, ClassStudentRosterInput> = {
    s1: { id: 's1', uid: 's1', name: 'An', status: 'active', joinedAt: occ1.startAtMs - 1000 },
    s2: { id: 's2', uid: 's2', name: 'Binh', status: 'active', joinedAt: occ1.startAtMs - 1000 },
  };

  it('builds the teacher ledger preserving removed student names, hiding off-session notes, and treating ["!"] as empty', () => {
    const ledger = buildClassAttendanceLedger({
      classId: 'c1',
      className: 'Class 8A',
      occurrences: [occ3, occ1, occ2Off],
      attendanceByOccurrenceId,
      historyByOccurrenceId: {
        [occ1.occurrenceId]: ['s1', 's2', 's_removed'],
        [occ3.occurrenceId]: ['!'],
      },
      currentClassStudents: currentStudents,
      lessonNotesByOccurrenceId,
      nowMs,
    });

    expect(ledger.sessions.map((s) => s.occurrenceId)).toEqual([
      occ1.occurrenceId,
      occ2Off.occurrenceId,
      occ3.occurrenceId,
    ]);
    expect(ledger.lessonNotes[occ1.occurrenceId]?.text).toBe('Unit 1 Past Simple');
    expect(ledger.lessonNotes[occ2Off.occurrenceId]).toBeUndefined();

    const formerRow = ledger.students.find((s) => s.studentId === 's_removed');
    expect(formerRow).toMatchObject({
      name: 'Linh Former',
      isFormer: true,
      stats: { late: 1, rateLabel: '100% (1/1)' },
    });
  });

  it('builds strictly single-student private attendance with zero sibling student leakage', () => {
    const mine = buildStudentMyAttendance({
      classId: 'c1',
      studentId: 's1',
      occurrences: [occ1, occ2Off, occ3],
      attendanceByOccurrenceId,
      historyByOccurrenceId: {
        [occ1.occurrenceId]: ['s1', 's2'],
        [occ3.occurrenceId]: ['!'],
      },
      lessonNotesByOccurrenceId,
      nowMs,
    });

    const serialized = JSON.stringify(mine);
    expect(serialized).not.toContain('s2');
    expect(serialized).not.toContain('Binh');
    expect(serialized).not.toContain('No show');
    expect(serialized).not.toContain('s_removed');
    expect(serialized).not.toContain('Linh Former');

    expect(mine.summary).toMatchObject({
      present: 1,
      late: 0,
      absent: 0,
      excused: 1,
      rateLabel: '100% (1/1)',
    });
    expect(mine.sessions[1]).toMatchObject({ canceled: true, status: null, lessonNote: null });
    expect(mine.sessions[2]).toMatchObject({ status: 'excused', note: 'Doctor', rollCallTaken: true });

    // Sentinel '!' as studentId never resolves any record
    const sentinelView = buildStudentMyAttendance({
      classId: 'c1',
      studentId: '!',
      occurrences: [occ1, occ3],
      attendanceByOccurrenceId,
      historyByOccurrenceId: { [occ3.occurrenceId]: ['!'] },
      nowMs,
    });
    expect(sentinelView.summary.totalMarked).toBe(0);
    expect(sentinelView.summary.rateLabel).toBe('—');
  });
});

describe('sanitizeCsvCell & buildAttendanceCsv (RFC-4180 + formula safety)', () => {
  it('prefixes leading apostrophe for formula-injection characters and quotes per RFC-4180', () => {
    expect(sanitizeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCsvCell('-10+20')).toBe("'-10+20");
    expect(sanitizeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(sanitizeCsvCell('  =1+1')).toBe("'  =1+1");
    expect(sanitizeCsvCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeCsvCell('\r=1+1')).toBe('"\'\r=1+1"');
    expect(sanitizeCsvCell('Nguyen, "An"')).toBe('"Nguyen, ""An"""');
    expect(sanitizeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
    // Em-dash used for empty rate must remain untouched
    expect(sanitizeCsvCell('—')).toBe('—');
  });

  it('exports a complete formula-safe RFC-4180 CSV from a class attendance ledger', () => {
    const occ1 = makeOccurrence('ev1__2026-06-01', '2026-06-01', 1080, { isPast: true });
    const occ2Off = makeOccurrence('ev1__2026-06-03', '2026-06-03', 1080, {
      isPast: true,
      canceled: true,
      exceptionKind: 'off',
    });

    const ledger = buildClassAttendanceLedger({
      classId: 'c1',
      occurrences: [occ1, occ2Off],
      attendanceByOccurrenceId: {
        [occ1.occurrenceId]: {
          occurrenceId: occ1.occurrenceId,
          classId: 'c1',
          records: {
            s1: { status: 'excused', note: '=HYPERLINK("x")', updatedAtMs: 1, updatedBy: 't1' },
          },
          rollCallTaken: true,
          rosterSnapshot: [{ id: 's1', name: '=CMD("calc"), Bob' }],
          updatedAtMs: 1,
          updatedBy: 't1',
        },
      },
      currentClassStudents: {},
      nowMs: localDateTimeToVietnamUtcMs('2026-06-05', 600),
    });

    const csv = buildAttendanceCsv(ledger);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('Student,Rate,Present,Late,Absent,Excused,2026-06-01 18:00,2026-06-03 18:00 (Off)');
    expect(lines[1]).toBe('"\'=CMD(""calc""), Bob (Former)",—,0,0,0,1,"Excused (=HYPERLINK(""x""))",Off');
  });
});

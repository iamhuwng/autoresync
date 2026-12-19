import { describe, it, expect } from 'vitest';
import {
  collectCompletedDeletedUserIds,
  filterFirestoreCollectionForRestore,
  filterGdprEntities,
} from '../gdpr-filter';

describe('gdpr-filter (RTDB + Firestore Integrity v2 restore protection)', () => {
  it('unions live and backup completed deleted_users without excluding pending/cancelled accounts', () => {
    const ids = collectCompletedDeletedUserIds(
      {
        'stu-live-del': { userId: 'stu-live-del', status: 'completed' },
        'stu-pending': { userId: 'stu-pending', status: 'pending' },
      },
      {
        'stu-backup-del': { userId: 'stu-backup-del', status: 'completed' },
        'stu-cancelled': { userId: 'stu-cancelled', status: 'cancelled' },
      },
    );

    expect([...ids].sort()).toEqual(['stu-backup-del', 'stu-live-del']);

    const rtdb = filterGdprEntities({
      'stu-backup-del': { status: 'completed' },
      'stu-pending': { status: 'pending' },
    });
    expect(rtdb.excludedCount).toBe(1);
    expect(Object.keys(rtdb.filtered)).toEqual(['stu-pending']);
  });

  it('excludes deleted-student docs by studentId and _{studentId} suffix, skips start_idempotency, and skips expired timelines', () => {
    const deleted = new Set(['stu-del-1']);
    const nowMs = Date.parse('2026-12-19T00:00:00Z');

    // 1. homework_start_idempotency is always skipped
    const idem = filterFirestoreCollectionForRestore(
      'homework_start_idempotency',
      { op1: { studentId: { stringValue: 'stu-ok' } } },
      deleted,
      nowMs,
    );
    expect(idem.filtered).toEqual({});
    expect(idem.skippedCount).toBe(1);

    // 2. homework_integrity_reports filters deleted student by studentId field
    const reports = filterFirestoreCollectionForRestore(
      'homework_integrity_reports',
      {
        att_del: { studentId: { stringValue: 'stu-del-1' } },
        att_keep: { studentId: { stringValue: 'stu-active' } },
      },
      deleted,
      nowMs,
    );
    expect(Object.keys(reports.filtered)).toEqual(['att_keep']);
    expect(reports.skippedCount).toBe(1);

    // 3. teacher_student_accommodations filters by _{studentId} doc ID suffix even without studentId field
    const acc = filterFirestoreCollectionForRestore(
      'teacher_student_accommodations',
      {
        'teacher-1_stu-del-1': { active: { booleanValue: true } },
        'teacher-1_stu-active': { active: { booleanValue: true } },
      },
      deleted,
      nowMs,
    );
    expect(Object.keys(acc.filtered)).toEqual(['teacher-1_stu-active']);
    expect(acc.skippedCount).toBe(1);

    // 4. homework_integrity_timelines skips expired entries AND deleted students
    const timelines = filterFirestoreCollectionForRestore(
      'homework_integrity_timelines',
      {
        att_expired: {
          studentId: { stringValue: 'stu-active' },
          expireAt: { timestampValue: '2026-12-18T00:00:00Z' },
        },
        att_deleted: {
          studentId: { stringValue: 'stu-del-1' },
          expireAt: { timestampValue: '2027-03-01T00:00:00Z' },
        },
        att_valid: {
          studentId: { stringValue: 'stu-active' },
          expireAt: { timestampValue: '2027-03-01T00:00:00Z' },
        },
      },
      deleted,
      nowMs,
    );
    expect(Object.keys(timelines.filtered)).toEqual(['att_valid']);
    expect(timelines.skippedCount).toBe(2);
  });
});

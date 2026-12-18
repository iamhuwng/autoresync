import { describe, expect, it, vi } from 'vitest';
import {
  deliverOrdinaryRtdbNotice,
  validateOrdinaryRtdbEventPayload,
  type OrdinaryRtdbDatabase,
} from '../ordinary-rtdb-notifications.ts';

function createDb(initial: Record<string, unknown>): {
  values: Record<string, unknown>;
  db: OrdinaryRtdbDatabase;
  reads: string[];
  writes: string[];
} {
  const values: Record<string, unknown> = { ...initial };
  const reads: string[] = [];
  const writes: string[] = [];
  const db: OrdinaryRtdbDatabase = {
    read: vi.fn(async (path: string) => {
      reads.push(path);
      return Object.hasOwn(values, path) ? values[path] : null;
    }),
    create: vi.fn(async (path: string, value: unknown) => {
      writes.push(path);
      if (Object.hasOwn(values, path)) return false;
      values[path] = value;
      return true;
    }),
  };
  return { values, db, reads, writes };
}

describe('ordinary RTDB notifications (Stage 1)', () => {
  describe('class-membership', () => {
    it('delivers personalized paired notices on join-pending and replays safely after class rename', async () => {
      const occurredAt = Date.now() - 1000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/student1/role': 'student',
        'users/student1/displayName': 'Minh Tran',
        'users/teacher1/role': 'teacher',
        'classes/class1/createdBy': 'teacher1',
        'classes/class1/status': 'active',
        'classes/class1/name': 'IELTS Band 7',
        'classes/class1/classCode': 'IELTS7',
        'classes/class1/students/student1': {
          uid: 'student1',
          name: 'Spoofed Local Name',
          status: 'pending_approval',
          joinedAt: occurredAt,
        },
      });

      const payload = {
        kind: 'class-membership' as const,
        action: 'join-pending' as const,
        classId: 'class1',
        studentId: 'student1',
        occurredAt,
      };
      expect(validateOrdinaryRtdbEventPayload(payload)).toBe(true);

      const created = await deliverOrdinaryRtdbNotice({ payload, actorUid: 'student1', database: async () => db });
      expect(created).toEqual({
        httpStatus: 200,
        status: 'created',
        outcomes: [
          { recipient: 'student', status: 'created' },
          { recipient: 'teacher', status: 'created' },
        ],
      });

      const id = `ordinary_class_join-pending_class1_student1_${occurredAt}`;
      expect(values[`notifications/student1/${id}`]).toMatchObject({
        title: 'Class request pending',
        message: 'Your request to join "IELTS Band 7" is awaiting approval.',
        link: '/student/dashboard',
        read: false,
      });
      expect(values[`notifications/teacher1/${id}`]).toMatchObject({
        title: 'New class request',
        message: 'Minh Tran requested to join "IELTS Band 7".',
        link: '/teacher/classes/class1',
        read: false,
      });

      // Mark read + rename class before retry: replay must succeed and preserve read: true
      (values[`notifications/teacher1/${id}`] as Record<string, unknown>).read = true;
      values['classes/class1/name'] = 'Renamed IELTS 7.5';
      const replayed = await deliverOrdinaryRtdbNotice({ payload, actorUid: 'student1', database: async () => db });
      expect(replayed).toEqual({
        httpStatus: 200,
        status: 'replayed',
        outcomes: [
          { recipient: 'student', status: 'replayed' },
          { recipient: 'teacher', status: 'replayed' },
        ],
      });
      expect((values[`notifications/teacher1/${id}`] as Record<string, unknown>).read).toBe(true);
      expect((values[`notifications/teacher1/${id}`] as Record<string, unknown>).message).toBe('Minh Tran requested to join "IELTS Band 7".');
    });

    it('distinguishes direct-add vs approve and verifies absent student on reject', async () => {
      const occurredAt = Date.now() - 1000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/teacher1/role': 'teacher',
        'users/student1/role': 'student',
        'classes/class1/createdBy': 'teacher1',
        'classes/class1/status': 'active',
        'classes/class1/name': 'Grammar Core',
        'classes/class1/students/student1': {
          uid: 'student1',
          status: 'active',
          joinedAt: occurredAt,
          approvedAt: occurredAt,
          approvedBy: 'teacher1',
        },
      });

      // direct-add must be denied when approvedAt is present
      const forgedDirectAdd = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'class-membership', action: 'direct-add', classId: 'class1', studentId: 'student1', occurredAt },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(forgedDirectAdd.httpStatus).toBe(403);

      // approve succeeds
      const approved = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'class-membership', action: 'approve', classId: 'class1', studentId: 'student1', occurredAt },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(approved).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_class_approve_class1_student1_${occurredAt}`]).toMatchObject({
        title: 'Class request approved',
        message: 'Your request to join "Grammar Core" was approved.',
      });

      // reject requires students/student1 to be absent and membershipDecisions/student1 to match
      values['classes/class1/membershipDecisions/student1'] = {
        status: 'rejected',
        studentId: 'student1',
        decidedBy: 'teacher1',
        decidedAt: occurredAt,
      };
      const rejectWhileStillPresent = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'class-membership', action: 'reject', classId: 'class1', studentId: 'student1', occurredAt },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(rejectWhileStillPresent.httpStatus).toBe(403);

      delete values['classes/class1/students/student1'];
      const rejected = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'class-membership', action: 'reject', classId: 'class1', studentId: 'student1', occurredAt },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(rejected).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_class_reject_class1_student1_${occurredAt}`]).toMatchObject({
        title: 'Class request declined',
        message: 'Your request to join "Grammar Core" was declined.',
      });
    });

    it('denies non-owner teachers and falls back safely when student displayName is email-like', async () => {
      const occurredAt = Date.now() - 1000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/otherTeacher/role': 'teacher',
        'users/student1/role': 'student',
        'users/student1/displayName': 'student1@example.com',
        'users/teacher1/role': 'teacher',
        'classes/class1/createdBy': 'teacher1',
        'classes/class1/status': 'active',
        'classes/class1/classCode': 'C101',
        'classes/class1/students/student1': {
          uid: 'student1',
          status: 'pending_approval',
          joinedAt: occurredAt,
        },
      });

      const unauthorized = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'class-membership', action: 'approve', classId: 'class1', studentId: 'student1', occurredAt },
        actorUid: 'otherTeacher',
        database: async () => db,
      });
      expect(unauthorized.httpStatus).toBe(403);

      const join = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'class-membership', action: 'join-pending', classId: 'class1', studentId: 'student1', occurredAt },
        actorUid: 'student1',
        database: async () => db,
      });
      expect(join.httpStatus).toBe(200);
      expect(values[`notifications/teacher1/ordinary_class_join-pending_class1_student1_${occurredAt}`]).toMatchObject({
        message: 'A student requested to join "C101".',
      });
    });
  });

  describe('assignment-approved', () => {
    it('reads authoritative user display names directly and delivers paired teacher and student notices', async () => {
      const occurredAt = 1765000000000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/admin1/role': 'super_admin',
        'users/teacher1/role': 'teacher',
        'users/teacher1/displayName': 'Ms. Lan',
        'users/student1/role': 'student',
        'users/student1/displayName': 'Dung Hoang',
        'student_requests/req1': {
          id: 'req1',
          status: 'approved',
          reviewedBy: 'admin1',
          reviewedAt: occurredAt,
          studentId: 'student1',
          teacherId: 'teacher1',
          assignmentId: 'assign1',
          studentName: 'Spoofed Pending Name',
          teacherName: 'Spoofed Teacher Name',
        },
        'student_teacher_assignments/assign1': {
          id: 'assign1',
          status: 'active',
          studentId: 'student1',
          teacherId: 'teacher1',
        },
      });

      const res = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'assignment-approved', requestId: 'req1', occurredAt },
        actorUid: 'admin1',
        database: async () => db,
      });
      expect(res).toEqual({
        httpStatus: 200,
        status: 'created',
        outcomes: [
          { recipient: 'teacher', status: 'created' },
          { recipient: 'student', status: 'created' },
        ],
      });
      expect(values[`notifications/teacher1/ordinary_assignment_approved_req1_${occurredAt}`]).toMatchObject({
        title: 'Student Request Approved',
        message: 'Your request for Dung Hoang was approved.',
        link: '/teacher/students',
      });
      expect(values[`notifications/student1/ordinary_assignment_approved_req1_${occurredAt}`]).toMatchObject({
        title: 'New Teacher Assigned',
        message: 'Ms. Lan has been assigned as your teacher.',
        link: '/student/dashboard',
      });
    });

    it('denies non-admin actors', async () => {
      const { db, writes } = createDb({
        'users/teacher1/role': 'teacher',
      });
      const res = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'assignment-approved', requestId: 'req1', occurredAt: 1000 },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(res.httpStatus).toBe(403);
      expect(writes).toHaveLength(0);
    });
  });

  describe('course-type-decided', () => {
    it('delivers personalized approved and rejected notices while excluding rejectionReason', async () => {
      const occurredAt = 1765000000000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/admin1/role': 'super_admin',
        'users/teacher1/role': 'teacher',
        'course_type_requests/ct1': {
          id: 'ct1',
          status: 'approved',
          approvedBy: 'admin1',
          approvedAt: occurredAt,
          teacherId: 'teacher1',
          typeName: 'IELTS Speaking',
        },
        'course_type_requests/ct2': {
          id: 'ct2',
          status: 'rejected',
          handledBy: 'admin1',
          handledAt: occurredAt,
          teacherId: 'teacher1',
          typeName: 'Duplicate Track',
          rejectionReason: 'Internal admin note with private reason',
        },
      });

      const approved = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'course-type-decided', requestId: 'ct1', decision: 'approved', occurredAt },
        actorUid: 'admin1',
        database: async () => db,
      });
      expect(approved).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/teacher1/ordinary_course_type_approved_ct1_${occurredAt}`]).toMatchObject({
        title: 'Course Type Approved',
        message: 'Your course type request for "IELTS Speaking" was approved.',
        link: '/teacher/courses',
      });

      const rejected = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'course-type-decided', requestId: 'ct2', decision: 'rejected', occurredAt },
        actorUid: 'admin1',
        database: async () => db,
      });
      expect(rejected).toEqual({ httpStatus: 200, status: 'created' });
      const rejectedNotice = values[`notifications/teacher1/ordinary_course_type_rejected_ct2_${occurredAt}`] as Record<string, unknown>;
      expect(rejectedNotice).toMatchObject({
        title: 'Course Type Rejected',
        message: 'Your course type request for "Duplicate Track" was rejected.',
        link: '/teacher/courses',
      });
      expect(String(rejectedNotice.message)).not.toContain('Internal admin note');
    });
  });

  describe('course-request-decided (Stage 2)', () => {
    it('delivers personalized approved join and declined leave notices with course name', async () => {
      const occurredAt = 1765000005000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/teacher1/role': 'teacher',
        'users/student1/role': 'student',
        'courses/course1/ownerId': 'teacher1',
        'courses/course1/name': 'Live Course Name',
        'course_requests/cr1': {
          id: 'cr1',
          type: 'join',
          status: 'approved',
          requestedAt: occurredAt - 1000,
          processedAt: occurredAt,
          processedBy: 'teacher1',
          expiresAt: occurredAt + 60_000,
          studentId: 'student1',
          courseId: 'course1',
          teacherId: 'teacher1',
          courseName: 'Listening Intensive',
        },
        'course_requests/cr2': {
          id: 'cr2',
          type: 'unenroll',
          status: 'denied',
          requestedAt: occurredAt - 1000,
          processedAt: occurredAt,
          processedBy: 'teacher1',
          expiresAt: occurredAt + 60_000,
          studentId: 'student1',
          courseId: 'course1',
          teacherId: 'teacher1',
        },
      });

      const approved = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'course-request-decided', requestId: 'cr1', decision: 'approved', occurredAt },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(approved).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_course_request_approved_cr1_${occurredAt}`]).toMatchObject({
        title: 'Course Request Approved',
        message: 'Your request to join "Listening Intensive" was approved.',
        link: '/student/courses',
      });

      const denied = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'course-request-decided', requestId: 'cr2', decision: 'denied', occurredAt },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(denied).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_course_request_denied_cr2_${occurredAt}`]).toMatchObject({
        title: 'Course Request Declined',
        message: 'Your request to leave "Live Course Name" was declined.',
        link: '/student/courses',
      });
    });
  });

  describe('course-announcement-posted (Stage 2)', () => {
    it('verifies keyed enrollments, rejects ineligible/post-announcement rows, and writes personalized notices with conditional PUT', async () => {
      const createdAt = 1765000000000;
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/teacher1/role': 'teacher',
        'users/teacher1/displayName': 'Mr. Tuan',
        'users/student1/role': 'student',
        'users/student2/role': 'student',
        'users/student3/role': 'student',
        'courses/course1/ownerId': 'teacher1',
        'courses/course1/name': 'IELTS Band 7',
        'course_announcements/ann1': {
          id: 'ann1',
          courseId: 'course1',
          teacherId: 'teacher1',
          title: 'Mock exam schedule',
          createdAt,
        },
        'course_enrollments/enr1': {
          id: 'enr1',
          courseId: 'course1',
          studentId: 'student1',
          status: 'active',
          enrolledAt: createdAt - 5000,
          expiresAt: 0,
        },
        'course_enrollments/enr2': {
          id: 'enr2',
          courseId: 'course1',
          studentId: 'student2',
          status: 'active',
          enrolledAt: createdAt + 120_000, // enrolled well after announcement
          expiresAt: 0,
        },
        'course_enrollments/enr3': {
          id: 'enr3',
          courseId: 'other-course',
          studentId: 'student3',
          status: 'active',
          enrolledAt: createdAt - 5000,
          expiresAt: 0,
        },
      });

      const payload = {
        kind: 'course-announcement-posted' as const,
        eventId: 'ann1',
        enrollmentIds: ['enr1', 'enr2', 'enr3'],
      };
      expect(validateOrdinaryRtdbEventPayload(payload)).toBe(true);
      expect(validateOrdinaryRtdbEventPayload({
        kind: 'course-announcement-posted',
        eventId: 'ann1',
        enrollmentIds: Array.from({ length: 9 }, (_, i) => `enr${i}`),
      })).toBe(false);

      const res = await deliverOrdinaryRtdbNotice({ payload, actorUid: 'teacher1', database: async () => db });
      expect(res).toEqual({
        httpStatus: 200,
        status: 'created',
        outcomes: [
          { enrollmentId: 'enr1', status: 'created' },
          { enrollmentId: 'enr2', status: 'ineligible' },
          { enrollmentId: 'enr3', status: 'ineligible' },
        ],
      });
      expect(values['notifications/student1/ordinary_course_announcement_ann1']).toMatchObject({
        title: 'New course announcement',
        message: 'Mr. Tuan posted "Mock exam schedule" in "IELTS Band 7".',
        link: '/student/courses/course1',
        read: false,
      });

      const ineligibleOnly = await deliverOrdinaryRtdbNotice({
        payload: {
          kind: 'course-announcement-posted',
          eventId: 'ann1',
          enrollmentIds: ['enr2', 'enr3'],
        },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(ineligibleOnly).toEqual({
        httpStatus: 200,
        status: 'ineligible',
        outcomes: [
          { enrollmentId: 'enr2', status: 'ineligible' },
          { enrollmentId: 'enr3', status: 'ineligible' },
        ],
      });

      expect(validateOrdinaryRtdbEventPayload({
        kind: 'class-membership',
        action: { toString: () => 'join-pending' },
        classId: 'c1',
        studentId: 's1',
        occurredAt: createdAt,
      })).toBe(false);
      expect(values['notifications/student2/ordinary_course_announcement_ann1']).toBeUndefined();
      expect(values['notifications/student3/ordinary_course_announcement_ann1']).toBeUndefined();
    });
  });

  describe('result-completed, result-reviewed, and feedback-saved (Stage 2)', () => {
    it('supports 167+ byte Listening solo result IDs containing %2E on result-completed', async () => {
      const listeningResultId = 'listening_solo__course_material__student1__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';
      expect(listeningResultId.length).toBeGreaterThanOrEqual(167);
      const encoded = encodeURIComponent(listeningResultId);
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/student1/role': 'student',
        [`test_results/${encoded}/resultId`]: listeningResultId,
        [`test_results/${encoded}/studentId`]: 'student1',
        [`test_results/${encoded}/isGuest`]: false,
        [`test_results/${encoded}/submittedAt`]: 1765000000000,
        [`test_results/${encoded}/testTitle`]: 'Cambridge 18 Test 1',
      });

      const payload = { kind: 'result-completed' as const, resultId: listeningResultId };
      expect(validateOrdinaryRtdbEventPayload(payload)).toBe(true);

      const res = await deliverOrdinaryRtdbNotice({ payload, actorUid: 'student1', database: async () => db });
      expect(res).toEqual({ httpStatus: 200, status: 'created' });
      const noticePath = `notifications/student1/${encodeURIComponent(`ordinary_complete_${listeningResultId}`)}`;
      expect(values[noticePath]).toMatchObject({
        type: 'success',
        title: 'Test Complete',
        message: 'You completed "Cambridge 18 Test 1". View your result.',
        link: `/result/${encodeURIComponent(listeningResultId)}`,
      });
    });

    it('delivers result-reviewed and feedback-saved with 3-branch authority without reading feedback body', async () => {
      const eventId = '11111111-2222-4333-8444-555555555555';
      const { values, db, reads } = createDb({
        'system_flags/restore_in_progress': false,
        'users/teacher1/role': 'teacher',
        'users/student1/role': 'student',
        'test_results/res1/resultId': 'res1',
        'test_results/res1/studentId': 'student1',
        'test_results/res1/testId': 'test1',
        'test_results/res1/testTitle': 'Cambridge 18 Reading',
        'test_results/res1/submittedAt': 1765000000000,
        'test_results/res1/markingStatus': 'reviewed',
        'test_results/res1/reviewNotificationEventId': eventId,
        'test_results/res1/reviewedBy': 'teacher1',
        'test_results/res1/reviewedAt': 1765000001000,
        'test_results/res1/feedbackRevision': 1,
        'test_results/res1/visibility': {
          ownershipResolved: true,
          visibilityOwnerTeacherId: 'teacher1',
          contextType: 'course_material',
          sourceType: 'class',
          sourceId: 'class1',
          classId: 'class1',
          courseId: 'course1',
        },
        'test_results/res1/context': { type: 'course_material' },
        'classes/class1/createdBy': 'teacher1',
        'classes/class1/status': 'active',
        'classes/class1/courseId': 'course1',
        'classes/class1/students/student1/status': 'active',
        [`test_results/res1/feedbackHistory/${eventId}/eventId`]: eventId,
        [`test_results/res1/feedbackHistory/${eventId}/resultId`]: 'res1',
        [`test_results/res1/feedbackHistory/${eventId}/studentId`]: 'student1',
        [`test_results/res1/feedbackHistory/${eventId}/teacherId`]: 'teacher1',
        [`test_results/res1/feedbackHistory/${eventId}/type`]: 'overall',
        [`test_results/res1/feedbackHistory/${eventId}/timestamp`]: 1765000002000,
        [`test_results/res1/feedbackHistory/${eventId}/expectedRevision`]: 0,
        [`test_results/res1/feedbackHistory/${eventId}/revision`]: 1,
        [`test_results/res1/feedbackHistory/${eventId}/teacherName`]: 'Ms. Hoa',
        [`test_results/res1/feedbackHistory/${eventId}/feedback`]: 'PRIVATE FEEDBACK BODY MUST NEVER BE READ',
      });

      const reviewed = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'result-reviewed', resultId: 'res1', eventId },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(reviewed).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_review_res1_${eventId}`]).toMatchObject({
        type: 'success',
        title: 'Test Reviewed',
        message: 'Your teacher reviewed your result for "Cambridge 18 Reading". View your score.',
        link: '/result/res1',
      });

      const feedback = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'feedback-saved', resultId: 'res1', eventId },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(feedback).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_feedback_res1_${eventId}`]).toMatchObject({
        type: 'info',
        title: 'New Teacher Feedback',
        message: 'Ms. Hoa left feedback on "Cambridge 18 Reading".',
        link: '/result/res1',
      });
      expect(reads.some(path => path.endsWith('/feedback'))).toBe(false);
    });

    it('supports schema-v2 Writing homework authority branch for result-reviewed', async () => {
      const eventId = '22222222-2222-4333-8444-555555555555';
      const { values, db } = createDb({
        'system_flags/restore_in_progress': false,
        'users/teacher1/role': 'teacher',
        'users/student1/role': 'student',
        'test_results/wres1/resultId': 'wres1',
        'test_results/wres1/studentId': 'student1',
        'test_results/wres1/testId': 'wtest1',
        'test_results/wres1/testTitle': 'Writing Task 1',
        'test_results/wres1/submittedAt': 1000,
        'test_results/wres1/createdAt': 1000,
        'test_results/wres1/testType': 'homework',
        'test_results/wres1/testSkill': 'writing',
        'test_results/wres1/isGuest': false,
        'test_results/wres1/writingData/submissionId': 'wres1',
        'test_results/wres1/markingStatus': 'reviewed',
        'test_results/wres1/reviewNotificationEventId': eventId,
        'test_results/wres1/reviewedBy': 'teacher1',
        'test_results/wres1/reviewedAt': 2000,
        'test_results/wres1/context': {
          type: 'homework',
          source: { type: 'homework', id: 'hw1', submissionId: 'wres1' },
          assignment: { homeworkId: 'hw1' },
        },
        'result_notification_authority/wres1': {
          schemaVersion: 2,
          contextType: 'homework',
          resultId: 'wres1',
          studentId: 'student1',
          ownerTeacherId: 'teacher1',
          testId: 'wtest1',
          submittedAt: 1000,
          writingSubmittedAt: 1000,
          homeworkId: 'hw1',
          homeworkSubmissionId: 'sub1',
        },
      });

      const res = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'result-reviewed', resultId: 'wres1', eventId },
        actorUid: 'teacher1',
        database: async () => db,
      });
      expect(res).toEqual({ httpStatus: 200, status: 'created' });
      expect(values[`notifications/student1/ordinary_review_wres1_${eventId}`]).toMatchObject({
        message: 'Your teacher reviewed your result for "Writing Task 1". View your score.',
      });
    });
  });
});

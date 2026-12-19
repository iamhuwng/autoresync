import { buildRoute } from '../src/constants/routes.ts';
import {
  decryptOpaqueResultHandle,
  isOpaqueResultHandle,
  mintOpaqueResultHandle,
  parseResultHandleKeyring,
  type ResultHandleKeyring,
} from '../src/constants/resultHandleCodec.ts';
import {
  buildCanonicalNotification,
  firstPersonName,
  isCompatibleNotificationReplay,
  RESULT_ID_PATTERN,
  SAFE_ID_PATTERN as ID,
  UUID_PATTERN,
  type CanonicalNotificationRecord,
  type NotificationTemplateKind,
} from '../src/services/notificationTemplates.ts';

const CLASS_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const MAX_ANNOUNCEMENT_PAGE_SIZE = 8;

const row = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const positiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const nonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export const ORDINARY_RTDB_KINDS = [
  'class-membership',
  'assignment-approved',
  'course-type-decided',
  'course-request-decided',
  'course-announcement-posted',
  'result-completed',
  'result-reviewed',
  'feedback-saved',
] as const;

export type OrdinaryRtdbKind = typeof ORDINARY_RTDB_KINDS[number];

export type OrdinaryRtdbDatabase = {
  read(path: string, shallow?: boolean): Promise<unknown>;
  create(path: string, value: unknown): Promise<boolean>;
};

export type DeliveryItemStatus = 'created' | 'replayed' | 'conflict' | 'failed' | 'unknown' | 'ineligible';

export type OrdinaryRtdbDeliveryResponse = {
  httpStatus: number;
  status: string;
  outcomes?: Array<{ recipient?: 'student' | 'teacher'; enrollmentId?: string; status: DeliveryItemStatus }>;
};

export function validateOrdinaryRtdbEventPayload(input: Record<string, unknown> | null): input is Record<string, unknown> & { kind: OrdinaryRtdbKind } {
  if (!input || typeof input.kind !== 'string' || !ORDINARY_RTDB_KINDS.includes(input.kind as OrdinaryRtdbKind)) {
    return false;
  }
  const keys = Object.keys(input).sort().join(',');
  if (input.kind === 'class-membership') {
    return keys === 'action,classId,kind,occurredAt,studentId'
      && typeof input.action === 'string'
      && ['join-pending', 'direct-add', 'approve', 'reject'].includes(input.action)
      && typeof input.classId === 'string' && CLASS_ID.test(input.classId)
      && typeof input.studentId === 'string' && ID.test(input.studentId)
      && positiveInt(input.occurredAt);
  }
  if (input.kind === 'assignment-approved') {
    return keys === 'kind,occurredAt,requestId'
      && typeof input.requestId === 'string' && ID.test(input.requestId)
      && positiveInt(input.occurredAt);
  }
  if (input.kind === 'course-type-decided') {
    return keys === 'decision,kind,occurredAt,requestId'
      && typeof input.decision === 'string'
      && ['approved', 'rejected'].includes(input.decision)
      && typeof input.requestId === 'string' && ID.test(input.requestId)
      && positiveInt(input.occurredAt);
  }
  if (input.kind === 'course-request-decided') {
    return keys === 'decision,kind,occurredAt,requestId'
      && typeof input.decision === 'string'
      && ['approved', 'denied'].includes(input.decision)
      && typeof input.requestId === 'string' && ID.test(input.requestId)
      && positiveInt(input.occurredAt);
  }
  if (input.kind === 'course-announcement-posted') {
    if (keys !== 'enrollmentIds,eventId,kind' || typeof input.eventId !== 'string' || !ID.test(input.eventId)) {
      return false;
    }
    if (!Array.isArray(input.enrollmentIds) || input.enrollmentIds.length === 0 || input.enrollmentIds.length > MAX_ANNOUNCEMENT_PAGE_SIZE) {
      return false;
    }
    const seen = new Set<string>();
    for (const item of input.enrollmentIds) {
      if (typeof item !== 'string' || !ID.test(item) || seen.has(item)) return false;
      seen.add(item);
    }
    return true;
  }
  if (input.kind === 'result-completed') {
    return keys === 'kind,resultId'
      && typeof input.resultId === 'string' && RESULT_ID_PATTERN.test(input.resultId);
  }
  if (input.kind === 'result-reviewed' || input.kind === 'feedback-saved') {
    return keys === 'eventId,kind,resultId'
      && typeof input.resultId === 'string' && RESULT_ID_PATTERN.test(input.resultId)
      && typeof input.eventId === 'string' && UUID_PATTERN.test(input.eventId);
  }
  return false;
}

const RESULT_DETAIL_PREFIX = '/result/';

function resolveResultHandleKeyring(
  raw: string | ResultHandleKeyring | undefined,
): ResultHandleKeyring | null {
  if (!raw) return null;
  try {
    if (typeof raw === 'string') {
      return parseResultHandleKeyring(raw);
    }
    return parseResultHandleKeyring(JSON.stringify(raw));
  } catch {
    return null;
  }
}

function extractResultDetailSegment(link: unknown): string | null {
  if (typeof link !== 'string' || !link.startsWith(RESULT_DETAIL_PREFIX)) return null;
  const segment = link.slice(RESULT_DETAIL_PREFIX.length);
  if (!segment || segment.includes('/') || segment.includes('?') || segment.includes('#')) {
    return null;
  }
  return segment;
}

async function isCompatibleResultDetailReplay(
  saved: Record<string, unknown>,
  notice: CanonicalNotificationRecord,
  templateKind: NotificationTemplateKind,
  resultReplay?: { readonly canonicalResultId: string; readonly keyring: ResultHandleKeyring },
): Promise<boolean> {
  if (isCompatibleNotificationReplay(saved, notice, templateKind)) {
    return true;
  }
  if (!resultReplay || typeof saved.link !== 'string' || saved.link === notice.link) {
    return false;
  }
  const savedSegment = extractResultDetailSegment(saved.link);
  if (!savedSegment) return false;

  let sameCanonicalResult = false;
  if (savedSegment === resultReplay.canonicalResultId) {
    sameCanonicalResult = true;
  } else if (isOpaqueResultHandle(savedSegment)) {
    const decrypted = await decryptOpaqueResultHandle(savedSegment, resultReplay.keyring);
    sameCanonicalResult = decrypted?.kind === 'rtdb_result'
      && decrypted.resultId === resultReplay.canonicalResultId;
  } else {
    try {
      sameCanonicalResult = decodeURIComponent(savedSegment) === resultReplay.canonicalResultId;
    } catch {
      sameCanonicalResult = false;
    }
  }
  if (!sameCanonicalResult) return false;
  return isCompatibleNotificationReplay({ ...saved, link: notice.link }, notice, templateKind);
}

async function writeOrReplay(
  db: OrdinaryRtdbDatabase,
  recipientId: string,
  notice: CanonicalNotificationRecord,
  templateKind: NotificationTemplateKind,
  resultReplay?: { readonly canonicalResultId: string; readonly keyring: ResultHandleKeyring },
): Promise<'created' | 'replayed' | 'conflict' | 'unknown'> {
  const path = `notifications/${encodeURIComponent(recipientId)}/${encodeURIComponent(notice.id)}`;
  try {
    if (await db.create(path, notice)) return 'created';
    const saved = row(await db.read(path));
    if (!saved) return 'unknown';
    return (await isCompatibleResultDetailReplay(saved, notice, templateKind, resultReplay))
      ? 'replayed'
      : 'conflict';
  } catch {
    return 'unknown';
  }
}

function summarizeSingle(outcome: 'created' | 'replayed' | 'conflict' | 'unknown'): OrdinaryRtdbDeliveryResponse {
  if (outcome === 'created' || outcome === 'replayed') return { httpStatus: 200, status: outcome };
  if (outcome === 'conflict') return { httpStatus: 409, status: 'conflict' };
  return { httpStatus: 503, status: 'delivery_unknown' };
}

function summarizePaired(
  outcomes: Array<{ recipient: 'student' | 'teacher'; status: 'created' | 'replayed' | 'conflict' | 'unknown' }>,
): OrdinaryRtdbDeliveryResponse {
  if (outcomes.every(item => item.status === 'created')) {
    return { httpStatus: 200, status: 'created', outcomes };
  }
  if (outcomes.every(item => item.status === 'created' || item.status === 'replayed')) {
    return { httpStatus: 200, status: 'replayed', outcomes };
  }
  if (outcomes.some(item => item.status === 'unknown')) {
    return { httpStatus: 503, status: 'partial', outcomes };
  }
  if (outcomes.some(item => item.status === 'conflict')) {
    return { httpStatus: 409, status: 'conflict', outcomes };
  }
  return { httpStatus: 503, status: 'delivery_unknown', outcomes };
}

function summarizeAnnouncementBatch(
  outcomes: Array<{ enrollmentId: string; status: DeliveryItemStatus }>,
): OrdinaryRtdbDeliveryResponse {
  if (outcomes.some(item => item.status === 'unknown')) {
    return { httpStatus: 503, status: 'partial', outcomes };
  }
  if (outcomes.some(item => item.status === 'conflict')) {
    return { httpStatus: 409, status: 'conflict', outcomes };
  }
  const active = outcomes.filter(item => item.status !== 'ineligible');
  if (active.length === 0) {
    return { httpStatus: 200, status: 'ineligible', outcomes };
  }
  if (active.every(item => item.status === 'created')) {
    return { httpStatus: 200, status: 'created', outcomes };
  }
  return { httpStatus: 200, status: 'replayed', outcomes };
}

const denied = (status = 'ordinary_denied'): OrdinaryRtdbDeliveryResponse => ({ httpStatus: 403, status });

async function verifyTeacherResultAuthority(
  db: OrdinaryRtdbDatabase,
  resultId: string,
  actorUid: string,
  base: {
    studentId: string;
    testId: unknown;
    submittedAt: unknown;
    visibility: Record<string, unknown> | null;
    context: Record<string, unknown> | null;
  },
): Promise<boolean> {
  const { studentId, testId, submittedAt, visibility, context } = base;
  const encodedResultId = encodeURIComponent(resultId);
  const resultBase = `test_results/${encodedResultId}`;

  // Branch 1 & 2: resolved session or class ownership
  if (visibility?.ownershipResolved === true
    && visibility.visibilityOwnerTeacherId === actorUid
    && (visibility.sourceType === 'session' || visibility.sourceType === 'class')) {
    if (visibility.sourceType === 'session') {
      const sessionCode = await db.read(`${resultBase}/sessionCode`);
      if (typeof sessionCode !== 'string' || !ID.test(sessionCode)
        || typeof testId !== 'string' || !ID.test(testId)
        || visibility.contextType !== 'class_session'
        || visibility.sourceId !== sessionCode
        || visibility.sessionCode !== sessionCode) {
        return false;
      }
      const sessionBase = `game_sessions/${encodeURIComponent(sessionCode)}`;
      const [
        createdByUserId, createdBy, linkedClassId, sessionClassId,
        sessionCourseId, sessionTestId, lastTestId, playerRow, studentRow,
      ] = await Promise.all([
        db.read(`${sessionBase}/createdByUserId`),
        db.read(`${sessionBase}/createdBy`),
        db.read(`${sessionBase}/linkedClassId`),
        db.read(`${sessionBase}/classId`),
        db.read(`${sessionBase}/courseId`),
        db.read(`${sessionBase}/testId`),
        db.read(`${sessionBase}/lastTestId`),
        db.read(`${sessionBase}/players/${encodeURIComponent(studentId)}`, true),
        db.read(`${sessionBase}/students/${encodeURIComponent(studentId)}`, true),
      ]);
      const sourceOwner = typeof createdByUserId === 'string' ? createdByUserId : createdBy;
      const expectedClassId = linkedClassId ?? sessionClassId ?? null;
      return sourceOwner === actorUid
        && (sessionTestId === testId || lastTestId === testId)
        && (visibility.classId ?? null) === expectedClassId
        && (visibility.courseId ?? null) === (sessionCourseId ?? null)
        && Boolean(playerRow || studentRow);
    }

    // Branch 2: course_material or solo_practice via active class roster
    const classId = visibility.classId;
    if (typeof classId !== 'string' || !CLASS_ID.test(classId) || visibility.sourceId !== classId) {
      return false;
    }
    const isSharedSolo = visibility.contextType === 'solo_practice';
    if (visibility.contextType !== 'course_material'
      && !(isSharedSolo && context?.selectedTeacherId === actorUid && context?.classId === classId)) {
      return false;
    }
    const classBase = `classes/${encodeURIComponent(classId)}`;
    const [classOwner, classStatus, classCourseId, memberStatus] = await Promise.all([
      db.read(`${classBase}/createdBy`),
      db.read(`${classBase}/status`),
      db.read(`${classBase}/courseId`),
      db.read(`${classBase}/students/${encodeURIComponent(studentId)}/status`),
    ]);
    const hasTerm = classStatus === 'completed' && Boolean(await db.read(`${classBase}/term`));
    return classOwner === actorUid
      && (classStatus === 'active' || (classStatus === 'completed' && hasTerm))
      && memberStatus === 'active'
      && (visibility.courseId ?? null) === (classCourseId ?? null);
  }

  // Branch 3: schema-v2 Writing homework authority receipt
  const [
    authorityRaw, createdAt, testType, testSkill, isGuest,
    writingSubId, sessionCode, topClassId, topCourseId, topModuleId, topTeacherId,
  ] = await Promise.all([
    db.read(`result_notification_authority/${encodedResultId}`),
    db.read(`${resultBase}/createdAt`),
    db.read(`${resultBase}/testType`),
    db.read(`${resultBase}/testSkill`),
    db.read(`${resultBase}/isGuest`),
    db.read(`${resultBase}/writingData/submissionId`),
    db.read(`${resultBase}/sessionCode`),
    db.read(`${resultBase}/classId`),
    db.read(`${resultBase}/courseId`),
    db.read(`${resultBase}/moduleId`),
    db.read(`${resultBase}/teacherId`),
  ]);
  const authority = row(authorityRaw);
  const source = row(context?.source);
  const assignment = row(context?.assignment);
  if (!authority
    || authority.schemaVersion !== 2
    || authority.contextType !== 'homework'
    || authority.resultId !== resultId
    || authority.studentId !== studentId
    || authority.ownerTeacherId !== actorUid
    || authority.testId !== testId
    || authority.submittedAt !== submittedAt
    || authority.writingSubmittedAt !== createdAt
    || submittedAt !== createdAt
    || typeof authority.homeworkId !== 'string' || !ID.test(authority.homeworkId)
    || typeof authority.homeworkSubmissionId !== 'string' || !ID.test(authority.homeworkSubmissionId)
    || testType !== 'homework'
    || testSkill !== 'writing'
    || isGuest !== false
    || writingSubId !== resultId
    || context?.type !== 'homework'
    || source?.type !== 'homework'
    || source.id !== authority.homeworkId
    || source.submissionId !== resultId
    || assignment?.homeworkId !== authority.homeworkId
    || [
      sessionCode, topClassId, topCourseId, topModuleId,
      context?.sessionCode, context?.classId, context?.courseId,
      source.classId, source.courseId,
    ].some(Boolean)) {
    return false;
  }
  if (topTeacherId !== null && topTeacherId !== undefined && topTeacherId !== actorUid) {
    return false;
  }
  if (visibility?.ownershipResolved === true) {
    return visibility.visibilityOwnerTeacherId === actorUid
      && visibility.contextType === 'homework'
      && visibility.sourceType === 'homework'
      && visibility.sourceId === authority.homeworkId
      && visibility.homeworkId === authority.homeworkId;
  }
  return true;
}

export async function deliverOrdinaryRtdbNotice(input: {
  payload: Record<string, unknown> & { kind: OrdinaryRtdbKind };
  actorUid: string;
  database(): Promise<OrdinaryRtdbDatabase>;
  resultHandleKeyring?: string | ResultHandleKeyring;
}): Promise<OrdinaryRtdbDeliveryResponse> {
  const { payload, actorUid } = input;
  if (!ID.test(actorUid)) return denied('actor_denied');
  const db = await input.database();
  const [restoring, actorRole] = await Promise.all([
    db.read('system_flags/restore_in_progress'),
    db.read(`users/${encodeURIComponent(actorUid)}/role`),
  ]);
  if (restoring === true) return denied('restore_in_progress');

  if (payload.kind === 'class-membership') {
    const action = payload.action as 'join-pending' | 'direct-add' | 'approve' | 'reject';
    const classId = payload.classId as string;
    const studentId = payload.studentId as string;
    const occurredAt = payload.occurredAt as number;
    if (occurredAt > Date.now() + 60_000) return denied();

    const classBase = `classes/${encodeURIComponent(classId)}`;
    const [owner, classStatus, className, classCode] = await Promise.all([
      db.read(`${classBase}/createdBy`),
      db.read(`${classBase}/status`),
      db.read(`${classBase}/name`),
      db.read(`${classBase}/classCode`),
    ]);
    if (typeof owner !== 'string' || !ID.test(owner)) return denied();

    const noticeId = `ordinary_class_${action}_${classId}_${studentId}_${occurredAt}`;

    if (action === 'join-pending') {
      if (actorUid !== studentId || actorRole !== 'student' || classStatus !== 'active') return denied();
      const [ownerRole, displayName, profileName, studentRowRaw] = await Promise.all([
        db.read(`users/${encodeURIComponent(owner)}/role`),
        db.read(`users/${encodeURIComponent(studentId)}/displayName`),
        db.read(`users/${encodeURIComponent(studentId)}/name`),
        db.read(`${classBase}/students/${encodeURIComponent(studentId)}`),
      ]);
      const studentRow = row(studentRowRaw);
      if (ownerRole !== 'teacher'
        || studentRow?.uid !== studentId
        || studentRow?.status !== 'pending_approval'
        || studentRow?.joinedAt !== occurredAt) {
        return denied();
      }
      const studentNotice = buildCanonicalNotification({
        id: noticeId,
        link: buildRoute('STUDENT_DASHBOARD'),
        createdAt: occurredAt,
        template: { kind: 'class-join-pending-student', className, classCode },
      });
      const teacherNotice = buildCanonicalNotification({
        id: noticeId,
        link: buildRoute('TEACHER_CLASS_DETAIL', { classId }),
        createdAt: occurredAt,
        template: {
          kind: 'class-join-pending-teacher',
          studentName: firstPersonName([displayName, profileName]),
          fallbackStudentName: studentRow.name,
          className,
          classCode,
        },
      });
      if (!studentNotice || !teacherNotice) return denied('notice_too_large');
      const studentOutcome = await writeOrReplay(db, studentId, studentNotice, 'class-join-pending-student');
      const teacherOutcome = await writeOrReplay(db, owner, teacherNotice, 'class-join-pending-teacher');
      return summarizePaired([
        { recipient: 'student', status: studentOutcome },
        { recipient: 'teacher', status: teacherOutcome },
      ]);
    }

    const authorizedManager = (actorRole === 'teacher' && actorUid === owner) || actorRole === 'super_admin';
    if (!authorizedManager) return denied();

    if (action === 'direct-add' || action === 'approve') {
      if (classStatus !== 'active') return denied();
      const [studentRole, studentRowRaw] = await Promise.all([
        db.read(`users/${encodeURIComponent(studentId)}/role`),
        db.read(`${classBase}/students/${encodeURIComponent(studentId)}`),
      ]);
      const studentRow = row(studentRowRaw);
      if (studentRole !== 'student' || studentRow?.uid !== studentId || studentRow?.status !== 'active') {
        return denied();
      }
      if (action === 'direct-add') {
        if (studentRow.joinedAt !== occurredAt || (studentRow.approvedAt !== undefined && studentRow.approvedAt !== null)) {
          return denied();
        }
      } else {
        if (studentRow.approvedAt !== occurredAt || studentRow.approvedBy !== actorUid) {
          return denied();
        }
      }
      const templateKind = action === 'direct-add' ? 'class-direct-add' : 'class-approved';
      const notice = buildCanonicalNotification({
        id: noticeId,
        link: buildRoute('STUDENT_DASHBOARD'),
        createdAt: occurredAt,
        template: { kind: templateKind, className, classCode },
      });
      if (!notice) return denied('notice_too_large');
      return summarizeSingle(await writeOrReplay(db, studentId, notice, templateKind));
    }

    const [studentRole, studentRowRaw, decisionRowRaw] = await Promise.all([
      db.read(`users/${encodeURIComponent(studentId)}/role`),
      db.read(`${classBase}/students/${encodeURIComponent(studentId)}`),
      db.read(`${classBase}/membershipDecisions/${encodeURIComponent(studentId)}`),
    ]);
    const decisionRow = row(decisionRowRaw);
    if (studentRole !== 'student'
      || studentRowRaw !== null
      || decisionRow?.status !== 'rejected'
      || decisionRow?.studentId !== studentId
      || decisionRow?.decidedBy !== actorUid
      || decisionRow?.decidedAt !== occurredAt) {
      return denied();
    }
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('STUDENT_DASHBOARD'),
      createdAt: occurredAt,
      template: { kind: 'class-rejected', className, classCode },
    });
    if (!notice) return denied('notice_too_large');
    return summarizeSingle(await writeOrReplay(db, studentId, notice, 'class-rejected'));
  }

  if (payload.kind === 'assignment-approved') {
    const requestId = payload.requestId as string;
    const occurredAt = payload.occurredAt as number;
    if (actorRole !== 'super_admin') return denied();
    const requestRow = row(await db.read(`student_requests/${encodeURIComponent(requestId)}`));
    if (!requestRow
      || requestRow.id !== requestId
      || requestRow.status !== 'approved'
      || requestRow.reviewedBy !== actorUid
      || requestRow.reviewedAt !== occurredAt
      || typeof requestRow.studentId !== 'string' || !ID.test(requestRow.studentId)
      || typeof requestRow.teacherId !== 'string' || !ID.test(requestRow.teacherId)
      || typeof requestRow.assignmentId !== 'string' || !ID.test(requestRow.assignmentId)) {
      return denied();
    }
    const { studentId, teacherId, assignmentId } = requestRow;
    const [assignmentRaw, teacherRole, studentRole, teacherDisplayName, teacherName, studentDisplayName, studentName] = await Promise.all([
      db.read(`student_teacher_assignments/${encodeURIComponent(assignmentId)}`),
      db.read(`users/${encodeURIComponent(teacherId)}/role`),
      db.read(`users/${encodeURIComponent(studentId)}/role`),
      db.read(`users/${encodeURIComponent(teacherId)}/displayName`),
      db.read(`users/${encodeURIComponent(teacherId)}/name`),
      db.read(`users/${encodeURIComponent(studentId)}/displayName`),
      db.read(`users/${encodeURIComponent(studentId)}/name`),
    ]);
    const assignment = row(assignmentRaw);
    if (!assignment
      || assignment.id !== assignmentId
      || assignment.status !== 'active'
      || assignment.studentId !== studentId
      || assignment.teacherId !== teacherId
      || teacherRole !== 'teacher'
      || studentRole !== 'student') {
      return denied();
    }
    const noticeId = `ordinary_assignment_approved_${requestId}_${occurredAt}`;
    const teacherNotice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('TEACHER_STUDENTS'),
      createdAt: occurredAt,
      template: {
        kind: 'assignment-approved-teacher',
        studentName: studentDisplayName,
        fallbackStudentName: studentName,
      },
    });
    const studentNotice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('STUDENT_DASHBOARD'),
      createdAt: occurredAt,
      template: {
        kind: 'assignment-approved-student',
        teacherName: teacherDisplayName,
        fallbackTeacherName: teacherName,
      },
    });
    if (!teacherNotice || !studentNotice) return denied('notice_too_large');
    const teacherOutcome = await writeOrReplay(db, teacherId, teacherNotice, 'assignment-approved-teacher');
    const studentOutcome = await writeOrReplay(db, studentId, studentNotice, 'assignment-approved-student');
    return summarizePaired([
      { recipient: 'teacher', status: teacherOutcome },
      { recipient: 'student', status: studentOutcome },
    ]);
  }

  if (payload.kind === 'course-type-decided') {
    const requestId = payload.requestId as string;
    const decision = payload.decision as 'approved' | 'rejected';
    const occurredAt = payload.occurredAt as number;
    if (actorRole !== 'super_admin') return denied();
    const requestRow = row(await db.read(`course_type_requests/${encodeURIComponent(requestId)}`));
    const approved = decision === 'approved';
    if (!requestRow
      || requestRow.id !== requestId
      || requestRow.status !== decision
      || requestRow[approved ? 'approvedBy' : 'handledBy'] !== actorUid
      || requestRow[approved ? 'approvedAt' : 'handledAt'] !== occurredAt
      || typeof requestRow.teacherId !== 'string' || !ID.test(requestRow.teacherId)) {
      return denied();
    }
    const teacherRole = await db.read(`users/${encodeURIComponent(requestRow.teacherId)}/role`);
    if (teacherRole !== 'teacher') return denied();
    const noticeId = `ordinary_course_type_${decision}_${requestId}_${occurredAt}`;
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('TEACHER_COURSES'),
      createdAt: occurredAt,
      template: {
        kind: 'course-type-decided',
        decision,
        typeName: requestRow.typeName,
      },
    });
    if (!notice) return denied('notice_too_large');
    return summarizeSingle(await writeOrReplay(db, requestRow.teacherId, notice, 'course-type-decided'));
  }

  if (payload.kind === 'course-request-decided') {
    const requestId = payload.requestId as string;
    const decision = payload.decision as 'approved' | 'denied';
    const occurredAt = payload.occurredAt as number;
    if (actorRole !== 'teacher' && actorRole !== 'super_admin') return denied();
    const requestRow = row(await db.read(`course_requests/${encodeURIComponent(requestId)}`));
    if (!requestRow
      || requestRow.id !== requestId
      || (requestRow.type !== 'join' && requestRow.type !== 'unenroll')
      || requestRow.status !== decision
      || requestRow.processedBy !== actorUid
      || requestRow.processedAt !== occurredAt
      || !positiveInt(requestRow.requestedAt)
      || occurredAt <= requestRow.requestedAt
      || (positiveInt(requestRow.expiresAt) && occurredAt > requestRow.expiresAt + 5_000)
      || typeof requestRow.studentId !== 'string' || !ID.test(requestRow.studentId)
      || typeof requestRow.courseId !== 'string' || !ID.test(requestRow.courseId)
      || typeof requestRow.teacherId !== 'string' || !ID.test(requestRow.teacherId)) {
      return denied();
    }
    const [courseOwner, liveCourseName, studentRole] = await Promise.all([
      db.read(`courses/${encodeURIComponent(requestRow.courseId)}/ownerId`),
      db.read(`courses/${encodeURIComponent(requestRow.courseId)}/name`),
      db.read(`users/${encodeURIComponent(requestRow.studentId)}/role`),
    ]);
    if (courseOwner !== requestRow.teacherId
      || (actorRole === 'teacher' && courseOwner !== actorUid)
      || studentRole !== 'student') {
      return denied();
    }
    const noticeId = `ordinary_course_request_${decision}_${requestId}_${occurredAt}`;
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('STUDENT_COURSES'),
      createdAt: occurredAt,
      template: {
        kind: 'course-request-decided',
        decision,
        requestType: requestRow.type,
        courseName: requestRow.courseName,
        fallbackCourseName: liveCourseName,
      },
    });
    if (!notice) return denied('notice_too_large');
    return summarizeSingle(await writeOrReplay(db, requestRow.studentId, notice, 'course-request-decided'));
  }

  if (payload.kind === 'course-announcement-posted') {
    const eventId = payload.eventId as string;
    const enrollmentIds = payload.enrollmentIds as string[];
    if (actorRole !== 'teacher') return denied();
    const announcement = row(await db.read(`course_announcements/${encodeURIComponent(eventId)}`));
    if (!announcement
      || announcement.id !== eventId
      || announcement.teacherId !== actorUid
      || !positiveInt(announcement.createdAt)
      || typeof announcement.courseId !== 'string' || !ID.test(announcement.courseId)) {
      return denied();
    }
    const courseId = announcement.courseId;
    const [courseOwner, liveCourseName, teacherDisplayName, teacherName] = await Promise.all([
      db.read(`courses/${encodeURIComponent(courseId)}/ownerId`),
      db.read(`courses/${encodeURIComponent(courseId)}/name`),
      db.read(`users/${encodeURIComponent(actorUid)}/displayName`),
      db.read(`users/${encodeURIComponent(actorUid)}/name`),
    ]);
    if (courseOwner !== actorUid) return denied();

    const noticeId = `ordinary_course_announcement_${eventId}`;
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('STUDENT_COURSE_DETAIL', { courseId }),
      createdAt: announcement.createdAt,
      template: {
        kind: 'course-announcement-posted',
        teacherName: teacherDisplayName,
        fallbackTeacherName: teacherName,
        announcementTitle: announcement.title,
        courseName: liveCourseName,
      },
    });
    if (!notice) return denied('notice_too_large');

    const targetClassIds = row(announcement.targetClassIds);
    const now = Date.now();
    const seenStudents = new Set<string>();
    const outcomes: Array<{ enrollmentId: string; status: DeliveryItemStatus }> = [];

    for (const enrollmentId of enrollmentIds) {
      const enrollment = row(await db.read(`course_enrollments/${encodeURIComponent(enrollmentId)}`));
      const studentId = enrollment?.studentId;
      const validExpiry = enrollment?.expiresAt === 0 || (positiveInt(enrollment?.expiresAt) && enrollment.expiresAt > now);
      const validEnrolledAt = positiveInt(enrollment?.enrolledAt) && enrollment.enrolledAt <= announcement.createdAt + 60_000;
      const validTargetClass = !targetClassIds
        || (typeof enrollment?.sourceClassId === 'string' && targetClassIds[enrollment.sourceClassId] === true);
      if (!enrollment
        || enrollment.id !== enrollmentId
        || enrollment.courseId !== courseId
        || enrollment.status !== 'active'
        || !validExpiry
        || !validEnrolledAt
        || !validTargetClass
        || typeof studentId !== 'string' || !ID.test(studentId)
        || seenStudents.has(studentId)) {
        outcomes.push({ enrollmentId, status: 'ineligible' });
        continue;
      }
      const studentRole = await db.read(`users/${encodeURIComponent(studentId)}/role`);
      if (studentRole !== 'student') {
        outcomes.push({ enrollmentId, status: 'ineligible' });
        continue;
      }
      seenStudents.add(studentId);
      const outcome = await writeOrReplay(db, studentId, notice, 'course-announcement-posted');
      outcomes.push({ enrollmentId, status: outcome });
    }
    return summarizeAnnouncementBatch(outcomes);
  }

  if (payload.kind === 'result-completed') {
    const resultId = payload.resultId as string;
    if (actorRole !== 'student') return denied();
    const resultBase = `test_results/${encodeURIComponent(resultId)}`;
    const [savedResultId, studentId, isGuest, submittedAt, testTitle, sourceNameSnapshot] = await Promise.all([
      db.read(`${resultBase}/resultId`),
      db.read(`${resultBase}/studentId`),
      db.read(`${resultBase}/isGuest`),
      db.read(`${resultBase}/submittedAt`),
      db.read(`${resultBase}/testTitle`),
      db.read(`${resultBase}/visibility/sourceNameSnapshot`),
    ]);
    if (savedResultId !== resultId
      || studentId !== actorUid
      || isGuest === true
      || !positiveInt(submittedAt)) {
      return denied();
    }
    const keyring = resolveResultHandleKeyring(input.resultHandleKeyring);
    if (!keyring) return { httpStatus: 503, status: 'result_handle_unconfigured' };
    let opaqueHandle: string;
    try {
      opaqueHandle = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId }, keyring);
    } catch {
      return { httpStatus: 503, status: 'result_handle_unconfigured' };
    }
    const noticeId = `ordinary_complete_${resultId}`;
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('RESULT_DETAIL', { resultId: opaqueHandle }),
      createdAt: submittedAt,
      template: { kind: 'result-completed', testTitle, sourceNameSnapshot },
    });
    if (!notice) return denied('notice_too_large');
    return summarizeSingle(await writeOrReplay(db, actorUid, notice, 'result-completed', {
      canonicalResultId: resultId,
      keyring,
    }));
  }

  if (payload.kind === 'result-reviewed') {
    const resultId = payload.resultId as string;
    const eventId = payload.eventId as string;
    if (actorRole !== 'teacher') return denied();
    const resultBase = `test_results/${encodeURIComponent(resultId)}`;
    const [
      savedResultId, studentId, testId, testTitle, submittedAt,
      markingStatus, reviewNotificationEventId, reviewedBy, reviewedAt,
      visibilityRaw, contextRaw,
    ] = await Promise.all([
      db.read(`${resultBase}/resultId`),
      db.read(`${resultBase}/studentId`),
      db.read(`${resultBase}/testId`),
      db.read(`${resultBase}/testTitle`),
      db.read(`${resultBase}/submittedAt`),
      db.read(`${resultBase}/markingStatus`),
      db.read(`${resultBase}/reviewNotificationEventId`),
      db.read(`${resultBase}/reviewedBy`),
      db.read(`${resultBase}/reviewedAt`),
      db.read(`${resultBase}/visibility`),
      db.read(`${resultBase}/context`),
    ]);
    if (savedResultId !== resultId
      || typeof studentId !== 'string' || !ID.test(studentId)
      || markingStatus !== 'reviewed'
      || reviewNotificationEventId !== eventId
      || reviewedBy !== actorUid
      || !positiveInt(reviewedAt)) {
      return denied();
    }
    const visibility = row(visibilityRaw);
    const context = row(contextRaw);
    const studentRole = await db.read(`users/${encodeURIComponent(studentId)}/role`);
    if (studentRole !== 'student') return denied();
    const authorized = await verifyTeacherResultAuthority(db, resultId, actorUid, {
      studentId, testId, submittedAt, visibility, context,
    });
    if (!authorized) return denied();

    const keyring = resolveResultHandleKeyring(input.resultHandleKeyring);
    if (!keyring) return { httpStatus: 503, status: 'result_handle_unconfigured' };
    let opaqueHandle: string;
    try {
      opaqueHandle = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId }, keyring);
    } catch {
      return { httpStatus: 503, status: 'result_handle_unconfigured' };
    }
    const noticeId = `ordinary_review_${resultId}_${eventId}`;
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('RESULT_DETAIL', { resultId: opaqueHandle }),
      createdAt: reviewedAt,
      template: {
        kind: 'result-reviewed',
        testTitle,
        sourceNameSnapshot: visibility?.sourceNameSnapshot,
      },
    });
    if (!notice) return denied('notice_too_large');
    return summarizeSingle(await writeOrReplay(db, studentId, notice, 'result-reviewed', {
      canonicalResultId: resultId,
      keyring,
    }));
  }

  if (payload.kind === 'feedback-saved') {
    const resultId = payload.resultId as string;
    const eventId = payload.eventId as string;
    if (actorRole !== 'teacher') return denied();
    const resultBase = `test_results/${encodeURIComponent(resultId)}`;
    const histBase = `${resultBase}/feedbackHistory/${encodeURIComponent(eventId)}`;
    const [
      savedResultId, studentId, testId, testTitle, submittedAt, feedbackRevision,
      visibilityRaw, contextRaw,
      histEventId, histResultId, histStudentId, histTeacherId, histType,
      histTimestamp, histExpectedRevision, histRevision, histTeacherName,
    ] = await Promise.all([
      db.read(`${resultBase}/resultId`),
      db.read(`${resultBase}/studentId`),
      db.read(`${resultBase}/testId`),
      db.read(`${resultBase}/testTitle`),
      db.read(`${resultBase}/submittedAt`),
      db.read(`${resultBase}/feedbackRevision`),
      db.read(`${resultBase}/visibility`),
      db.read(`${resultBase}/context`),
      db.read(`${histBase}/eventId`),
      db.read(`${histBase}/resultId`),
      db.read(`${histBase}/studentId`),
      db.read(`${histBase}/teacherId`),
      db.read(`${histBase}/type`),
      db.read(`${histBase}/timestamp`),
      db.read(`${histBase}/expectedRevision`),
      db.read(`${histBase}/revision`),
      db.read(`${histBase}/teacherName`),
    ]);
    if (savedResultId !== resultId
      || typeof studentId !== 'string' || !ID.test(studentId)
      || histEventId !== eventId
      || histResultId !== resultId
      || histStudentId !== studentId
      || histTeacherId !== actorUid
      || (histType !== 'question' && histType !== 'overall')
      || !positiveInt(histTimestamp)
      || !nonNegativeInt(histExpectedRevision)
      || histRevision !== histExpectedRevision + 1
      || typeof feedbackRevision !== 'number' || !Number.isSafeInteger(feedbackRevision) || feedbackRevision < histRevision) {
      return denied();
    }
    const visibility = row(visibilityRaw);
    const context = row(contextRaw);
    const studentRole = await db.read(`users/${encodeURIComponent(studentId)}/role`);
    if (studentRole !== 'student') return denied();
    const authorized = await verifyTeacherResultAuthority(db, resultId, actorUid, {
      studentId, testId, submittedAt, visibility, context,
    });
    if (!authorized) return denied();

    const keyring = resolveResultHandleKeyring(input.resultHandleKeyring);
    if (!keyring) return { httpStatus: 503, status: 'result_handle_unconfigured' };
    let opaqueHandle: string;
    try {
      opaqueHandle = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId }, keyring);
    } catch {
      return { httpStatus: 503, status: 'result_handle_unconfigured' };
    }
    const noticeId = `ordinary_feedback_${resultId}_${eventId}`;
    const notice = buildCanonicalNotification({
      id: noticeId,
      link: buildRoute('RESULT_DETAIL', { resultId: opaqueHandle }),
      createdAt: histTimestamp,
      template: {
        kind: 'feedback-saved',
        teacherName: histTeacherName,
        testTitle,
        sourceNameSnapshot: visibility?.sourceNameSnapshot,
      },
    });
    if (!notice) return denied('notice_too_large');
    return summarizeSingle(await writeOrReplay(db, studentId, notice, 'feedback-saved', {
      canonicalResultId: resultId,
      keyring,
    }));
  }

  return denied();
}

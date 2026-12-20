import { markTest, type StudentAnswer } from '../../../src/services/autoMarking.service.ts';
import { evaluateEffectiveDeadline } from '../../../shared/integrity/effectiveDeadlineCore.ts';
import { buildHomeworkSealWrites } from './homework-integrity/sealHelper.ts';
import { safeDocSegment } from './homework-integrity/firestoreRest.ts';
import { calculateIELTSListeningBandScore } from '../../../src/config/scoring.config.ts';
import { deriveIeltsPassageResults } from '../../../src/services/ieltsPassageResults.service.ts';
import type { ListeningPublishedVersionRecord } from '../../../functions/src/listening-authoring/repository.shared.ts';
import {
  authorizeListeningHomework,
  readListeningDatabaseValue,
  readListeningAuthoritativeVersionId,
  verifyListeningCourseAttempt,
  ListeningDeliveryWorkerError,
  type ListeningDeliveryWorkerEnv,
} from './listening-delivery.ts';
import {
  FirebaseRtdbRestClient,
  getFirebaseServiceAccountAccessToken,
  type FirebaseRtdbQuery,
} from './listening-authoring/rtdb.ts';
import { readListeningCourseAccess } from './listening-course-access.ts';
import { externalAudioDraftsEnabled } from './external-audio/draft-assets.ts';

type Data = Record<string, any>;
type Mode = 'homework' | 'self_study' | 'course_material';
type Answer = StudentAnswer['answer'];

export interface ListeningSubmitRequest {
  mode: Mode;
  testId: string;
  versionId: string;
  operationId: string;
  answers?: Record<string, Answer>;
  homeworkId?: string;
  submissionId?: string;
  courseId?: string;
  courseAttemptHandle?: string;
  moduleId?: string;
  timeElapsed?: number;
  integrity?: Data;
  attemptsNullified?: boolean;
}

export interface ListeningSubmitRepository {
  read(path: string, query?: FirebaseRtdbQuery): Promise<any>;
  readWithEtag(path: string): Promise<{ data: any; etag: string }>;
  createIfUnchanged(path: string, value: unknown, etag: string): Promise<boolean>;
  update(updates: Record<string, unknown>): Promise<void>;
  readHomework(path: string): Promise<FirestoreDocument>;
  readHomeworkAttempts(homeworkId: string, studentId: string): Promise<Data[]>;
  createHomeworkAttempt(submission: Data, homework: FirestoreDocument): Promise<boolean>;
  completeHomework(input: { request: ListeningSubmitRequest; result: Data; homework: Data }): Promise<void>;
  markHomeworkProjectionComplete?(submissionId: string): Promise<void>;
}

type Input = { request: Request; env: ListeningDeliveryWorkerEnv; uid: string; now: () => number };
const record = (value: unknown): value is Data => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code: string, status = 403): never => { throw new ListeningDeliveryWorkerError(code, status); };
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const key = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value || value.length > 256 || /[.#$\[\]\/\u0000-\u001f\u007f]/u.test(value)) {
    fail(`listening_${field}_invalid`, 400);
  }
  return value as string;
};
const profileAllowed = (profile: unknown): profile is Data => record(profile)
  && ['student', 'teacher', 'super_admin'].includes(profile.role)
  && profile.disabled !== true && profile.forceReauth !== true
  && !['blocked', 'inactive', 'suspended'].includes(profile.status);
const hash = async (value: string): Promise<string> => Array.from(new Uint8Array(
  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
), byte => byte.toString(16).padStart(2, '0')).join('');

async function body(request: Request): Promise<Data> {
  if (!request.headers.get('Content-Type')?.toLowerCase().includes('application/json')) fail('listening_json_required', 400);
  if (Number(request.headers.get('Content-Length')) > 512 * 1024) fail('listening_payload_too_large', 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 512 * 1024) fail('listening_payload_too_large', 413);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { fail('listening_invalid_json', 400); }
  if (!record(parsed)) fail('listening_request_invalid', 400);
  return parsed as Data;
}

function parseRequest(value: Data): ListeningSubmitRequest {
  const allowed = ['mode', 'testId', 'versionId', 'operationId', 'answers', 'homeworkId', 'submissionId', 'courseId',
    'moduleId', 'timeElapsed', 'integrity', 'attemptsNullified', 'courseAttemptHandle'];
  if (Object.keys(value).some(field => !allowed.includes(field))) fail('listening_browser_authority', 400);
  if (!['homework', 'self_study', 'course_material'].includes(value.mode)) fail('listening_mode_invalid', 400);
  for (const field of ['testId', 'versionId', 'operationId']) key(value[field], field);
  for (const field of ['homeworkId', 'submissionId', 'courseId', 'moduleId']) {
    if (value[field] !== undefined) key(value[field], field);
  }
  if (value.courseAttemptHandle !== undefined && (value.mode !== 'course_material' || typeof value.courseAttemptHandle !== 'string')) {
    fail('listening_scope_invalid', 400);
  }
  if (value.mode === 'homework') {
    key(value.homeworkId, 'homeworkId'); key(value.submissionId, 'submissionId');
    if (value.courseId || value.moduleId) fail('listening_scope_invalid', 400);
  } else if (value.mode === 'course_material') {
    key(value.courseId, 'courseId'); key(value.moduleId, 'moduleId');
    if (value.homeworkId || value.submissionId) fail('listening_scope_invalid', 400);
  } else if (value.homeworkId || value.submissionId || value.courseId || value.moduleId) {
    fail('listening_scope_invalid', 400);
  }
  if (value.timeElapsed !== undefined && (typeof value.timeElapsed !== 'number' || !Number.isFinite(value.timeElapsed)
    || value.timeElapsed < 0 || value.timeElapsed > 7 * 86400)) fail('listening_time_invalid', 400);
  if (value.integrity !== undefined && !record(value.integrity)) fail('listening_integrity_invalid', 400);
  if (value.attemptsNullified !== undefined && typeof value.attemptsNullified !== 'boolean') fail('listening_integrity_invalid', 400);
  return value as ListeningSubmitRequest;
}

function answersFor(answers: unknown, questions: readonly Data[], stored = false): Record<number, StudentAnswer> {
  if (!record(answers) || Object.keys(answers).length > questions.length) fail('listening_answers_invalid', 400);
  const numbers = new Set(questions.map(question => String(question.number)));
  return Object.fromEntries(Object.entries(answers).map(([number, raw]) => {
    if (!numbers.has(number)) fail('listening_question_invalid', 400);
    const answer = stored && record(raw) && 'answer' in raw ? raw.answer : raw;
    const text = (entry: unknown) => typeof entry === 'string' && entry.length <= 4096;
    if (!(text(answer) || (Array.isArray(answer) && answer.length <= 100 && answer.every(text))
      || (record(answer) && Object.keys(answer).length <= 100
        && Object.entries(answer).every(([field, entry]) => field.length <= 100 && text(entry))))) {
      fail('listening_answer_invalid', 400);
    }
    return [number, { questionId: number, questionNumber: Number(number), answer }];
  }));
}

async function versionFor(repository: ListeningSubmitRepository, testId: string, versionId: string): Promise<ListeningPublishedVersionRecord> {
  const version = await repository.read(`listening_authoring/versions/${versionId}`);
  if (!record(version) || version.recordType !== 'published-version' || version.testId !== testId || version.versionId !== versionId
    || typeof version.ownerId !== 'string' || !record(version.document) || version.document.skill !== 'Listening'
    || !Array.isArray(version.document.questions) || !version.document.questions.length
    || !record(version.archive) || !['active', 'archived'].includes(version.archive.state)) fail('listening_version_unavailable', 404);
  const numbers = version.document.questions.map((question: Data) => question.number);
  if (numbers.some((number: unknown) => !Number.isSafeInteger(number) || Number(number) < 1)
    || new Set(numbers).size !== numbers.length) fail('listening_version_invalid', 500);
  return version as unknown as ListeningPublishedVersionRecord;
}

async function assertWritable(repository: ListeningSubmitRepository, uid: string): Promise<Data> {
  const [profile, restoring] = await Promise.all([repository.read(`users/${uid}`), repository.read('system_flags/restore_in_progress')]);
  if (!profileAllowed(profile)) fail('listening_profile_required');
  if (restoring === true || (record(restoring) && restoring.active === true)) fail('restore_in_progress', 503);
  return profile;
}

async function courseContext(repository: ListeningSubmitRepository, request: ListeningSubmitRequest, studentId: string, now: number, versionOwnerId: string) {
  const access = await readListeningCourseAccess(repository.read, request, studentId, versionOwnerId, now);
  if (!access) fail('listening_course_not_authorized');
  const { course } = access;
  const resolve = (field: string) => access.settings.find((settings): settings is Data =>
    record(settings) && settings[field] !== undefined && settings[field] !== 'default')?.[field] ?? null;
  const maxAttempts = resolve('maxAttempts');
  const minPassingScore = resolve('minPassingScore');
  if ((maxAttempts !== null && (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1))
    || (minPassingScore !== null && (typeof minPassingScore !== 'number' || !Number.isFinite(minPassingScore)
      || minPassingScore < 0 || minPassingScore > 100))) fail('listening_course_settings_invalid', 500);
  return { course, current: access.current, maxAttempts, minPassingScore };
}

function buildResult(input: {
  request: ListeningSubmitRequest; resultId: string; studentId: string; studentName: string;
  version: ListeningPublishedVersionRecord; answers: Record<number, StudentAnswer>; now: number;
  homework?: Data; course?: Data;
}): Data {
  const { request, version, now, studentId, resultId } = input;
  const document = version.document;
  const marked = markTest([...document.questions] as any, input.answers);
  const elapsed = request.timeElapsed ?? 0;
  const sessionCode = request.mode === 'homework'
    ? `homework_practice_${request.submissionId}` : request.operationId;
  const classId = null;
  const courseId = request.courseId ?? null;
  const moduleId = request.moduleId ?? null;
  const teacherId = input.homework?.createdBy ?? input.course?.ownerId ?? null;
  const contextType = request.mode;
  const sourceType = request.mode === 'homework' ? 'homework' : request.mode === 'course_material' ? 'course' : 'library';
  const sourceId = request.homeworkId ?? request.courseId ?? request.testId;
  const sourceName = input.homework?.title ?? input.course?.name ?? document.title;
  const hasExternalAudio = document.audioSections.some(section => section.externalAudio);
  const passageResults = deriveIeltsPassageResults(document.questions.map(question => ({
    questionNumber: question.number, sectionId: String(question.sectionNumber), sectionName: `Part ${question.sectionNumber}`,
  })), marked.questionResults);
  return clean({
    resultId, sessionCode, testId: request.testId, studentId, studentName: input.studentName,
    deliveryEngine: 'listening', materialVersionId: request.versionId,
    listeningContext: { mode: request.mode, versionId: request.versionId, homeworkId: request.homeworkId,
      submissionId: request.submissionId, courseId: request.courseId, moduleId: request.moduleId },
    submissionOperationId: resultId,
    totalScore: marked.totalScore, maxScore: marked.maxScore, percentage: marked.percentage,
    bandScore: calculateIELTSListeningBandScore(marked.summary.correct, document.questions.length),
    questionResults: marked.questionResults,
    correct: marked.summary.correct, incorrect: marked.summary.incorrect, partialCredit: marked.summary.partialCredit,
    totalQuestions: document.questions.length, submittedAt: now, createdAt: now,
    timeElapsed: elapsed, testDuration: document.duration, testTitle: document.title, testType: document.type, testSkill: 'Listening',
    markingStatus: 'auto-marked', isGuest: false, teacherId: teacherId ?? undefined, courseId, classId, moduleId,
    listeningReviewSections: hasExternalAudio ? document.audioSections.flatMap(section => {
      const assetId = section.externalAudio?.assetId ?? section.assetId;
      return assetId ? [{ sectionNumber: section.number, assetId }] : [];
    }) : undefined,
    listeningResultReviewAudio: !hasExternalAudio && document.audioSections[0] ? { audioUrl: document.audioSections[0].audioUrl,
      assetId: document.audioSections[0].assetId, versionId: version.versionId } : undefined,
    context: { type: contextType, source: { type: sourceType, id: sourceId, name: sourceName,
      submissionId: request.submissionId, courseId: courseId ?? undefined },
      courseId: courseId ?? undefined,
      assignment: request.homeworkId ? { homeworkId: request.homeworkId, attemptNumber: 1 } : undefined,
      configApplied: { timerMinutes: document.duration, feedbackTiming: 'after_completion', source: input.homework ? 'teacher_override' : 'material_default' } },
    visibility: { contextType: request.mode === 'self_study' ? 'solo_practice' : contextType,
      sourceType: request.mode === 'self_study' ? 'solo_practice' : sourceType,
      sourceId, sourceNameSnapshot: sourceName, visibilityOwnerTeacherId: teacherId, ownershipResolved: true, unresolvedReason: null,
      ownerResolutionSource: input.homework ? 'homework.createdBy' : input.course ? 'course.ownerId' : 'solo_practice',
      homeworkId: request.homeworkId ?? null, sessionCode: null, courseId, classId, assignmentId: null },
    ieltsData: passageResults.length ? { passageResults } : undefined,
    feedbackGenerationMeta: { kind: 'ielts-listening', lastAttemptAt: null, lastTriggerSource: null, lastOutcome: null, lastError: null },
    listeningIntegrity: request.mode === 'homework' ? undefined : request.integrity,
    submittedBy: 'student',
  });
}

function indexUpdates(result: Data): Record<string, unknown> {
  const studentIndex = { resultId: result.resultId, sessionCode: result.sessionCode, testId: result.testId,
    percentage: result.percentage, submittedAt: result.submittedAt };
  const updates: Record<string, unknown> = { [`test_results_by_student/${result.studentId}/${result.resultId}`]: studentIndex };
  if (result.listeningContext.mode !== 'homework') updates[`test_results_by_session/${result.sessionCode}/${result.resultId}`] = {
    resultId: result.resultId, studentId: result.studentId, studentName: result.studentName, percentage: result.percentage, submittedAt: result.submittedAt,
  };
  if (result.listeningContext.mode === 'self_study') updates[`test_results_solo_practice_by_student/${result.studentId}/${result.resultId}`] = studentIndex;
  if (result.teacherId) updates[`teacher_result_keys/${result.teacherId}/${result.resultId}`] = true;
  const scoped = { resultId: result.resultId, studentId: result.studentId, studentName: result.studentName,
    percentage: result.percentage, bandScore: result.bandScore, testTitle: result.testTitle, testSkill: result.testSkill, submittedAt: result.submittedAt };
  if (result.courseId) updates[`test_results_by_course/${result.courseId}/${result.studentId}/${result.resultId}`] = { ...scoped, moduleId: result.moduleId };
  if (result.classId) updates[`test_results_by_class/${result.classId}/${result.studentId}/${result.resultId}`] = { ...scoped, courseId: result.courseId };
  return updates;
}

function responseFor(result: Data) {
  return { resultId: result.resultId, correctAnswers: result.correct, totalQuestions: result.totalQuestions,
    totalScore: result.totalScore, maxScore: result.maxScore, percentage: result.percentage, bandScore: result.bandScore,
    questionResults: Object.fromEntries(result.questionResults.map((question: Data) => [question.questionNumber, question.isCorrect])) };
}

async function submit(input: Input, repository: ListeningSubmitRepository) {
  const request = parseRequest(await body(input.request));
  const now = input.now();
  const profile = await assertWritable(repository, input.uid);
  const version = await versionFor(repository, request.testId, request.versionId);
  const studentId = input.uid;
  if (profile.role !== 'student') fail('listening_student_required');
  const resultId = `listening_result_${await hash(JSON.stringify([request.mode, studentId, request.testId, request.versionId,
    request.homeworkId ?? '', request.submissionId ?? '', request.courseId ?? '', request.moduleId ?? '',
    '', request.mode === 'homework' ? '' : request.operationId]))}`;
  const prior = await repository.readWithEtag(`test_results/${resultId}`);
  const homework = request.mode === 'homework' ? await authorizeListeningHomework({
    env: { ...input.env, readDatabaseValue: path => repository.read(path) },
    scope: { testId: request.testId, versionId: request.versionId, studentId, mode: 'homework', homeworkId: request.homeworkId, submissionId: request.submissionId },
    authorization: input.request.headers.get('Authorization'), now,
    existingResultId: record(prior.data) ? resultId : undefined,
    existingSubmittedAt: record(prior.data) ? prior.data.submittedAt : undefined,
  }) : undefined;
  const course = request.mode === 'course_material' ? await courseContext(repository, request, studentId, now, version.ownerId) : undefined;
  if (!prior.data && course && version.document.audioSections.some(section => section.externalAudio) &&
    (!externalAudioDraftsEnabled(input.env, input.request) ||
      course.current.isPublished !== true || course.current.state !== 'active' ||
      (course.course.ownerId !== version.ownerId && (course.current.isPublic !== true || !version.document.isPublic)) ||
      !await verifyListeningCourseAttempt(input.env, { ...request, studentId }, request.operationId, now, request.courseAttemptHandle))) {
    fail('listening_course_not_authorized');
  }
  if (!prior.data && course && course.maxAttempts !== null) {
    const results = await repository.read('test_results', { orderBy: 'studentId', equalTo: studentId });
    // shortcut: concurrent attempts can pass this count together; add reservations if strict quotas are needed.
    if (record(results) && Object.values(results).filter(entry => record(entry)
      && entry.studentId === studentId && entry.testId === request.testId).length >= course.maxAttempts) {
      fail('listening_max_attempts_reached', 409);
    }
  }
  if ((request.mode === 'self_study' && (version.document.isPublic !== true || version.archive.state !== 'active'))
    || (request.mode === 'course_material' && version.archive.state !== 'active')) fail('listening_version_not_public');
  const answers = answersFor(request.answers ?? {}, version.document.questions, false);
  const proposed = buildResult({ request, resultId, studentId,
    studentName: profile.displayName || profile.name || 'Student',
    version, answers, now, homework: homework?.homework, course: course?.course });
  let result = prior.data;
  if (!result) {
    result = await repository.createIfUnchanged(`test_results/${resultId}`, proposed, prior.etag)
      ? proposed : await repository.read(`test_results/${resultId}`);
  }
  if (!record(result) || result.deliveryEngine !== 'listening' || result.resultId !== resultId || result.studentId !== studentId
    || result.testId !== request.testId || result.materialVersionId !== request.versionId
    || !record(result.listeningContext)
    || Object.keys(result.listeningContext).length !== Object.keys(proposed.listeningContext).length
    || Object.entries(proposed.listeningContext).some(([field, value]) => result.listeningContext[field] !== value)) {
    fail('listening_result_conflict', 409);
  }
  if (homework) await repository.completeHomework({ request, result, homework: homework.homework });
  const updates = indexUpdates(result);
  if (homework) updates[`result_notification_authority/${resultId}`] = {
    schemaVersion: 4, materialType: 'test', testSkill: 'Listening', contextType: 'homework', resultId, studentId,
    testId: request.testId, versionId: request.versionId, ownerTeacherId: result.teacherId,
    homeworkId: request.homeworkId, homeworkSubmissionId: request.submissionId,
    createdAt: result.createdAt, submittedAt: result.submittedAt, homeworkSubmittedAt: result.submittedAt,
  };
  if (course && course.minPassingScore !== null && result.percentage >= course.minPassingScore) {
    updates[`course_progress/${studentId}/${request.courseId}/materials/${request.testId}`] = {
      completed: true, score: result.percentage, resultId, completedAt: result.submittedAt,
    };
  }
  await repository.update(clean(updates));
  if (homework && request.submissionId && repository.markHomeworkProjectionComplete) {
    await repository.markHomeworkProjectionComplete(request.submissionId);
  }
  return responseFor(result);
}

async function startHomework(input: Input, repository: ListeningSubmitRepository) {
  const request = await body(input.request);
  if (Object.keys(request).some(field => !['homeworkId', 'operationId'].includes(field))) fail('listening_browser_authority', 400);
  key(request.homeworkId, 'homeworkId'); key(request.operationId, 'operationId');
  const profile = await assertWritable(repository, input.uid);
  if (profile.role !== 'student') fail('listening_student_required');
  const submissionId = `listening_attempt_${await hash(JSON.stringify([request.homeworkId, input.uid, request.operationId]))}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const [homework, attempts] = await Promise.all([
      repository.readHomework(`homework_assignments/${request.homeworkId}`),
      repository.readHomeworkAttempts(request.homeworkId, input.uid),
    ]);
    const assignment = homework.data;
    const testId = key(assignment.materialId, 'testId');
    const completed = attempts.filter(value => ['submitted', 'graded'].includes(value.status));
    const existing = attempts.find(value => value.id === submissionId) ?? attempts.find(value => value.status === 'in_progress');
    // Assessment Integrity v2: historical attemptsNullified is audit-only and never blocks retakes.
    const maximum = assignment.config?.maxAttempts;
    if (!existing && maximum !== null && maximum !== undefined) {
      if (!Number.isSafeInteger(maximum) || maximum < 1) fail('listening_homework_settings_invalid', 500);
      if (completed.length >= maximum) fail('listening_max_attempts_reached', 409);
    }
    const current = existing ? null : await repository.read(`tests/${testId}`);
    const isListeningV2 = assignment.contentRef?.source === 'listening-v2' || current?.engine === 'listening-v2';
    let versionId: string;
    if (isListeningV2) {
      versionId = key(
        existing?.listeningVersionId
          ?? assignment.contentRef?.version
          ?? (record(current) && typeof current.listeningV2VersionId === 'string' ? current.listeningV2VersionId : undefined),
        'versionId',
      );
      const lisv2Version = await repository.read(`listening_v2/versions/${versionId}`);
      if (!record(lisv2Version) || lisv2Version.versionId !== versionId || lisv2Version.testId !== testId || !record(lisv2Version.document)) {
        fail('listening_version_not_authorized');
      }
      if (!existing) {
        const meta = await repository.read(`listening_v2/material_metadata/${testId}`);
        const pinnedListeningV2 = record(meta)
          && typeof assignment.contentRef?.version === 'string'
          && assignment.contentRef.version === versionId;
        const allowedState = record(meta) && (meta.state === 'published' || (pinnedListeningV2 && meta.state === 'archived'));
        if (!record(meta) || !allowedState ||
          (meta.materialKind === 'listening-v2-part'
            ? lisv2Version.materialKind !== 'listening-v2-part' || lisv2Version.ownerId !== meta.ownerId
            : !record(current) || lisv2Version.ownerId !== current.ownerId)) {
          fail('listening_version_not_authorized');
        }
      }
    } else {
      versionId = key(existing?.listeningVersionId ?? (existing || assignment.privateListeningPlayback === true ? assignment.contentRef?.version
        : record(current) ? readListeningAuthoritativeVersionId(current) : undefined), 'versionId');
      let version = await versionFor(repository, testId, versionId);
      if (!existing && assignment.privateListeningPlayback !== true && version.document.audioSections.some((section) => section.externalAudio)) {
        versionId = key(assignment.contentRef?.version, 'versionId');
        version = await versionFor(repository, testId, versionId);
      }
      if (!existing && (version.archive.state !== 'active' || !record(current) || version.ownerId !== current.ownerId)) {
        fail('listening_version_not_authorized');
      }
    }
    const now = input.now();
    const dueDate = assignment.studentOverrides?.[input.uid]?.dueDate ?? assignment.scheduling?.dueDate;
    const submission = existing ?? clean({ id: submissionId, homeworkId: request.homeworkId, studentId: input.uid,
      studentName: profile.displayName || profile.name || 'Student', teacherId: assignment.createdBy,
      attemptNumber: completed.length + 1, startedAt: now, isLate: now > Number(dueDate), status: 'in_progress', listeningVersionId: versionId });
    await authorizeListeningHomework({
      env: { ...input.env, readDatabaseValue: path => repository.read(path),
        readListeningHomeworkDocument: async path => path === `homework_assignments/${request.homeworkId}` ? assignment : submission },
      scope: { mode: 'homework', testId, versionId, studentId: input.uid, homeworkId: request.homeworkId, submissionId: submission.id },
      authorization: input.request.headers.get('Authorization'), now, startingSubmission: submission,
      existingResultId: existing?.resultId, existingSubmittedAt: existing?.submittedAt,
    });
    if (existing || await repository.createHomeworkAttempt(submission, homework)) return { submission };
  }
  return fail('listening_homework_changed', 409);
}

type FirestoreDocument = { data: Data; updateTime: string };
const decode = (value: Data): unknown => 'stringValue' in value ? value.stringValue : 'booleanValue' in value ? value.booleanValue
  : 'integerValue' in value ? Number(value.integerValue) : 'doubleValue' in value ? Number(value.doubleValue)
    : 'timestampValue' in value ? value.timestampValue : record(value.mapValue) ? decodeFields(value.mapValue.fields)
      : record(value.arrayValue) ? (value.arrayValue.values ?? []).map(decode) : null;
const decodeFields = (fields: Data = {}): Data => Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, decode(value)]));
const encode = (value: any): Data => value === null ? { nullValue: null } : typeof value === 'string' ? { stringValue: value }
  : typeof value === 'boolean' ? { booleanValue: value } : typeof value === 'number' ? Number.isInteger(value)
    ? { integerValue: String(value) } : { doubleValue: value } : Array.isArray(value) ? { arrayValue: { values: value.map(encode) } }
      : { mapValue: { fields: encodeFields(value) } };
const encodeFields = (data: Data): Data => Object.fromEntries(Object.entries(data).map(([field, value]) => [field, encode(value)]));

function defaultRepository(env: ListeningDeliveryWorkerEnv): ListeningSubmitRepository {
  const client = new FirebaseRtdbRestClient({ env, fetchImpl: globalThis.fetch });
  const documentName = (path: string) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
  const isLocalEmulator = env.LOCAL_EMULATOR_AUTH === 'true'
    && env.FIREBASE_PROJECT_ID === 'demo-luyentap-local'
    && typeof env.FIRESTORE_EMULATOR_URL === 'string'
    && /^http:\/\/localhost:[1-9][0-9]{1,4}$/u.test(env.FIRESTORE_EMULATOR_URL);
  const firestoreOrigin = isLocalEmulator ? env.FIRESTORE_EMULATOR_URL : 'https://firestore.googleapis.com';
  const firestore = async (path: string, init: RequestInit = {}) => fetch(`${firestoreOrigin}/v1/${path}`, {
    ...init, headers: { Authorization: `Bearer ${isLocalEmulator ? 'owner' : await getFirebaseServiceAccountAccessToken(env)}`, 'Content-Type': 'application/json' },
  });
  const readDocument = async (path: string): Promise<FirestoreDocument> => {
    const response = await firestore(documentName(path));
    if (!response.ok) fail('listening_homework_read_failed', response.status === 404 ? 404 : 503);
    const value = await response.json() as Data;
    if (!value.updateTime || !record(value.fields)) fail('listening_homework_invalid', 500);
    return { data: decodeFields(value.fields), updateTime: value.updateTime };
  };
  const readOptionalDocument = async (path: string) => {
    const response = await firestore(documentName(path));
    if (response.status === 404) return null;
    if (!response.ok) fail('listening_homework_read_failed', 503);
    const value = await response.json() as Data;
    if (!value.updateTime) return null;
    return {
      name: typeof value.name === 'string' ? value.name : documentName(path),
      data: decodeFields(value.fields ?? {}),
      updateTime: value.updateTime,
    };
  };
  return {
    read: (path, query) => query ? client.readValue(path, query) : readListeningDatabaseValue(env, path),
    readWithEtag: path => client.readWithEtag(path),
    createIfUnchanged: (path, value, etag) => client.writeIfMatch(path, value, etag),
    update: updates => client.patchAdminMultiLocation(updates),
    readHomework: readDocument,
    async readHomeworkAttempts(homeworkId, studentId) {
      const response = await firestore(`projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`, {
        method: 'POST', body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'homework_submissions' }],
          where: { compositeFilter: { op: 'AND', filters: [
            { fieldFilter: { field: { fieldPath: 'homeworkId' }, op: 'EQUAL', value: encode(homeworkId) } },
            { fieldFilter: { field: { fieldPath: 'studentId' }, op: 'EQUAL', value: encode(studentId) } },
          ] } } } }),
      });
      if (!response.ok) fail('listening_homework_read_failed', 503);
      const rows = await response.json() as Data[];
      if (!Array.isArray(rows)) fail('listening_homework_invalid', 500);
      return rows.filter(row => record(row.document)).map(row => decodeFields(row.document.fields));
    },
    async createHomeworkAttempt(submission, homework) {
      const stats = { ...(homework.data.stats ?? {}), started: Number(homework.data.stats?.started ?? 0) + 1 };
      const response = await firestore(`projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`, {
        method: 'POST', body: JSON.stringify({ writes: [
          { update: { name: documentName(`homework_submissions/${submission.id}`), fields: encodeFields(submission) }, currentDocument: { exists: false } },
          { update: { name: documentName(`homework_assignments/${submission.homeworkId}`), fields: encodeFields({ stats }) },
            updateMask: { fieldPaths: ['stats'] }, currentDocument: { updateTime: homework.updateTime } },
        ] }),
      });
      if (response.ok) return true;
      const error = await response.json().catch(() => null) as Data | null;
      if ([409, 412].includes(response.status) || ['ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS'].includes(error?.error?.status)) return false;
      return fail('listening_homework_write_failed', 503);
    },
    async completeHomework({ request, result }) {
      const markerPath = `homework_assignment_student_stats/${safeDocSegment(request.homeworkId)}_${safeDocSegment(result.studentId)}`;
      for (let attempt = 0; attempt < 3; attempt++) {
        const [submission, assignment, report, timeline, marker] = await Promise.all([
          readDocument(`homework_submissions/${request.submissionId}`),
          readDocument(`homework_assignments/${request.homeworkId}`),
          readOptionalDocument(`homework_integrity_reports/${request.submissionId}`),
          readOptionalDocument(`homework_integrity_timelines/${request.submissionId}`),
          readOptionalDocument(markerPath),
        ]);
        const current = submission.data;
        if (current.studentId !== result.studentId || current.homeworkId !== request.homeworkId || current.teacherId !== result.teacherId
          || assignment.data.createdBy !== result.teacherId || (current.listeningVersionId ?? assignment.data.contentRef?.version) !== request.versionId
          || assignment.data.materialId !== request.testId) fail('listening_homework_changed', 409);
        if (['submitted', 'graded'].includes(current.status)) {
          if (current.resultId !== result.resultId) fail('listening_homework_already_submitted', 409);
          return;
        }
        if (current.status !== 'in_progress') fail('listening_homework_changed', 409);
        const homework = assignment.data;
        const isLate = evaluateEffectiveDeadline({
          dueAt: homework.scheduling?.dueDate,
          overrideDueAt: homework.studentOverrides?.[result.studentId]?.dueDate,
        }, result.submittedAt).isLate;
        // Never leak legacy integrity or attemptsNullified onto student-readable homework_submissions.
        const submissionUpdate = clean({
          status: 'submitted',
          projectionState: 'pending',
          submittedAt: result.submittedAt,
          resultId: result.resultId,
          score: result.totalScore,
          maxScore: result.maxScore,
          percentage: result.percentage,
          bandScore: result.bandScore,
          timeSpent: result.timeElapsed,
          isLate,
        });
        const seal = buildHomeworkSealWrites({
          docName: documentName,
          attemptId: request.submissionId,
          homeworkId: request.homeworkId,
          studentId: result.studentId,
          teacherId: result.teacherId,
          resultId: result.resultId,
          submittedAt: result.submittedAt,
          isLate,
          report,
          timeline,
          marker,
          writeNotificationProof: true,
        });
        const response = await firestore(`projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`, {
          method: 'POST',
          body: JSON.stringify({
            writes: [
              {
                update: { name: documentName(`homework_submissions/${request.submissionId}`), fields: encodeFields(submissionUpdate) },
                updateMask: { fieldPaths: Object.keys(submissionUpdate) },
                currentDocument: { updateTime: submission.updateTime },
              },
              ...seal.writes,
            ],
          }),
        });
        if (response.ok) return;
        const error = await response.json().catch(() => null) as Data | null;
        if (![409, 412].includes(response.status) && !['ABORTED', 'FAILED_PRECONDITION'].includes(error?.error?.status)) {
          fail('listening_homework_write_failed', 503);
        }
      }
      fail('listening_homework_changed', 409);
    },
    async markHomeworkProjectionComplete(submissionId: string) {
      const response = await firestore(`projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`, {
        method: 'POST',
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: documentName(`homework_submissions/${submissionId}`),
                fields: encodeFields({ projectionState: 'complete' }),
              },
              updateMask: { fieldPaths: ['projectionState'] },
              currentDocument: { exists: true },
            },
          ],
        }),
      });
      if (!response.ok) {
        fail('listening_homework_write_failed', 503);
      }
    },
  };
}

export const createListeningSubmitWorkerHandlers = (options: {
  repository?: (env: ListeningDeliveryWorkerEnv) => ListeningSubmitRepository;
} = {}) => {
  const handle = async (input: Input, operation: typeof submit | typeof startHomework) => {
    try {
      return { body: await operation(input, (options.repository ?? defaultRepository)(input.env)),
        init: { headers: { 'Cache-Control': 'private, no-store' } } };
    } catch (error) {
      const safe = error instanceof ListeningDeliveryWorkerError ? error : new ListeningDeliveryWorkerError('listening_submit_unavailable', 503);
      if (!(error instanceof ListeningDeliveryWorkerError)) console.error('listening_submit_failed', error instanceof Error ? error.message : 'unknown');
      return { body: { code: safe.code, message: safe.code }, init: { status: safe.statusCode, headers: { 'Cache-Control': 'private, no-store' } } };
    }
  };
  return { submit: (input: Input) => handle(input, submit),
    homeworkStart: (input: Input) => handle(input, startHomework) };
};

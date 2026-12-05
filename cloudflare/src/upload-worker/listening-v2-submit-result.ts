import {
  gradeListeningV2Submission,
  type ListeningV2RawAnswers,
} from '../../../src/services/listening-v2/listeningV2Grading.service.ts';
import {
  buildListeningV2PassageResults,
  buildListeningV2QuestionResults,
  buildListeningV2ReviewPayload,
  buildListeningV2ReviewSections,
} from '../../../src/services/listening-v2/listeningV2ReviewPayload.service.ts';
import { clean, type Data, type ListeningV2SubmitRequest, type PublishedVersionRecord } from './listening-v2-submit-contract.ts';

export function buildCanonicalResult(input: {
  readonly request: ListeningV2SubmitRequest;
  readonly resultId: string;
  readonly studentId: string;
  readonly studentName: string;
  readonly version: PublishedVersionRecord;
  readonly answers: ListeningV2RawAnswers;
  readonly now: number;
  readonly homework?: Data;
  readonly attemptNumber?: number;
  readonly course?: Data;
}): Data {
  const { request, resultId, studentId, studentName, version, answers, now } = input;
  const doc = version.document;
  const grading = gradeListeningV2Submission(doc, answers);
  const reviewPayload = buildListeningV2ReviewPayload(doc, grading);
  const questionResults = buildListeningV2QuestionResults(grading);
  const passageResults = buildListeningV2PassageResults(reviewPayload);
  const reviewSections = buildListeningV2ReviewSections(reviewPayload);

  const totalQuestions = grading.totalQuestions;
  const correct = grading.correctCount;
  const incorrect = Math.max(0, totalQuestions - correct);
  const percentage = totalQuestions > 0 ? Math.round((correct / totalQuestions) * 100) : 0;

  const sessionCode =
    request.mode === 'homework'
      ? `homework_practice_${request.submissionId}`
      : request.mode === 'course_material' && request.courseAttemptId
        ? request.courseAttemptId
        : request.operationId;
  const courseId = request.courseId ?? null;
  const moduleId = request.moduleId ?? null;
  const teacherId = input.homework?.createdBy ?? input.course?.ownerId ?? null;
  const contextType = request.mode;
  const sourceType =
    request.mode === 'homework'
      ? 'homework'
      : request.mode === 'course_material'
        ? 'course'
        : 'library';
  const sourceId = request.homeworkId ?? request.courseId ?? request.testId;
  const sourceName = input.homework?.title ?? input.course?.name ?? doc.title;

  return clean({
    resultId,
    sessionCode,
    testId: request.testId,
    studentId,
    studentName,
    deliveryEngine: 'listening-v2',
    materialVersionId: request.versionId,
    listeningContext: {
      mode: request.mode,
      versionId: request.versionId,
      homeworkId: request.homeworkId,
      submissionId: request.submissionId,
      courseId: request.courseId,
      moduleId: request.moduleId,
      placementId: request.placementId,
      courseAttemptId: request.courseAttemptId,
    },
    submissionOperationId: resultId,
    totalScore: correct,
    maxScore: totalQuestions,
    percentage,
    bandScore: grading.bandScore,
    correct,
    incorrect,
    totalQuestions,
    submittedAt: now,
    createdAt: now,
    timeElapsed: request.timeElapsed ?? 0,
    testDuration: doc.durationMinutes,
    testTitle: doc.title,
    testType: 'ielts',
    testSkill: 'Listening',
    markingStatus: 'auto-marked',
    isGuest: false,
    teacherId: teacherId ?? undefined,
    courseId,
    moduleId,
    listeningV2ReviewPayload: reviewPayload,
    listeningReviewSections: reviewSections,
    questionResults,
    ieltsData: passageResults.length > 0 ? { passageResults } : undefined,
    context: {
      type: contextType,
      source: {
        type: sourceType,
        id: sourceId,
        name: sourceName,
        submissionId: request.submissionId,
        courseId: courseId ?? undefined,
      },
      courseId: courseId ?? undefined,
      assignment: request.homeworkId
        ? { homeworkId: request.homeworkId, attemptNumber: input.attemptNumber ?? 1 }
        : undefined,
      configApplied: {
        timerMinutes: doc.durationMinutes,
        feedbackTiming: 'after_completion',
        source: input.homework ? 'teacher_override' : 'material_default',
      },
    },
    visibility: {
      contextType: request.mode === 'self_study' ? 'solo_practice' : contextType,
      sourceType: request.mode === 'self_study' ? 'solo_practice' : sourceType,
      sourceId,
      sourceNameSnapshot: sourceName,
      visibilityOwnerTeacherId: teacherId,
      ownershipResolved: true,
      unresolvedReason: null,
      ownerResolutionSource: input.homework
        ? 'homework.createdBy'
        : input.course
          ? 'course.ownerId'
          : 'solo_practice',
      homeworkId: request.homeworkId ?? null,
      courseId,
    },
    listeningIntegrity: request.integrity,
    listeningAttemptsNullified: request.attemptsNullified,
    submittedBy: 'student',
  });
}

export function buildIndexUpdates(result: Data): Record<string, unknown> {
  const studentIndex = {
    resultId: result.resultId,
    sessionCode: result.sessionCode,
    testId: result.testId,
    percentage: result.percentage,
    submittedAt: result.submittedAt,
  };
  const updates: Record<string, unknown> = {
    [`test_results_by_student/${result.studentId}/${result.resultId}`]: studentIndex,
  };
  if (result.listeningContext?.mode !== 'homework') {
    updates[`test_results_by_session/${result.sessionCode}/${result.resultId}`] = {
      resultId: result.resultId,
      studentId: result.studentId,
      studentName: result.studentName,
      percentage: result.percentage,
      submittedAt: result.submittedAt,
    };
  }
  if (result.listeningContext?.mode === 'self_study') {
    updates[`test_results_solo_practice_by_student/${result.studentId}/${result.resultId}`] =
      studentIndex;
  }
  if (result.teacherId) {
    updates[`teacher_result_keys/${result.teacherId}/${result.resultId}`] = true;
  }
  if (result.courseId) {
    updates[`test_results_by_course/${result.courseId}/${result.studentId}/${result.resultId}`] = {
      resultId: result.resultId,
      studentId: result.studentId,
      studentName: result.studentName,
      percentage: result.percentage,
      bandScore: result.bandScore,
      testTitle: result.testTitle,
      testSkill: result.testSkill,
      submittedAt: result.submittedAt,
      moduleId: result.moduleId,
    };
  }
  return updates;
}

// ── Firestore REST field codecs (mirrors listening-submit.ts) ──────────────


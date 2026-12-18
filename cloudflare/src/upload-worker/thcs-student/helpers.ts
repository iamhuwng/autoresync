import type { THCSGradingResult, THCSQuestion, THCSSection, THCSTest } from '../../../../src/types/thcs-test.types.ts';
import {
  asRecord,
  HomeworkIntegrityError,
  type FirebaseAdminRestClient,
  type HomeworkIntegrityRepositoryEnv,
  type JsonRecord,
} from '../homework-integrity/firestoreRest.ts';

const STRIPPED_KEYS = new Set([
  'correctAnswer',
  'acceptedAnswers',
  'blankAnswers',
  'modelAnswers',
  'explanation',
]);

const MAX_AI_ITEMS = 10;
const MAX_AI_CONCURRENCY = 3;
const AI_TIMEOUT_MS = 4_000;

export interface ThcsStudentEnv extends HomeworkIntegrityRepositoryEnv {
  readonly THCS_GEMMA?: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
}

export function stripThcsAnswerKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripThcsAnswerKeys(item)) as unknown as T;
  }
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (STRIPPED_KEYS.has(key)) continue;
    out[key] = stripThcsAnswerKeys(entry);
  }
  return out as T;
}

export function isThcsTestRecord(value: unknown): value is THCSTest & JsonRecord {
  const row = asRecord(value);
  return typeof row.id === 'string'
    && (row.testType === 'THCS-THPT' || Array.isArray(row.sections));
}

export async function loadThcsTestVersion(
  client: FirebaseAdminRestClient,
  testId: string,
  versionId?: string | null,
): Promise<{ readonly test: THCSTest & JsonRecord; readonly versionId?: string }> {
  const current = await client.readRtdb<JsonRecord>(`tests/${testId}`);
  if (versionId && typeof versionId === 'string') {
    if (current && current.externalAudioVersionId === versionId && isThcsTestRecord(current)) {
      return { test: current, versionId };
    }
    const snapshot = await client.readRtdb<JsonRecord>(`thcs_published_versions/${testId}/${versionId}`);
    if (snapshot && isThcsTestRecord(snapshot)) {
      return { test: snapshot, versionId };
    }
  }
  if (current && isThcsTestRecord(current)) {
    const resolvedVersion = typeof current.externalAudioVersionId === 'string' && current.externalAudioVersionId
      ? current.externalAudioVersionId
      : undefined;
    return { test: current, ...(resolvedVersion ? { versionId: resolvedVersion } : {}) };
  }
  throw new HomeworkIntegrityError('thcs_test_not_found', 404);
}

export async function authorizeThcsCourseEnrollment(
  client: FirebaseAdminRestClient,
  courseId: string,
  uid: string,
  now: number,
): Promise<{ readonly course: JsonRecord; readonly enrollments: readonly JsonRecord[] }> {
  const [courseRaw, studentEnrollmentsRaw] = await Promise.all([
    client.readRtdb<JsonRecord>(`courses/${courseId}`),
    client.readRtdb<JsonRecord>('course_enrollments', { orderBy: 'studentId', equalTo: uid }),
  ]);
  const course = asRecord(courseRaw);
  if (!courseRaw || course.archivedAt || typeof course.ownerId !== 'string') {
    throw new HomeworkIntegrityError('course_not_found', 404);
  }
  const enrollments = Object.values(asRecord(studentEnrollmentsRaw))
    .map(asRecord)
    .filter((entry) =>
      entry.studentId === uid
      && entry.courseId === courseId
      && entry.status === 'active'
      && (entry.expiresAt === 0 || (typeof entry.expiresAt === 'number' && entry.expiresAt > now)),
    );
  if (enrollments.length === 0) {
    throw new HomeworkIntegrityError('course_forbidden', 403);
  }
  return { course, enrollments };
}

export async function verifyTestInCourse(
  client: FirebaseAdminRestClient,
  courseId: string,
  testIds: readonly string[],
  moduleId?: string,
): Promise<boolean> {
  const [materialsRaw, courseModulesRaw] = await Promise.all([
    client.readRtdb<JsonRecord>('course_materials', { orderBy: 'courseId', equalTo: courseId }),
    client.readRtdb<JsonRecord>('course_modules', { orderBy: 'courseId', equalTo: courseId }),
  ]);
  const validModuleIds = new Set(
    Object.entries(asRecord(courseModulesRaw))
      .filter(([, value]) => asRecord(value).courseId === courseId)
      .map(([id]) => id),
  );
  if (moduleId && !validModuleIds.has(moduleId)) return false;
  const linkedMaterialIds = new Set(
    Object.values(asRecord(materialsRaw))
      .map(asRecord)
      .filter((m) =>
        m.courseId === courseId
        && (!moduleId || m.moduleId === moduleId)
        && typeof m.materialId === 'string',
      )
      .map((m) => String(m.materialId)),
  );
  return testIds.every((id) => linkedMaterialIds.has(id));
}

export async function authorizeLiveThcsSession(
  client: FirebaseAdminRestClient,
  sessionCode: string,
  testId: string,
  uid: string,
  now: number,
): Promise<JsonRecord> {
  const sessionRaw = await client.readRtdb<JsonRecord>(`game_sessions/${sessionCode}`);
  const session = asRecord(sessionRaw);
  if (!sessionRaw || !['waiting', 'in-progress'].includes(String(session.status))) {
    throw new HomeworkIntegrityError('live_session_not_active', 403);
  }
  if (typeof session.expiresAt === 'number' && session.expiresAt <= now) {
    throw new HomeworkIntegrityError('live_session_expired', 403);
  }
  if (typeof session.testId === 'string' && session.testId !== testId) {
    throw new HomeworkIntegrityError('live_session_test_mismatch', 403);
  }
  const players = asRecord(session.players);
  if (Object.keys(players).length > 0 && !players[uid] && session.hostId !== uid) {
    // Allow waiting-room join before player node is materialized only if session is waiting
    if (session.status !== 'waiting') {
      throw new HomeworkIntegrityError('live_session_forbidden', 403);
    }
  }
  return session;
}

export function sanitizeThcsAnswers(
  rawAnswers: unknown,
  sections: readonly THCSSection[],
): Record<string, string | string[]> {
  const validNumbers = new Set(
    sections.flatMap((section) => (section.questions ?? []).map((q) => String(q.questionNumber))),
  );
  const input = asRecord(rawAnswers);
  const out: Record<string, string | string[]> = {};
  const validText = (v: unknown): v is string => typeof v === 'string' && v.length <= 4096;
  for (const [qNum, value] of Object.entries(input)) {
    if (!validNumbers.has(qNum)) continue;
    if (validText(value)) {
      out[qNum] = value;
    } else if (Array.isArray(value) && value.length <= 100 && value.every(validText)) {
      out[qNum] = value;
    } else {
      throw new HomeworkIntegrityError('invalid_thcs_answers', 400);
    }
  }
  return out;
}

function buildAiGradeInput(question: THCSQuestion, studentAnswer: string): JsonRecord | null {
  const originalSentence = typeof question.originalSentence === 'string' && question.originalSentence.trim()
    ? question.originalSentence.trim()
    : typeof question.questionText === 'string' && question.questionText.trim()
      ? question.questionText.trim()
      : '';
  const modelAnswers = Array.isArray(question.modelAnswers)
    ? question.modelAnswers.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).slice(0, 20)
    : [];
  if (!originalSentence || !studentAnswer.trim() || modelAnswers.length === 0) return null;
  const starter = typeof question.sentenceStarter === 'string' && question.sentenceStarter.trim()
    ? question.sentenceStarter.trim()
    : undefined;
  const keyword = !starter && typeof question.keyword === 'string' && question.keyword.trim()
    ? question.keyword.trim()
    : undefined;
  return {
    originalSentence: originalSentence.slice(0, 4000),
    studentAnswer: studentAnswer.trim().slice(0, 4000),
    modelAnswers: modelAnswers.map((a) => a.slice(0, 4000)),
    ...(starter ? { sentenceStarter: starter.slice(0, 1000) } : {}),
    ...(keyword ? { keyword: keyword.slice(0, 200) } : {}),
  };
}

async function runWithBoundedConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const next = items[cursor++];
      await worker(next);
    }
  });
  await Promise.all(runners);
}

/**
 * Bounded concurrent AI writing grading for THCS sentence-rewrite questions.
 * - Only grades questions with `autoGradeWriting === true` and non-empty student answer.
 * - Max 10 total AI calls, max 3 concurrent, 4s per-call timeout.
 * - NEVER clears already-graded results on error; any non-2xx/timeout falls back ONLY that question to 'teacher-review'.
 */
export async function applyBoundedAiWritingGrades(input: {
  readonly env: ThcsStudentEnv;
  readonly studentBearer: string | null;
  readonly sections: readonly THCSSection[];
  readonly grading: THCSGradingResult;
}): Promise<THCSGradingResult> {
  const { env, studentBearer, sections, grading } = input;
  const eligible: Array<{ readonly question: THCSQuestion; readonly studentAnswer: string; readonly payload: JsonRecord }> = [];
  const overflowOrManual: number[] = [];

  for (const section of sections) {
    for (const question of section.questions ?? []) {
      if (question.type !== 'sentence-rewrite' && question.type !== 'sentence-rewrite-keyword') continue;
      const qResult = grading.questionResults[question.questionNumber];
      if (!qResult || !qResult.writingResult) continue;
      const answer = typeof qResult.studentAnswer === 'string' ? qResult.studentAnswer.trim() : '';
      if (!answer) {
        qResult.writingResult.gradingTier = 'auto-incorrect';
        qResult.writingResult.aiScore = 0;
        qResult.pointsEarned = 0;
        continue;
      }
      const payload = question.autoGradeWriting === true ? buildAiGradeInput(question, answer) : null;
      if (payload && env.THCS_GEMMA && studentBearer && eligible.length < MAX_AI_ITEMS) {
        eligible.push({ question, studentAnswer: answer, payload });
      } else {
        overflowOrManual.push(question.questionNumber);
      }
    }
  }

  for (const qNum of overflowOrManual) {
    const qResult = grading.questionResults[qNum];
    if (qResult?.writingResult) qResult.writingResult.gradingTier = 'teacher-review';
  }

  await runWithBoundedConcurrency(eligible, MAX_AI_CONCURRENCY, async ({ question, payload }) => {
    const qResult = grading.questionResults[question.questionNumber];
    if (!qResult?.writingResult) return;
    try {
      const response = await env.THCS_GEMMA!.fetch('https://thcs-gemma.internal/ai/run', {
        method: 'POST',
        headers: {
          Authorization: studentBearer!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ taskId: 'thcs.writing.grade', input: payload }),
        signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      });
      if (!response.ok) {
        qResult.writingResult.gradingTier = 'teacher-review';
        return;
      }
      const data = asRecord(await response.json().catch(() => null));
      const output = asRecord(data.output ?? data.result ?? data);
      const score = typeof output.score === 'number' && Number.isFinite(output.score)
        ? Math.max(0, Math.min(100, output.score))
        : null;
      if (score === null) {
        qResult.writingResult.gradingTier = 'teacher-review';
        return;
      }
      qResult.writingResult.aiScore = score;
      if (typeof output.confidence === 'number') qResult.writingResult.aiConfidence = output.confidence;
      if (typeof output.feedback === 'string') qResult.writingResult.aiFeedback = output.feedback;
      if (score >= 80) {
        qResult.pointsEarned = Math.round(((score / 100) * qResult.pointsMax) * 100) / 100;
        qResult.isCorrect = true;
        qResult.writingResult.gradingTier = 'ai-correct';
      } else if (score < 50) {
        qResult.pointsEarned = 0;
        qResult.isCorrect = false;
        qResult.writingResult.gradingTier = 'ai-incorrect';
      } else {
        qResult.pointsEarned = 0;
        qResult.isCorrect = false;
        qResult.writingResult.gradingTier = 'teacher-review';
      }
    } catch {
      qResult.writingResult.gradingTier = 'teacher-review';
    }
  });

  // Recompute section & total scores cleanly from questionResults
  let totalPointsEarned = 0;
  let totalPointsMax = 0;
  let hasPendingTeacherReview = false;
  for (const sectionResult of grading.sectionResults) {
    const section = sections.find((s) => s.id === sectionResult.sectionId);
    let secEarned = 0;
    let secMax = 0;
    let secCorrect = 0;
    for (const q of section?.questions ?? []) {
      const qr = grading.questionResults[q.questionNumber];
      if (!qr) continue;
      secEarned += qr.pointsEarned;
      secMax += qr.pointsMax;
      if (qr.isCorrect) secCorrect += 1;
      if (qr.writingResult?.gradingTier === 'teacher-review' || qr.writingResult?.gradingTier === 'pending') {
        hasPendingTeacherReview = true;
      }
    }
    sectionResult.pointsEarned = Math.round(secEarned * 100) / 100;
    sectionResult.pointsMax = Math.round(secMax * 100) / 100;
    sectionResult.correctCount = secCorrect;
    totalPointsEarned += sectionResult.pointsEarned;
    totalPointsMax += sectionResult.pointsMax;
  }

  grading.totalPoints = Math.round(totalPointsEarned * 100) / 100;
  grading.maxPoints = Math.round(totalPointsMax * 100) / 100;
  grading.scaledScore = totalPointsMax > 0 ? Math.round((totalPointsEarned / totalPointsMax) * 100) / 10 : 0;
  grading.gradingStatus = hasPendingTeacherReview ? 'auto-graded' : 'fully-graded';
  return grading;
}

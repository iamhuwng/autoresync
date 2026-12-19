import { describe, expect, it } from 'vitest';
import { createThcsStudentHandlers } from '../src/upload-worker/thcs-student/handler.ts';

function fsVal(v: unknown): Record<string, unknown> {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsVal) } };
  return { mapValue: { fields: fsFields(v as Record<string, unknown>) } };
}
function fsFields(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fsVal(v)]));
}

const sampleThcsTest = {
  id: 'thcs-1',
  testType: 'THCS-THPT',
  ownerId: 'author-teacher',
  isPublic: false,
  externalAudioVersionId: 'thcs-ver-1',
  metadata: { title: 'Grade 9 Midterm', duration: 45, grade: '9' },
  sections: [
    {
      id: 'sec-1',
      name: 'Grammar & Vocab',
      totalPoints: 2,
      shuffle: true,
      shuffleOptions: true,
      questions: [
        {
          questionNumber: 1,
          type: 'mcq-grammar',
          questionText: 'She ___ to school every day.',
          options: ['go', 'goes', 'going', 'gone'],
          correctAnswer: 'B',
          explanation: 'Third person singular present simple.',
        },
        {
          questionNumber: 2,
          type: 'mcq-grammar',
          questionText: 'They ___ football yesterday.',
          options: ['play', 'plays', 'played', 'playing'],
          correctAnswer: 'C',
          explanation: 'Past simple tense.',
        },
      ],
    },
    {
      id: 'sec-2',
      name: 'Sentence Rewrite',
      totalPoints: 6,
      questions: [
        {
          questionNumber: 3,
          type: 'sentence-rewrite',
          questionText: 'She started learning English 3 years ago.',
          originalSentence: 'She started learning English 3 years ago.',
          sentenceStarter: 'She has',
          modelAnswers: ['She has learned English for 3 years.'],
          autoGradeWriting: true,
        },
        {
          questionNumber: 4,
          type: 'sentence-rewrite',
          questionText: 'The book is too heavy for me to lift.',
          originalSentence: 'The book is too heavy for me to lift.',
          sentenceStarter: 'The book is so',
          modelAnswers: ['The book is so heavy that I cannot lift it.'],
          autoGradeWriting: true,
        },
        {
          questionNumber: 5,
          type: 'sentence-rewrite',
          questionText: 'Manual grading item.',
          originalSentence: 'Manual grading item.',
          modelAnswers: ['Manual model.'],
          autoGradeWriting: false,
        },
      ],
    },
  ],
};

describe('THCS Student Server Read & Submit Authority', () => {
  it('enforces enrollment on course_summary with indexed RTDB queries and enforces source_review feedback gates', async () => {
    const rtdbUrls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('.json')) rtdbUrls.push(url);
      if (url.includes('courses/course-1.json')) return Response.json({ ownerId: 'author-teacher' });
      if (url.includes('course_enrollments.json')) {
        return Response.json({
          e1: { studentId: 'enrolled-student', courseId: 'course-1', status: 'active', expiresAt: 0 },
        });
      }
      if (url.includes('course_modules.json')) return Response.json({ m1: { courseId: 'course-1' } });
      if (url.includes('course_materials.json')) {
        return Response.json({ cm1: { courseId: 'course-1', moduleId: 'm1', materialId: 'thcs-1' } });
      }
      if (url.includes('tests/thcs-1.json')) return Response.json(sampleThcsTest);
      if (url.includes('test_results/res-1.json')) {
        return Response.json({
          resultId: 'res-1',
          studentId: 'enrolled-student',
          testId: 'thcs-1',
          testType: 'THCS-THPT',
          submittedAt: 1_699_999_000_000,
          context: { type: 'self_study' },
        });
      }
      if (url.includes('test_results/res-unsubmitted.json')) {
        return Response.json({
          resultId: 'res-unsubmitted',
          studentId: 'enrolled-student',
          testId: 'thcs-1',
          testType: 'THCS-THPT',
          context: { type: 'self_study' },
        });
      }
      if (url.includes('test_results/res-hw-never.json')) {
        return Response.json({
          resultId: 'res-hw-never',
          studentId: 'enrolled-student',
          testId: 'thcs-1',
          testType: 'THCS-THPT',
          submittedAt: 1_699_999_000_000,
          context: { type: 'homework', assignment: { homeworkId: 'hw-never' } },
        });
      }
      if (url.includes('test_results/res-hw-after-deadline.json')) {
        return Response.json({
          resultId: 'res-hw-after-deadline',
          studentId: 'enrolled-student',
          testId: 'thcs-1',
          testType: 'THCS-THPT',
          submittedAt: 1_699_999_000_000,
          context: { type: 'homework', assignment: { homeworkId: 'hw-deadline' } },
        });
      }
      if (url.endsWith('/documents/homework_assignments/hw-never')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-never',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({ id: 'hw-never', config: { feedbackTiming: 'never' } }),
        });
      }
      if (url.endsWith('/documents/homework_assignments/hw-deadline')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-deadline',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-deadline',
            config: { feedbackTiming: 'after_deadline' },
            scheduling: { dueDate: 1_700_000_500_000 },
          }),
        });
      }
      return Response.json(null);
    };

    const handlers = createThcsStudentHandlers(fetchMock);
    const env = {
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true',
      FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
      FIREBASE_DB_URL: 'http://localhost:10304',
    };

    // Unenrolled student gets 403 on course_summary (closes Codex P0 leak!)
    const denied = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'course_summary', courseId: 'course-1', testIds: ['thcs-1'] }),
      }),
      env,
      'intruder-student',
      1_700_000_000_000,
    );
    expect(denied.status).toBe(403);

    // Enrolled student receives key-free course_summary for private course test
    const allowed = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'course_summary', courseId: 'course-1', testIds: ['thcs-1'] }),
      }),
      env,
      'enrolled-student',
      1_700_000_000_000,
    );
    expect(allowed.status).toBe(200);
    const summaryBody = await allowed.json() as { summaries: Record<string, Record<string, unknown>> };
    expect(summaryBody.summaries['thcs-1'].title).toBe('Grade 9 Midterm');
    expect(JSON.stringify(summaryBody)).not.toContain('correctAnswer');
    expect(JSON.stringify(summaryBody)).not.toContain('explanation');

    // course_summary rejects > 20 testIds to stay under Cloudflare's 50-subrequest Free limit
    const tooMany = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'course_summary',
          courseId: 'course-1',
          testIds: Array.from({ length: 21 }, (_, idx) => `thcs-${idx + 1}`),
        }),
      }),
      env,
      'enrolled-student',
      1_700_000_000_000,
    );
    expect(tooMany.status).toBe(400);

    // source_review returns actual source sections & explanations from tests/{testId}
    const review = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'source_review', resultId: 'res-1' }),
      }),
      env,
      'enrolled-student',
      1_700_000_000_000,
    );
    expect(review.status).toBe(200);
    const reviewBody = await review.json() as { source: { sections: Array<{ questions: Array<{ explanation?: string }> }> } };
    expect(reviewBody.source.sections[0].questions[0].explanation).toBe('Third person singular present simple.');

    // Indexed RTDB queries used for enrollments, modules, and materials (zero full-table downloads)
    const enrollmentUrls = rtdbUrls.filter((u) => u.includes('course_enrollments.json'));
    expect(enrollmentUrls.length).toBeGreaterThan(0);
    expect(enrollmentUrls.every((u) => u.includes('orderBy=%22studentId%22') && u.includes('equalTo='))).toBe(true);
    const materialUrls = rtdbUrls.filter((u) => u.includes('course_materials.json') || u.includes('course_modules.json'));
    expect(materialUrls.length).toBeGreaterThanOrEqual(2);
    expect(materialUrls.every((u) => u.includes('orderBy=%22courseId%22') && u.includes('equalTo=%22course-1%22'))).toBe(true);

    // Pre-submit / unsubmitted results and gated homework feedback timings are strictly rejected
    const unsubmitted = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'source_review', resultId: 'res-unsubmitted' }),
      }),
      env,
      'enrolled-student',
      1_700_000_000_000,
    );
    expect(unsubmitted.status).toBe(403);

    const neverRes = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'source_review', resultId: 'res-hw-never' }),
      }),
      env,
      'enrolled-student',
      1_700_000_000_000,
    );
    expect(neverRes.status).toBe(403);

    const beforeDeadline = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'source_review', resultId: 'res-hw-after-deadline' }),
      }),
      env,
      'enrolled-student',
      1_700_000_000_000,
    );
    expect(beforeDeadline.status).toBe(403);

    const afterDeadline = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'source_review', resultId: 'res-hw-after-deadline' }),
      }),
      env,
      'enrolled-student',
      1_700_000_600_000,
    );
    expect(afterDeadline.status).toBe(200);
  });

  it('guarantees attempt-scoped shuffleSeed parity between read & submit, preserves AI grades when one AI call fails, seals Firestore BEFORE RTDB, and indexes under assignment.createdBy', async () => {
    const callOrder: string[] = [];
    let rtdbPatch: Record<string, unknown> | null = null;
    const commits: Array<{ writes: Array<Record<string, unknown>> }> = [];
    let aiCallIndex = 0;

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.includes('users/student-1.json')) return Response.json({ displayName: 'An', role: 'student' });
      if (url.includes('tests/thcs-1.json')) return Response.json(sampleThcsTest);
      if (url.endsWith('/documents/homework_assignments/hw-thcs-1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-thcs-1',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-thcs-1',
            createdBy: 'assigning-teacher-2',
            materialId: 'thcs-1',
            materialType: 'thcs-test',
            integrityMode: 'monitored',
            contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1', version: 'thcs-ver-1' },
            target: { type: 'students', studentIds: ['student-1'] },
            scheduling: { availableFrom: 1_000, dueDate: 9_999_999_999_999 },
            config: { maxAttempts: 2, lateSubmissionAllowed: false, timerMinutes: 45 },
            stats: { totalAssigned: 1, started: 1, submitted: 0, lateSubmissions: 0 },
          }),
        });
      }
      if (url.endsWith('/documents/homework_submissions/hw_att_thcs_1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_submissions/hw_att_thcs_1',
          updateTime: '2026-12-18T00:01:00Z',
          fields: fsFields({
            id: 'hw_att_thcs_1',
            attemptId: 'hw_att_thcs_1',
            homeworkId: 'hw-thcs-1',
            studentId: 'student-1',
            teacherId: 'assigning-teacher-2',
            shuffleSeed: 'hw_att_thcs_1',
            status: 'in_progress',
            projectionState: 'none',
          }),
        });
      }
      if (url.endsWith(':batchGet')) {
        const body = JSON.parse(String(init?.body)) as { documents: string[] };
        return Response.json(body.documents.map((doc) => {
          if (doc.endsWith('/homework_submissions/hw_att_thcs_1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  id: 'hw_att_thcs_1',
                  attemptId: 'hw_att_thcs_1',
                  homeworkId: 'hw-thcs-1',
                  studentId: 'student-1',
                  teacherId: 'assigning-teacher-2',
                  shuffleSeed: 'hw_att_thcs_1',
                  status: 'in_progress',
                  projectionState: 'none',
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_reports/hw_att_thcs_1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  attemptId: 'hw_att_thcs_1',
                  homeworkId: 'hw-thcs-1',
                  studentId: 'student-1',
                  teacherId: 'assigning-teacher-2',
                  policy: { mode: 'monitored', timed: true, accommodated: false, thresholdVersion: 1 },
                  counters: {},
                  sealed: false,
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_timelines/hw_att_thcs_1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({ attemptId: 'hw_att_thcs_1', events: [] }),
              },
            };
          }
          return { missing: doc };
        }));
      }
      if (url.endsWith(':commit')) {
        const parsed = JSON.parse(String(init?.body)) as { writes: Array<Record<string, unknown>> };
        commits.push(parsed);
        callOrder.push(commits.length === 1 ? 'firestore_seal' : 'firestore_complete');
        return Response.json({ writeResults: parsed.writes.map(() => ({})) });
      }
      if (method === 'PATCH' && url.includes('.json')) {
        callOrder.push('rtdb_projection');
        rtdbPatch = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({ ok: true });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    };

    const env = {
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true',
      FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
      FIREBASE_DB_URL: 'http://localhost:10304',
      THCS_GEMMA: {
        fetch: async () => {
          aiCallIndex += 1;
          // 1st AI question succeeds (100%), 2nd returns 403 (simulating Spare AI_LISTENING_ONLY / transient failure)
          if (aiCallIndex === 1) {
            return Response.json({ output: { score: 100, confidence: 95, feedback: 'Exact match!' } });
          }
          return Response.json({ error: 'ai_listening_only' }, { status: 403 });
        },
      },
    };

    const handlers = createThcsStudentHandlers(fetchMock);

    // 1. Read shuffled homework test — answer keys MUST be completely stripped!
    const readRes = await handlers.read(
      new Request('https://worker.example/api/thcs/student/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'homework', testId: 'thcs-1', homeworkId: 'hw-thcs-1', attemptId: 'hw_att_thcs_1' }),
      }),
      env,
      'student-1',
      1_700_000_000_000,
    );
    expect(readRes.status).toBe(200);
    const readBody = await readRes.json() as { document: typeof sampleThcsTest; serverShuffled: boolean; shuffleSeed: string };
    expect(readBody.serverShuffled).toBe(true);
    expect(readBody.shuffleSeed).toBe('hw_att_thcs_1');
    expect(JSON.stringify(readBody.document)).not.toContain('correctAnswer');
    expect(JSON.stringify(readBody.document)).not.toContain('modelAnswers');
    expect(JSON.stringify(readBody.document)).not.toContain('explanation');

    // Pick the exact displayed option letter for 'goes' and 'played' from the shuffled test!
    const letters = ['A', 'B', 'C', 'D'];
    const answers: Record<string, string> = {};
    for (const q of readBody.document.sections[0].questions) {
      const targetText = q.questionText.includes('every day') ? 'goes' : 'played';
      const idx = (q.options ?? []).findIndex((o: string) => o === targetText);
      expect(idx).toBeGreaterThanOrEqual(0);
      answers[String(q.questionNumber)] = letters[idx];
    }
    for (const q of readBody.document.sections[1].questions) {
      answers[String(q.questionNumber)] = 'Student rewrite attempt';
    }

    // 2. Submit using the shuffled question numbers & option letters!
    const submitRes = await handlers.submit(
      new Request('https://worker.example/api/thcs/student/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-jwt' },
        body: JSON.stringify({
          mode: 'homework',
          testId: 'thcs-1',
          homeworkId: 'hw-thcs-1',
          attemptId: 'hw_att_thcs_1',
          answers,
          timeElapsed: 600,
        }),
      }),
      env,
      'student-1',
      1_700_000_000_000,
    );
    expect(submitRes.status).toBe(200);
    const submitBody = await submitRes.json() as {
      resultId: string;
      totalScore: number;
      maxScore: number;
      scaledScore: number;
      pendingWritingCount: number;
      gradingStatus: string;
      questionCorrectMap: Record<string, boolean>;
    };
    // 2 MCQ correct (2 pts) + 1 AI-graded 100% (2 pts) = 4 pts (2nd AI failed -> teacher-review, manual -> teacher-review, 1st AI NOT wiped!)
    expect(submitBody.totalScore).toBe(4);
    expect(submitBody.maxScore).toBe(8);
    expect(submitBody.scaledScore).toBe(5);
    expect(submitBody.pendingWritingCount).toBe(2);
    expect(Object.keys(submitBody.questionCorrectMap).length).toBeGreaterThanOrEqual(4);
    expect(submitBody.gradingStatus).toBe('auto-graded');
    expect(aiCallIndex).toBe(2); // Manual question (autoGradeWriting: false) was NOT sent to AI!
    expect(callOrder).toEqual(['firestore_seal', 'rtdb_projection', 'firestore_complete']);

    // Verify exact THCS schema v3 & teacher_result_keys under assignment.createdBy (NOT test.ownerId!)
    const resultRow = rtdbPatch![`test_results/${submitBody.resultId}`] as Record<string, unknown>;
    expect(resultRow.teacherId).toBeUndefined();
    expect(resultRow.sessionCode).toBe('homework_practice_hw_att_thcs_1');
    expect(resultRow.testSkill).toBe('Mixed');
    expect(rtdbPatch![`teacher_result_keys/assigning-teacher-2/${submitBody.resultId}`]).toBe(true);
    expect(rtdbPatch![`teacher_result_keys/author-teacher/${submitBody.resultId}`]).toBeUndefined();
    expect(rtdbPatch![`thcs_result_audio/${submitBody.resultId}`]).toMatchObject({ versionId: 'thcs-ver-1' });
    expect(rtdbPatch![`result_notification_authority/${submitBody.resultId}`]).toBeUndefined();
  });
});

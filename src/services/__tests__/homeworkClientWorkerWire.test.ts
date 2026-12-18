import { describe, it, expect, vi, afterEach } from 'vitest';
import { createThcsStudentHandlers } from '../../../cloudflare/src/upload-worker/thcs-student/handler';
import { createWritingHomeworkHandlers } from '../../../cloudflare/src/upload-worker/homework-integrity/writing';
import { createReadingV2HomeworkHandlers } from '../../../cloudflare/src/upload-worker/homework-integrity/readingV2';
import { readThcsStudentTest, submitThcsStudentAttempt } from '../thcsStudentClient';
import { submitHomeworkSkillAttempt } from '../homeworkAttemptClient';
import { submitReadingV2RuntimeAttempt } from '../reading-v2/readingV2RuntimeSubmission.service';
import type { THCSTest } from '../../types/thcs-test.types';

function fsVal(v: unknown): Record<string, unknown> {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsVal) } };
  return {
    mapValue: {
      fields: Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, fsVal(val)])),
    },
  };
}

function fsFields(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).map(([k, val]) => [k, fsVal(val)]));
}

const sampleThcsTest: THCSTest = {
  id: 'thcs-wire-1',
  metadata: {
    title: 'Wire Contract Midterm',
    duration: 30,
    gradeLevel: 9,
    createdBy: 'teacher-1',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
  isPublic: true,
  ownerId: 'teacher-1',
  sections: [
    {
      id: 'sec-1',
      name: 'Grammar',
      order: 0,
      totalPoints: 2,
      pointMode: 'auto',
      instructionText: 'Choose best option',
      isCustomInstruction: false,
      layout: 'single-column',
      questions: [
        {
          id: 'q1',
          questionNumber: 1,
          questionText: 'She ___ home every day.',
          type: 'mcq-grammar',
          intent: 'mcq-grammar',
          options: ['go', 'goes', 'going', 'gone'],
          correctAnswer: 'B',
          explanation: '3rd person singular.',
        },
        {
          id: 'q2',
          questionNumber: 2,
          questionText: 'They ___ yesterday.',
          type: 'mcq-grammar',
          intent: 'mcq-grammar',
          options: ['play', 'plays', 'played', 'playing'],
          correctAnswer: 'C',
          explanation: 'Past simple.',
        },
      ],
    },
  ],
} as unknown as THCSTest;

describe('Real client → Cloudflare Worker wire contract integration (zero mocked wire shapes)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('THCS client reads real server-shuffled document and submits real score/questionCorrectMap through createThcsStudentHandlers', async () => {
    const backendFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.includes('users/student-1.json')) return Response.json({ displayName: 'Lan', role: 'student' });
      if (url.includes('tests/thcs-wire-1.json')) return Response.json(sampleThcsTest);
      if (url.endsWith('/documents/homework_assignments/hw-wire-1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-wire-1',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-wire-1',
            createdBy: 'teacher-1',
            materialId: 'thcs-wire-1',
            materialType: 'thcs-test',
            integrityMode: 'monitored',
            target: { type: 'students', studentIds: ['student-1'] },
            scheduling: { availableFrom: 1_000, dueDate: 9_999_999_999_999 },
            config: { maxAttempts: 2, lateSubmissionAllowed: false, timerMinutes: 30 },
            stats: { totalAssigned: 1, started: 1, submitted: 0, lateSubmissions: 0 },
          }),
        });
      }
      if (url.endsWith('/documents/homework_submissions/hw_att_wire_1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_submissions/hw_att_wire_1',
          updateTime: '2026-12-18T00:01:00Z',
          fields: fsFields({
            id: 'hw_att_wire_1',
            attemptId: 'hw_att_wire_1',
            homeworkId: 'hw-wire-1',
            studentId: 'student-1',
            teacherId: 'teacher-1',
            shuffleSeed: 'hw_att_wire_1',
            status: 'in_progress',
            projectionState: 'none',
          }),
        });
      }
      if (url.endsWith(':batchGet')) {
        const parsed = JSON.parse(String(init?.body)) as { documents: string[] };
        return Response.json(parsed.documents.map((doc) => {
          if (doc.endsWith('/homework_submissions/hw_att_wire_1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  id: 'hw_att_wire_1',
                  attemptId: 'hw_att_wire_1',
                  homeworkId: 'hw-wire-1',
                  studentId: 'student-1',
                  teacherId: 'teacher-1',
                  shuffleSeed: 'hw_att_wire_1',
                  status: 'in_progress',
                  projectionState: 'none',
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_reports/hw_att_wire_1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  attemptId: 'hw_att_wire_1',
                  homeworkId: 'hw-wire-1',
                  studentId: 'student-1',
                  teacherId: 'teacher-1',
                  policy: { mode: 'monitored', timed: true, accommodated: false, thresholdVersion: 1 },
                  counters: {},
                  sealed: false,
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_timelines/hw_att_wire_1')) {
            return { found: { name: doc, updateTime: '2026-12-18T00:01:00Z', fields: fsFields({ attemptId: 'hw_att_wire_1', events: [] }) } };
          }
          return { missing: doc };
        }));
      }
      if (url.endsWith(':commit')) {
        const body = JSON.parse(String(init?.body)) as { writes: unknown[] };
        return Response.json({ writeResults: body.writes.map(() => ({})) });
      }
      if (method === 'PATCH' && url.includes('.json')) return Response.json({ ok: true });
      throw new Error(`Unexpected backend fetch: ${method} ${url}`);
    };

    const env = {
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true',
      FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
      FIREBASE_DB_URL: 'http://localhost:10304',
    };
    const handlers = createThcsStudentHandlers(backendFetch);
    const wireFetch: typeof fetch = async (input, init) => {
      const req = new Request(String(input), init);
      if (req.url.endsWith('/api/thcs/student/read')) {
        return handlers.read(req, env, 'student-1', 1_700_000_000_000);
      }
      if (req.url.endsWith('/api/thcs/student/submit')) {
        return handlers.submit(req, env, 'student-1', 1_700_000_000_000);
      }
      throw new Error(`Unexpected wire URL: ${req.url}`);
    };

    // Real client read -> real Worker handler
    const readRes = await readThcsStudentTest(
      { mode: 'homework', testId: 'thcs-wire-1', homeworkId: 'hw-wire-1', attemptId: 'hw_att_wire_1' },
      { workerOrigin: 'https://worker.local', getIdToken: async () => 'jwt', fetchImpl: wireFetch },
    );
    expect(readRes.serverShuffled).toBe(true);
    expect(readRes.shuffleSeed).toBe('hw_att_wire_1');
    expect(readRes.document.id).toBe('thcs-wire-1');

    const letters = ['A', 'B', 'C', 'D'];
    const answers: Record<string, string> = {};
    for (const q of readRes.document.sections[0].questions) {
      const want = q.questionText.includes('every day') ? 'goes' : 'played';
      const idx = (q.options ?? []).findIndex((o) => o === want);
      answers[String(q.questionNumber)] = letters[idx];
    }

    // Real client submit -> real Worker handler
    const submitRes = await submitThcsStudentAttempt(
      {
        mode: 'homework',
        testId: 'thcs-wire-1',
        homeworkId: 'hw-wire-1',
        attemptId: 'hw_att_wire_1',
        answers,
        timeElapsed: 185,
        operationId: '11111111-1111-4111-8111-111111111111',
      },
      { workerOrigin: 'https://worker.local', getIdToken: async () => 'jwt', fetchImpl: wireFetch },
    );
    expect(submitRes.totalScore).toBe(2);
    expect(submitRes.maxScore).toBe(2);
    expect(submitRes.scaledScore).toBe(10);
    expect(submitRes.percentage).toBe(100);
    expect(submitRes.pendingWritingCount).toBe(0);
    expect(submitRes.questionCorrectMap['1']).toBe(true);
    expect(submitRes.questionCorrectMap['2']).toBe(true);
  });

  it('Writing client forwards activeTimeSeconds, totalElapsedTimeSeconds, and studentNote through createWritingHomeworkSubmitHandler', async () => {
    const commits: Array<{ writes: Array<Record<string, any>> }> = [];
    const backendFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.includes('users/student-1.json')) return Response.json({ displayName: 'Minh', role: 'student' });
      if (url.includes('tests/writing-wire-1.json')) {
        return Response.json({
          id: 'writing-wire-1',
          isPublic: true,
          ownerId: 'author-1',
          metadata: { title: 'Task 2 Essay', format: 'task2-only', duration: 40 },
          tasks: [{ taskNumber: 2, taskType: 'opinion', promptText: 'Discuss technology.' }],
        });
      }
      if (url.endsWith('/documents/homework_assignments/hw-w-wire')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-w-wire',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-w-wire',
            createdBy: 'teacher-1',
            materialId: 'writing-wire-1',
            materialType: 'test',
            materialSkill: 'writing',
            integrityMode: 'monitored',
            target: { type: 'students', studentIds: ['student-1'] },
            scheduling: { availableFrom: 1_000, dueDate: 9_999_999_999_999 },
            config: { maxAttempts: 1, lateSubmissionAllowed: false, timerMinutes: 40 },
          }),
        });
      }
      if (url.endsWith(':batchGet')) {
        const parsed = JSON.parse(String(init?.body)) as { documents: string[] };
        return Response.json(parsed.documents.map((doc) => {
          if (doc.endsWith('/homework_submissions/hw_att_w_wire')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  id: 'hw_att_w_wire',
                  attemptId: 'hw_att_w_wire',
                  homeworkId: 'hw-w-wire',
                  studentId: 'student-1',
                  teacherId: 'teacher-1',
                  status: 'in_progress',
                  projectionState: 'none',
                }),
              },
            };
          }
          return { missing: doc };
        }));
      }
      if (url.endsWith(':commit')) {
        const parsed = JSON.parse(String(init?.body)) as { writes: Array<Record<string, any>> };
        commits.push(parsed);
        return Response.json({ writeResults: parsed.writes.map(() => ({})) });
      }
      if (method === 'PATCH' && url.includes('.json')) return Response.json({ ok: true });
      throw new Error(`Unexpected backend fetch: ${method} ${url}`);
    };

    const writingHandlers = createWritingHomeworkHandlers(backendFetch);
    const wireFetch: typeof fetch = async (input, init) => {
      const req = new Request(String(input), init);
      const res = await writingHandlers.submit({
        request: req,
        env: {
          FIREBASE_PROJECT_ID: 'demo-luyentap-local',
          LOCAL_EMULATOR_AUTH: 'true',
          FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
          FIREBASE_DB_URL: 'http://localhost:10304',
        },
        uid: 'student-1',
        now: 1_700_000_000_000,
      });
      return Response.json(res.body, res.init);
    };

    const result = await submitHomeworkSkillAttempt(
      {
        skill: 'writing',
        attemptId: 'hw_att_w_wire',
        homeworkId: 'hw-w-wire',
        testId: 'writing-wire-1',
        payload: {
          tasks: [{ taskNumber: 2, essayText: 'Technology improves learning outcomes.', activeTimeSeconds: 420 }],
          totalElapsedTimeSeconds: 510,
          studentNote: 'Focused on clear paragraph transitions.',
        },
      },
      { workerOrigin: 'https://worker.local', getIdToken: async () => 'jwt', fetchImpl: wireFetch },
    );
    expect(result.resultId).toMatch(/^writing_hw_/);
    const writingWrite = commits[0].writes.find((w) => String(w.update?.name ?? '').includes('/writing_submissions/'));
    const wFields = writingWrite?.update?.fields;
    expect(wFields.totalElapsedTimeSeconds).toEqual({ integerValue: '510' });
    expect(wFields.timeSpentSeconds).toEqual({ integerValue: '510' });
    expect(wFields.context.mapValue.fields.studentNote).toEqual({ stringValue: 'Focused on clear paragraph transitions.' });
    expect(wFields.tasks.arrayValue.values[0].mapValue.fields.activeTimeSeconds).toEqual({ integerValue: '420' });

    const subWrite = commits[0].writes.find((w) => String(w.update?.name ?? '').includes('/homework_submissions/hw_att_w_wire'));
    expect(subWrite?.update?.fields.timeSpent).toEqual({ integerValue: '510' });
  });

  it('Reading V2 client forwards timeElapsed through createReadingV2HomeworkSubmitHandler', async () => {
    vi.stubEnv('VITE_HOMEWORK_SERVER_AUTHORITY', 'enabled');
    vi.stubEnv('VITE_R2_UPLOAD_SIGNER_URL', 'https://worker.local');

    let capturedBody: Record<string, unknown> | null = null;
    const readingHandlers = createReadingV2HomeworkHandlers();
    expect(typeof readingHandlers.submit).toBe('function');

    const wireFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(url).toMatch(/\/api\/homework\/reading-v2\/submit$/u);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({
        resultId: 'rv2_res_1',
        attemptId: 'hw_att_rv2_wire',
        totalScore: 1,
        maxScore: 1,
        percentage: 100,
      });
    };

    const res = await submitReadingV2RuntimeAttempt({
      payload: {
        projectionId: 'proj-1',
        sourceSnapshotVersionId: 'snap-1',
        materialId: 'reading-1',
        answers: [{ interactionId: 'i1', taskGroupId: 'g1', visibleNumber: 1, value: 'TRUE' }],
      },
      context: {
        surface: 'homework',
        homeworkId: 'hw-r1',
        attemptId: 'hw_att_rv2_wire',
        timeElapsed: 345,
      },
      fetchImpl: wireFetch,
      getIdToken: async () => 'jwt',
    });

    expect(res.resultId).toBe('rv2_res_1');
    expect(capturedBody?.timeElapsed).toBe(345);
    expect(capturedBody?.attemptId).toBe('hw_att_rv2_wire');
    expect(capturedBody?.integrityReport).toBeNull();
  });
});

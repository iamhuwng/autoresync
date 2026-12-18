import { describe, expect, it } from 'vitest';
import { sameCanonicalIdentity } from '../homework-result-authority.ts';
import { createWritingHomeworkHandlers } from '../src/upload-worker/homework-integrity/writing.ts';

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

describe('Writing Homework server authority & privacy guarantees', () => {
  it('allows assigning another teacher public Writing test, strips integritySummary from writing_submissions, satisfies sameCanonicalIdentity, and stays within <= 12 subrequests', async () => {
    const callOrder: string[] = [];
    let fetchCount = 0;
    const commits: Array<{ writes: Array<Record<string, unknown>> }> = [];
    let rtdbPatch: Record<string, unknown> | null = null;

    const fetchMock: typeof fetch = async (input, init) => {
      fetchCount += 1;
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.includes('users/student-1.json')) return Response.json({ displayName: 'Minh', role: 'student' });
      if (url.includes('tests/writing-public-1.json')) {
        // Owned by DIFFERENT teacher, but public!
        return Response.json({
          id: 'writing-public-1',
          ownerId: 'author-teacher-99',
          isPublic: true,
          metadata: { title: 'Public IELTS Writing Task 2', format: 'task2-only', duration: 40 },
          tasks: [{
            taskNumber: 2,
            taskType: 'opinion',
            promptText: 'Canonical prompt from RTDB',
            modelAnswer: 'Canonical model answer',
            rubricNotes: 'Canonical rubric',
            wordMinimum: 250,
            recommendedTimeMinutes: 40,
          }],
        });
      }
      if (url.endsWith('/documents/homework_assignments/hw-w1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-w1',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-w1',
            createdBy: 'assigning-teacher-1',
            materialId: 'writing-public-1',
            materialTitle: 'Public IELTS Writing Task 2',
            materialType: 'test',
            materialSkill: 'writing',
            integrityMode: 'monitored',
            contentRef: { contentKind: 'ielts_writing', contentId: 'writing-public-1' },
            target: { type: 'students', studentIds: ['student-1'] },
            scheduling: { availableFrom: 1_000, dueDate: 9_999_999_999_999 },
            config: { maxAttempts: 1, lateSubmissionAllowed: false, timerMinutes: 40 },
            stats: { totalAssigned: 1, started: 1, submitted: 0, lateSubmissions: 0 },
          }),
        });
      }
      if (url.endsWith(':batchGet')) {
        const body = JSON.parse(String(init?.body)) as { documents: string[] };
        return Response.json(body.documents.map((doc) => {
          if (doc.endsWith('/homework_submissions/hw_att_w1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  id: 'hw_att_w1',
                  attemptId: 'hw_att_w1',
                  homeworkId: 'hw-w1',
                  studentId: 'student-1',
                  teacherId: 'assigning-teacher-1',
                  status: 'in_progress',
                  projectionState: 'none',
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_reports/hw_att_w1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  attemptId: 'hw_att_w1',
                  homeworkId: 'hw-w1',
                  studentId: 'student-1',
                  teacherId: 'assigning-teacher-1',
                  policy: { mode: 'monitored', timed: true, accommodated: false, thresholdVersion: 1 },
                  counters: { blockedPasteCount: 1 },
                  sealed: false,
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_timelines/hw_att_w1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({ attemptId: 'hw_att_w1', events: [] }),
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

    const handlers = createWritingHomeworkHandlers(fetchMock);
    const submittedAt = 1_700_000_000_000;
    const res = await handlers.submit({
      request: new Request('https://r2-upload-signer.iamhuwng.workers.dev/api/homework/writing/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attemptId: 'hw_att_w1',
          homeworkId: 'hw-w1',
          testId: 'writing-public-1',
          tasks: [{ taskNumber: 2, essayText: 'Education transforms society in many positive ways.', timeSpentSeconds: 900 }],
        }),
      }),
      env: {
        FIREBASE_PROJECT_ID: 'demo-luyentap-local',
        LOCAL_EMULATOR_AUTH: 'true',
        FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
        FIREBASE_DB_URL: 'http://localhost:10304',
      },
      uid: 'student-1',
      now: submittedAt,
    });

    expect(res.init.status).toBe(200);
    const body = res.body as { resultId: string; totalWordCount: number };
    expect(body.resultId).toMatch(/^writing_hw_/);
    expect(body.totalWordCount).toBe(7);
    expect(callOrder).toEqual(['firestore_seal', 'rtdb_projection', 'firestore_complete']);
    expect(fetchCount).toBeLessThanOrEqual(12);

    // P0 Leak Fix: writing_submissions MUST NOT contain integritySummary, accommodated, or pasteAttemptCount!
    const writingWrite = commits[0].writes.find((w) => String((w.update as Record<string, unknown>)?.name ?? '').includes(`/writing_submissions/${body.resultId}`));
    expect(writingWrite).toBeDefined();
    const wFields = (writingWrite?.update as { fields: Record<string, any> }).fields;
    expect(wFields.integritySummary).toBeUndefined();
    expect(wFields.accommodated).toBeUndefined();
    expect(wFields.pasteAttemptCount).toBeUndefined();
    // Server-hydrated canonical promptText; rubricNotes and hidden modelAnswer MUST NOT leak!
    const taskFields = wFields.tasks.arrayValue.values[0].mapValue.fields;
    expect(taskFields.promptText).toEqual({ stringValue: 'Canonical prompt from RTDB' });
    expect(taskFields.rubricNotes).toBeUndefined();
    expect(taskFields.modelAnswer).toBeUndefined();

    // No hot-doc CAS updateTime on homework_assignments
    const statsTransform = commits[0].writes.find((w) => Boolean(w.transform));
    expect(statsTransform?.currentDocument).toBeUndefined();

    // RTDB projection satisfies exact Writing schema v2 sameCanonicalIdentity!
    const rtdbResult = rtdbPatch![`test_results/${body.resultId}`] as Record<string, unknown>;
    expect(sameCanonicalIdentity(rtdbResult, {
      schemaVersion: 2,
      resultId: body.resultId,
      studentId: 'student-1',
      ownerTeacherId: 'assigning-teacher-1',
      contextType: 'homework',
      homeworkId: 'hw-w1',
      homeworkSubmissionId: 'hw_att_w1',
      testId: 'writing-public-1',
      writingSubmittedAt: submittedAt,
      homeworkSubmittedAt: submittedAt,
      submittedAt,
      sourceRulesetName: 'projects/demo-luyentap-local/rulesets/v1',
      sourceRulesCutoff: '2025-01-01T00:00:00.000Z',
    })).toBe(true);
    // Must NEVER write result_notification_authority directly on Writing
    expect(rtdbPatch![`result_notification_authority/${body.resultId}`]).toBeUndefined();
  });
});

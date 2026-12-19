import { describe, expect, it } from 'vitest';
import { createReadingV2HomeworkHandlers } from '../src/upload-worker/homework-integrity/readingV2.ts';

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

const snapshotFixture = {
  snapshotVersionId: 'snap-1',
  materialId: 'read-mat-1',
  ownerId: 'teacher-1',
  publishedAt: '2026-06-01T00:00:00.000Z',
  publishedBy: 'teacher-1',
  document: {
    documentId: 'document-1',
    deliveryEngine: 'reading-v2',
    plane: 'canonical',
    schemaVersion: 1,
    sectionIds: ['section_1'],
    sections: {
      section_1: { sectionId: 'section_1', stimulusIds: [], taskGroupIds: ['task_group_1'] },
    },
    stimuli: {},
    anchors: {},
    optionSets: {},
    interactions: {
      interaction_1: {
        interactionId: 'interaction_1',
        taskGroupId: 'task_group_1',
        responseShape: { kind: 'free-text' },
        scoringRule: { maxScore: 1, acceptableAnswers: ['solar'] },
      },
    },
    taskGroups: {
      task_group_1: {
        taskGroupId: 'task_group_1',
        sectionId: 'section_1',
        officialTaskType: 'sentence-completion',
        engineeringFamily: 'completion',
        interactionIds: ['interaction_1'],
        stimulusRefs: [],
        optionSetRefs: [],
      },
    },
  },
};

const reviewProjectionFixture = {
  deliveryEngine: 'reading-v2',
  projectionKind: 'review',
  sourceSnapshotVersionId: 'snap-1',
  content: {
    title: 'Reading Test 1',
    stimuli: [],
    anchors: [],
    taskGroups: [{
      taskGroupId: 'task_group_1',
      groupTitle: 'Questions 1',
      officialTaskType: 'sentence-completion',
      engineeringFamily: 'completion',
      interactions: [{
        interactionId: 'interaction_1',
        taskGroupId: 'task_group_1',
        displayNumber: 1,
        contextAnchorIds: [],
      }],
    }],
    optionSets: [],
  },
};

describe('Reading V2 Homework submit ordered seal & privacy guarantees', () => {
  it('seals Firestore BEFORE RTDB projection, strips integrityReport from RTDB, refreshes timeline expireAt, and stays within <= 25 subrequests', async () => {
    const callOrder: string[] = [];
    let fetchCount = 0;
    let rtdbPatched: Record<string, unknown> | null = null;
    const commits: Array<{ writes: Array<Record<string, unknown>> }> = [];

    const fetchMock: typeof fetch = async (input, init) => {
      fetchCount += 1;
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('system_flags/restore_in_progress.json')) return Response.json(false);
      if (url.includes('users/student-1.json')) return Response.json({ displayName: 'Lan', role: 'student' });
      if (url.includes('reading_v2/material_metadata/read-mat-1.json')) {
        return Response.json({ title: 'Reading Test 1', ownerId: 'teacher-1', durationMinutes: 60 });
      }
      if (url.includes('reading_v2/published_snapshots/read-mat-1/snap-1.json')) {
        return Response.json(snapshotFixture);
      }
      if (url.includes('reading_v2/projections/review/read-mat-1%3Asnap-1.json') || url.includes('reading_v2/projections/review/read-mat-1:snap-1.json')) {
        return Response.json(reviewProjectionFixture);
      }
      if (url.endsWith('/documents/homework_assignments/hw-r1')) {
        return Response.json({
          name: 'projects/demo-luyentap-local/databases/(default)/documents/homework_assignments/hw-r1',
          updateTime: '2026-12-18T00:00:00Z',
          fields: fsFields({
            id: 'hw-r1',
            createdBy: 'teacher-1',
            materialId: 'read-mat-1',
            materialType: 'test',
            materialSkill: 'reading',
            integrityMode: 'monitored',
            target: { type: 'students', studentIds: ['student-1'] },
            scheduling: { availableFrom: 1_000, dueDate: 9_999_999_999_999 },
            config: { maxAttempts: 2, lateSubmissionAllowed: false, timerMinutes: 60 },
            stats: { totalAssigned: 1, started: 1, submitted: 0, lateSubmissions: 0 },
          }),
        });
      }
      if (url.endsWith(':batchGet')) {
        const body = JSON.parse(String(init?.body)) as { documents: string[] };
        return Response.json(body.documents.map((doc) => {
          if (doc.endsWith('/homework_submissions/hw_att_r1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  id: 'hw_att_r1',
                  attemptId: 'hw_att_r1',
                  homeworkId: 'hw-r1',
                  studentId: 'student-1',
                  teacherId: 'teacher-1',
                  status: 'in_progress',
                  projectionState: 'none',
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_reports/hw_att_r1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({
                  attemptId: 'hw_att_r1',
                  homeworkId: 'hw-r1',
                  studentId: 'student-1',
                  teacherId: 'teacher-1',
                  policy: { mode: 'monitored', timed: true, accommodated: false, thresholdVersion: 1 },
                  counters: { blockedPasteCount: 2 },
                  sealed: false,
                }),
              },
            };
          }
          if (doc.endsWith('/homework_integrity_timelines/hw_att_r1')) {
            return {
              found: {
                name: doc,
                updateTime: '2026-12-18T00:01:00Z',
                fields: fsFields({ attemptId: 'hw_att_r1', events: [] }),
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
        rtdbPatched = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({ ok: true });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    };

    const handlers = createReadingV2HomeworkHandlers(fetchMock);
    const res = await handlers.submit({
      request: new Request('https://r2-upload-signer.iamhuwng.workers.dev/api/homework/reading-v2/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryEngine: 'reading-v2',
          projectionId: 'read-mat-1:snap-1',
          materialId: 'read-mat-1',
          sourceSnapshotVersionId: 'snap-1',
          context: { surface: 'homework', homeworkId: 'hw-r1', attemptId: 'hw_att_r1' },
          integrityReport: { tabSwitchCount: 99, leaked: true },
          answers: [{
            interactionId: 'interaction_1',
            taskGroupId: 'task_group_1',
            displayNumber: 1,
            value: 'solar',
          }],
        }),
      }),
      env: {
        FIREBASE_PROJECT_ID: 'demo-luyentap-local',
        LOCAL_EMULATOR_AUTH: 'true',
        FIRESTORE_EMULATOR_URL: 'http://localhost:10305',
        FIREBASE_DB_URL: 'http://localhost:10304',
      },
      uid: 'student-1',
      now: 1_700_000_000_000,
    });

    expect(res.init.status).toBe(200);
    // Strict ordered seal state machine: Firestore terminal seal BEFORE RTDB projection, then projectionState='complete'
    expect(callOrder).toEqual(['firestore_seal', 'rtdb_projection', 'firestore_complete']);
    expect(fetchCount).toBeLessThanOrEqual(25);

    // P0 Leak Fix: RTDB student-readable results & attempts MUST NOT contain integrityReport!
    expect(rtdbPatched).toBeTruthy();
    const resultEntry = Object.entries(rtdbPatched!).find(([k]) => k.startsWith('test_results/reading_hw_'));
    expect(resultEntry).toBeDefined();
    expect((resultEntry![1] as Record<string, unknown>).integrityReport).toBeUndefined();
    const attemptEntry = Object.entries(rtdbPatched!).find(([k]) => k.startsWith('reading_v2/attempts/hw_att_r1'));
    expect(attemptEntry).toBeDefined();
    expect((attemptEntry![1] as Record<string, unknown>).integrityReport).toBeUndefined();
    expect(Object.keys(rtdbPatched!).some((k) => k.startsWith('result_notification_authority/'))).toBe(false);

    // Firestore terminal commit includes score, percentage, projectionState, sealed report, refreshed timeline expireAt, non-CAS stats transform, and 7-field proof
    const sealWrites = commits[0].writes;
    const subWrite = sealWrites.find((w) => String((w.update as Record<string, unknown>)?.name ?? '').includes('/homework_submissions/hw_att_r1'));
    const subFields = (subWrite?.update as { fields: Record<string, unknown> }).fields;
    expect(subFields.projectionState).toEqual({ stringValue: 'pending' });
    expect(subFields.score).toEqual({ integerValue: '1' });
    expect(subFields.percentage).toEqual({ integerValue: '100' });
    const reportWrite = sealWrites.find((w) => String((w.update as Record<string, unknown>)?.name ?? '').includes('/homework_integrity_reports/hw_att_r1'));
    expect((reportWrite?.update as { fields: Record<string, any> }).fields.sealed).toEqual({ booleanValue: true });
    expect((reportWrite?.update as { fields: Record<string, any> }).fields.summary.mapValue.fields.level).toEqual({ stringValue: 'High' });
    const timelineWrite = sealWrites.find((w) => String((w.update as Record<string, unknown>)?.name ?? '').includes('/homework_integrity_timelines/hw_att_r1'));
    expect((timelineWrite?.update as { fields: Record<string, any> }).fields.expireAt.timestampValue).toBeDefined();
    const transformWrite = sealWrites.find((w) => Boolean(w.transform));
    expect(transformWrite?.currentDocument).toBeUndefined();
  });
});

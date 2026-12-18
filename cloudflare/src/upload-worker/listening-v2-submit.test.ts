import { describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../../src/services/listening-v2/fixtures/listeningV2CanonicalFixtures.ts';
import { extractListeningV2PartPackage } from '../../../src/services/listening-v2/listeningV2PartPackages.service.ts';
import { createListeningSubmitWorkerHandlers } from './listening-submit.ts';
import {
  createDefaultListeningV2SubmitRepository,
  createListeningV2SubmitWorkerHandlers,
  type ListeningV2SubmitRepository,
} from './listening-v2-submit.ts';

function stripOptionalParens(value: string): string {
  return value.replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
}

function buildPerfectAnswersFromDoc(
  doc: ReturnType<typeof createCanonical40QuestionListeningV2Document>,
): Record<string, string | string[]> {
  const answers: Record<string, string | string[]> = {};
  for (const [id, interaction] of Object.entries(doc.interactions)) {
    const rule = interaction.scoringRule;
    if (rule.acceptedAnswerGroups && rule.acceptedAnswerGroups.length > 0) {
      answers[id] = rule.acceptedAnswerGroups.map((group) => stripOptionalParens(group[0]!));
    } else if (rule.acceptedAnswers && rule.acceptedAnswers.length > 0) {
      const group = doc.taskGroups[interaction.taskGroupId];
      if (group?.taskType === 'multiple-select') {
        answers[id] = [...rule.acceptedAnswers];
      } else {
        answers[id] = stripOptionalParens(rule.acceptedAnswers[0]!);
      }
    }
  }
  return answers;
}

function createFakeRepo(seed: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(seed));
  const completeHomework = vi.fn().mockResolvedValue(undefined);

  const repository: ListeningV2SubmitRepository = {
    async read(path: string) {
      return data.has(path) ? structuredClone(data.get(path)) : null;
    },
    async readWithEtag(path: string) {
      return {
        data: data.has(path) ? structuredClone(data.get(path)) : null,
        etag: data.has(path) ? 'etag-1' : 'null_etag',
      };
    },
    async createIfUnchanged(path: string, value: unknown) {
      if (data.has(path)) return false;
      data.set(path, structuredClone(value));
      return true;
    },
    async update(updates: Record<string, unknown>) {
      for (const [k, v] of Object.entries(updates)) {
        data.set(k, structuredClone(v));
      }
    },
    completeHomework,
  };

  return { data, repository, completeHomework };
}

function jsonRequest(body: Record<string, unknown>): Request {
  return new Request('https://worker.example.com/api/listening-v2/submit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-token',
    },
    body: JSON.stringify(body),
  });
}

describe('listening-v2-submit Cloudflare Worker handler', () => {
  const doc = createCanonical40QuestionListeningV2Document();
  const perfectAnswers = buildPerfectAnswersFromDoc(doc);

  it.each(['self_study', 'course_material'])('grades the pinned Listening Part in %s out of 10', async (mode) => {
    const testId = 'master_part_part-3';
    const versionId = `${testId}_v1`;
    const latestVersionId = mode === 'course_material' ? `${testId}_v2` : versionId;
    const document = extractListeningV2PartPackage(doc, doc.parts[2], testId);
    const ownerId = 'teacher-1';
    const { repository, data } = createFakeRepo({
      'users/student-1': { role: 'student' },
      [`listening_v2/versions/${versionId}`]: { testId, ownerId, versionId, document },
      [`listening_v2/material_metadata/${testId}`]: {
        testId, ownerId, latestVersionId, state: 'published', visibility: mode === 'self_study' ? 'public' : 'private',
      },
      'courses/course-1': { ownerId }, 'course_modules/module-1': { courseId: 'course-1' },
      course_enrollments: { e: { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 } },
      course_materials: { m: { courseId: 'course-1', moduleId: 'module-1', materialId: testId,
        materialKind: 'listening-v2-part', snapshotVersionId: versionId } },
    });
    const { submit } = createListeningV2SubmitWorkerHandlers({ repository });
    const response = await submit({
      request: jsonRequest({ mode, testId, versionId, operationId: 'part-attempt-1', timeElapsed: 90,
        answers: buildPerfectAnswersFromDoc(document),
        ...(mode === 'course_material' ? { courseId: 'course-1', moduleId: 'module-1' } : {}),
      }), env: {}, uid: 'student-1', now: () => 1_700_000_000_000,
    });
    expect(response.init.status).toBe(200);
    expect(response.body).toMatchObject({ totalScore: 10, maxScore: 10, percentage: 100 });
    expect(response.body.bandScore).toBeNull();
    expect(response.body.reviewPayload?.parts).toHaveLength(1);
    const savedRecord = data.get(`test_results/${response.body.resultId}`) as {
      deliveryEngine?: string;
      questionResults?: Array<{ questionNumber: number; score: number; maxScore: number }>;
    };
    expect(savedRecord).toMatchObject({ deliveryEngine: 'listening-v2' });
    expect(savedRecord.questionResults).toHaveLength(10);
    expect(savedRecord.questionResults?.reduce((sum, qr) => sum + qr.score, 0)).toBe(10);
  });

  it('starts assigned Listening V2 homework when RTDB omits an empty audio asset list', async () => {
    const now = 1_700_000_000_000;
    const { repository } = createFakeRepo({
      'users/student-1': { role: 'student', displayName: 'Alice' },
      'tests/test-1': { engine: 'listening-v2', ownerId: 'teacher-1' },
      'listening_v2/versions/test-1_v1': {
        testId: 'test-1',
        versionId: 'test-1_v1',
        ownerId: 'teacher-1',
        document: doc,
      },
      'listening_v2/material_metadata/test-1': { state: 'published' },
      'homework_test_access/test-1/student-1/homework-1': {
        contentKind: 'ielts_listening',
        versionId: 'test-1_v1',
        teacherId: 'teacher-1',
        createdAt: now - 1000,
      },
    });
    const createHomeworkAttempt = vi.fn().mockResolvedValue(true);
    const handlers = createListeningSubmitWorkerHandlers({
      repository: () => ({
        ...repository,
        readHomework: async () => ({
          updateTime: new Date(now).toISOString(),
          data: {
            id: 'homework-1',
            createdBy: 'teacher-1',
            createdAt: now - 1000,
            materialId: 'test-1',
            materialType: 'test',
            materialSkill: 'listening',
            status: 'active',
            archived: false,
            contentRef: {
              contentKind: 'ielts_listening', contentId: 'test-1',
              version: 'test-1_v1', source: 'listening-v2',
            },
            scheduling: { availableFrom: now - 1000, dueDate: now + 1000 },
            target: { type: 'students', studentIds: ['student-1'] },
          },
        }),
        readHomeworkAttempts: async () => [],
        createHomeworkAttempt,
        completeHomework: vi.fn().mockResolvedValue(undefined),
      }),
    });

    const response = await handlers.homeworkStart({
      request: jsonRequest({ homeworkId: 'homework-1', operationId: 'start-1' }),
      uid: 'student-1',
      now: () => now,
      env: {},
    });

    expect(response.body).toMatchObject({
      submission: { studentId: 'student-1', status: 'in_progress', listeningVersionId: 'test-1_v1' },
    });
    expect(createHomeworkAttempt).toHaveBeenCalledTimes(1);
  });

  it('fails closed with 400 when mode === "live" is sent', async () => {
    const { repository } = createFakeRepo({
      'users/student-1': { role: 'student', displayName: 'Alice' },
    });
    const handlers = createListeningV2SubmitWorkerHandlers({ repository });

    const res = await handlers.submit({
      request: jsonRequest({
        mode: 'live',
        testId: 'test-1',
        versionId: 'v1',
        operationId: 'op-live',
        answers: {},
      }),
      env: {},
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });

    expect(res.init.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error: 'listening_v2_live_not_supported' });
  });

  it('grades 40/40 (Band 9.0) in self_study mode, sanitizes integrity keys, and is idempotent by operationId', async () => {
    const { repository, data } = createFakeRepo({
      'users/student-1': { role: 'student', displayName: 'Alice' },
      'listening_v2/versions/test-1_v1': {
        versionId: 'test-1_v1',
        versionNumber: 1,
        testId: 'test-1',
        ownerId: 'teacher-1',
        publishedAt: 1_699_000_000_000,
        document: doc,
      },
      'listening_v2/material_metadata/test-1': {
        engine: 'listening-v2',
        testId: 'test-1',
        ownerId: 'teacher-1',
        visibility: 'public',
        state: 'published',
        latestVersionId: 'test-1_v1',
      },
    });
    const handlers = createListeningV2SubmitWorkerHandlers({ repository });

    const reqPayload = {
      mode: 'self_study',
      testId: 'test-1',
      versionId: 'test-1_v1',
      operationId: 'op-solo-1',
      answers: perfectAnswers,
      timeElapsed: 1450,
      integrity: { 'bad.key/with$chars': 2, nested: { 'a#b[0]': true } },
    };

    const res1 = await handlers.submit({
      request: jsonRequest(reqPayload),
      env: {},
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });

    expect(res1.init.status).toBe(200);
    expect(res1.body.ok).toBe(true);
    expect(res1.body.totalScore).toBe(40);
    expect(res1.body.maxScore).toBe(40);
    expect(res1.body.percentage).toBe(100);
    expect(res1.body.bandScore).toBe(9.0);
    expect((res1.body.reviewPayload as any).parts).toHaveLength(4);

    // Persisted canonical result has deliveryEngine='listening-v2' & sanitized integrity keys
    const stored = data.get(`test_results/${res1.body.resultId}`) as Record<string, any>;
    expect(stored.deliveryEngine).toBe('listening-v2');
    expect(stored.ieltsData.passageResults).toHaveLength(4);
    expect(stored.listeningIntegrity).toEqual({
      bad_key_with_chars: 2,
      nested: { a_b_0_: true },
    });

    // Second call with same operationId returns identical resultId idempotently
    const res2 = await handlers.submit({
      request: jsonRequest(reqPayload),
      env: {},
      uid: 'student-1',
      now: () => 1_700_000_005_000,
    });
    expect(res2.body.resultId).toBe(res1.body.resultId);
  });

  it('instantiates createDefaultListeningV2SubmitRepository with mocked fetch and commits real Firestore homework completion', async () => {
    const fetchCalls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const bodyStr = typeof init?.body === 'string' ? init.body : undefined;
      fetchCalls.push({ url, method, body: bodyStr });

      if (url.includes('/documents/homework_submissions/sub-1')) {
        return new Response(
          JSON.stringify({
            updateTime: '2026-12-03T00:00:00Z',
            fields: {
              studentId: { stringValue: 'student-1' },
              homeworkId: { stringValue: 'hw-1' },
              teacherId: { stringValue: 'teacher-1' },
              listeningVersionId: { stringValue: 'test-1_v1' },
              status: { stringValue: 'in_progress' },
              attemptNumber: { integerValue: '2' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/documents/homework_assignments/hw-1')) {
        return new Response(
          JSON.stringify({
            updateTime: '2026-12-03T00:00:00Z',
            fields: {
              createdBy: { stringValue: 'teacher-1' },
              materialId: { stringValue: 'test-1' },
              stats: {
                mapValue: {
                  fields: {
                    totalAssigned: { integerValue: '10' },
                    submitted: { integerValue: '3' },
                    lateSubmissions: { integerValue: '0' },
                  },
                },
              },
              scheduling: {
                mapValue: {
                  fields: {
                    dueDate: { integerValue: String(1_800_000_000_000) },
                  },
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('homework_integrity_reports/sub-1')) {
        return new Response(
          JSON.stringify({
            name: 'projects/demo-project/databases/(default)/documents/homework_integrity_reports/sub-1',
            updateTime: '2026-01-01T00:00:00Z',
            fields: {
              attemptId: { stringValue: 'sub-1' },
              homeworkId: { stringValue: 'hw-1' },
              studentId: { stringValue: 'student-1' },
              teacherId: { stringValue: 'teacher-1' },
              policy: { mapValue: { fields: { mode: { stringValue: 'monitored' }, timed: { booleanValue: true } } } },
              counters: { mapValue: { fields: { blockedPasteCount: { integerValue: '1' } } } },
              sealed: { booleanValue: false },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('homework_integrity_timelines/sub-1')) {
        return new Response(
          JSON.stringify({
            name: 'projects/demo-project/databases/(default)/documents/homework_integrity_timelines/sub-1',
            updateTime: '2026-01-01T00:00:00Z',
            fields: {
              attemptId: { stringValue: 'sub-1' },
              events: { arrayValue: { values: [] } },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('homework_assignment_student_stats/')) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (url.includes(':commit')) {
        return new Response(JSON.stringify({ writeResults: [{}, {}] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('.json')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', ETag: 'null_etag' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const env = {
      FIREBASE_PROJECT_ID: 'demo-project',
      FIREBASE_DB_URL: 'https://demo-project.firebaseio.com',
      FIREBASE_ADMIN_ACCESS_TOKEN: 'mock-admin-token',
    } as any;

    const repo = createDefaultListeningV2SubmitRepository(
      env,
      mockFetch,
      async () => 'mock-admin-token',
    );

    // Exercise real FirebaseRtdbRestClient methods (readWithEtag + createIfUnchanged + update)
    const etagRes = await repo.readWithEtag('test_results/r1');
    expect(etagRes.etag).toBe('null_etag');
    const created = await repo.createIfUnchanged('test_results/r1', { ok: true }, 'null_etag');
    expect(created).toBe(true);
    await repo.update({
      'test_results_by_student/student-1/r1': { resultId: 'r1' },
      'teacher_result_keys/teacher-1/r1': true,
    });

    // Exercise real Firestore REST completeHomework commit
    await repo.completeHomework({
      request: {
        mode: 'homework',
        testId: 'test-1',
        versionId: 'test-1_v1',
        operationId: 'op-hw-1',
        homeworkId: 'hw-1',
        submissionId: 'sub-1',
      },
      result: {
        resultId: 'r1',
        studentId: 'student-1',
        teacherId: 'teacher-1',
        totalScore: 36,
        maxScore: 40,
        percentage: 90,
        bandScore: 8.0,
        submittedAt: 1_700_000_000_000,
        timeElapsed: 1200,
      },
      homework: {},
    });

    const commitCall = fetchCalls.find((c) => c.url.includes(':commit'));
    expect(commitCall).toBeDefined();
    expect(commitCall!.method).toBe('POST');
    const commitBody = JSON.parse(commitCall!.body!);
    expect(commitBody.writes).toHaveLength(6);
    expect(commitBody.writes[0].update.fields.status.stringValue).toBe('submitted');
    expect(commitBody.writes[0].update.fields.totalScore.integerValue).toBe('36');
    expect(commitBody.writes[0].update.fields.integrity).toBeUndefined();
    expect(commitBody.writes[0].update.fields.attemptsNullified).toBeUndefined();
    const reportSeal = commitBody.writes.find((w: any) => w.update?.name?.includes('homework_integrity_reports/sub-1'));
    expect(reportSeal.update.fields.sealed.booleanValue).toBe(true);
    expect(reportSeal.update.fields.summary.mapValue.fields.level.stringValue).toBe('Notice');
    const timelineSeal = commitBody.writes.find((w: any) => w.update?.name?.includes('homework_integrity_timelines/sub-1'));
    expect(timelineSeal.update.fields.expireAt.timestampValue).toBeDefined();
    const statsTransform = commitBody.writes.find((w: any) => Boolean(w.transform));
    expect(statsTransform.transform.fieldTransforms).toEqual([{ fieldPath: 'stats.submitted', increment: { integerValue: '1' } }]);
    const proofWrite = commitBody.writes.find((w: any) => w.update?.name?.includes('homework_notification_proofs/sub-1'));
    expect(Object.keys(proofWrite.update.fields).sort()).toEqual([
      'actorUid', 'eventId', 'homeworkId', 'kind', 'occurredAt', 'resultId', 'studentId',
    ]);
  });

  it('submits pinned class homework for an enrolled student', async () => {
    const { repository, data, completeHomework } = createFakeRepo({
      'users/student-1': { role: 'student', displayName: 'Alice' },
      'users/student-2': { role: 'student', displayName: 'Bob' },
      'classes/class-1': {
        createdBy: 'teacher-1',
        status: 'active',
        students: { 'student-1': { uid: 'student-1', status: 'active' } },
      },
      'homework_test_access/test-1/student-1/hw-direct': {
        contentKind: 'ielts_listening',
        versionId: 'test-1_v1',
        teacherId: 'teacher-1',
        createdAt: 1_699_000_000_000,
      },
      'listening_v2/versions/test-1_v1': {
        versionId: 'test-1_v1',
        versionNumber: 1,
        testId: 'test-1',
        ownerId: 'teacher-1',
        publishedAt: 1_699_000_000_000,
        document: doc,
      },
    });
    const handlers = createListeningV2SubmitWorkerHandlers({ repository });

    const hwDocs: Record<string, unknown> = {
      'homework_assignments/hw-direct': {
        id: 'hw-direct',
        title: 'Class Homework',
        createdBy: 'teacher-1',
        createdAt: 1_699_000_000_000,
        materialId: 'test-1',
        materialType: 'test',
        materialSkill: 'listening',
        status: 'active',
        archived: false,
        contentRef: {
          contentKind: 'ielts_listening', contentId: 'test-1', source: 'listening-v2', version: 'test-1_v1',
        },
        target: { type: 'class', classId: 'class-1' },
        scheduling: { availableFrom: 1_699_000_000_000, dueDate: 1_800_000_000_000 },
      },
      'homework_submissions/sub-direct': {
        id: 'sub-direct',
        homeworkId: 'hw-direct',
        studentId: 'student-1',
        teacherId: 'teacher-1',
        listeningVersionId: 'test-1_v1',
        status: 'in_progress',
        attemptNumber: 1,
      },
      'homework_submissions/sub-outsider': {
        id: 'sub-outsider',
        homeworkId: 'hw-direct',
        studentId: 'student-2',
        teacherId: 'teacher-1',
        status: 'in_progress',
        attemptNumber: 1,
      },
    };
    const env = {
      readListeningHomeworkDocument: async (path: string) => hwDocs[path] ?? null,
    } as any;

    const okRes = await handlers.submit({
      request: jsonRequest({
        mode: 'homework',
        testId: 'test-1',
        versionId: 'test-1_v1',
        homeworkId: 'hw-direct',
        submissionId: 'sub-direct',
        operationId: 'op-hw-direct',
        answers: perfectAnswers,
      }),
      env,
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });

    expect(okRes.init.status).toBe(200);
    expect(okRes.body.totalScore).toBe(40);
    expect(completeHomework).toHaveBeenCalledTimes(1);
    expect(data.get(`result_notification_authority/${okRes.body.resultId}`)).toMatchObject({
      contextType: 'homework',
      homeworkId: 'hw-direct',
      homeworkSubmissionId: 'sub-direct',
      ownerTeacherId: 'teacher-1',
    });

    const outsiderRes = await handlers.submit({
      request: jsonRequest({
        mode: 'homework',
        testId: 'test-1',
        versionId: 'test-1_v1',
        homeworkId: 'hw-direct',
        submissionId: 'sub-outsider',
        operationId: 'op-hw-outsider',
        answers: perfectAnswers,
      }),
      env,
      uid: 'student-2',
      now: () => 1_700_000_000_000,
    });
    expect(outsiderRes.init.status).toBe(403);
    expect(outsiderRes.body).toEqual({ ok: false, error: 'delivery_not_authorized' });
  });

  it('requires valid homework_test_access grant for Worker-created LisV2 homework assignments', async () => {
    const { repository, data } = createFakeRepo({
      'users/student-1': { role: 'student', displayName: 'Alice' },
      'listening_v2/versions/test-1_v1': {
        versionId: 'test-1_v1',
        versionNumber: 1,
        testId: 'test-1',
        ownerId: 'teacher-1',
        publishedAt: 1_699_000_000_000,
        document: doc,
      },
    });
    const handlers = createListeningV2SubmitWorkerHandlers({ repository });

    const hwDocs: Record<string, unknown> = {
      'homework_assignments/hw-worker': {
        id: 'hw-worker',
        title: 'Worker Homework',
        createdBy: 'teacher-1',
        createdAt: 1_699_000_000_000,
        materialId: 'test-1',
        materialType: 'test',
        materialSkill: 'listening',
        status: 'active',
        archived: false,
        contentRef: {
          contentKind: 'ielts_listening', contentId: 'test-1', source: 'listening-v2', version: 'test-1_v1',
        },
        target: { type: 'students', studentIds: ['student-1'] },
        scheduling: { availableFrom: 1_699_000_000_000, dueDate: 1_800_000_000_000 },
      },
      'homework_submissions/sub-worker': {
        id: 'sub-worker',
        homeworkId: 'hw-worker',
        studentId: 'student-1',
        teacherId: 'teacher-1',
        listeningVersionId: 'test-1_v1',
        status: 'in_progress',
        attemptNumber: 1,
      },
    };
    const env = {
      readListeningHomeworkDocument: async (path: string) => hwDocs[path] ?? null,
    } as any;

    const denied = await handlers.submit({
      request: jsonRequest({
        mode: 'homework',
        testId: 'test-1',
        versionId: 'test-1_v1',
        homeworkId: 'hw-worker',
        submissionId: 'sub-worker',
        operationId: 'op-hw-worker-1',
        answers: perfectAnswers,
      }),
      env,
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });
    expect(denied.init.status).toBe(403);
    expect(denied.body).toEqual({ ok: false, error: 'delivery_not_authorized' });

    data.set('homework_test_access/test-1/student-1/hw-worker', {
      contentKind: 'ielts_listening',
      versionId: 'test-1_v1',
      teacherId: 'teacher-1',
      createdAt: 1_699_000_000_000,
    });

    const allowed = await handlers.submit({
      request: jsonRequest({
        mode: 'homework',
        testId: 'test-1',
        versionId: 'test-1_v1',
        homeworkId: 'hw-worker',
        submissionId: 'sub-worker',
        operationId: 'op-hw-worker-2',
        answers: perfectAnswers,
      }),
      env,
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });
    expect(allowed.init.status).toBe(200);
    expect(allowed.body.totalScore).toBe(40);
  });

  it('allows unstarted Homework start and pinned Course submit on an archived Part while keeping self_study 403', async () => {
    const canonicalDoc = createCanonical40QuestionListeningV2Document();
    const partTestId = 'test-1_part_part-1';
    const partVersionId = `${partTestId}_v1`;
    const partDoc = extractListeningV2PartPackage(canonicalDoc, canonicalDoc.parts[0], partTestId);
    const { repository, data } = createFakeRepo({
      'users/student-1': { role: 'student', name: 'Alex', status: 'active' },
      [`listening_v2/versions/${partVersionId}`]: {
        versionId: partVersionId,
        versionNumber: 1,
        testId: partTestId,
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        document: partDoc,
      },
      [`listening_v2/material_metadata/${partTestId}`]: {
        testId: partTestId,
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        visibility: 'private',
        state: 'archived',
        latestVersionId: partVersionId,
      },
      'courses/course-1': { ownerId: 'teacher-1' },
      'course_modules/module-1': { courseId: 'course-1' },
      course_enrollments: { e1: { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 } },
      course_materials: {
        m1: {
          materialId: partTestId,
          materialKind: 'listening-v2-part',
          courseId: 'course-1',
          moduleId: 'module-1',
          snapshotVersionId: partVersionId,
        },
      },
      [`homework_test_access/${partTestId}/student-1/hw-arch`]: {
        contentKind: 'ielts_listening',
        versionId: partVersionId,
        teacherId: 'teacher-1',
        createdAt: 1_699_000_000_000,
      },
    });
    const handlers = createListeningV2SubmitWorkerHandlers({ repository });

    // self_study on archived Part -> 403
    const soloRes = await handlers.submit({
      request: jsonRequest({
        mode: 'self_study',
        testId: partTestId,
        versionId: partVersionId,
        operationId: 'op-arch-solo',
        answers: {},
      }),
      env: {},
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });
    expect(soloRes.init.status).toBe(403);

    // course_material on pinned archived Part -> 200
    const courseRes = await handlers.submit({
      request: jsonRequest({
        mode: 'course_material',
        testId: partTestId,
        versionId: partVersionId,
        courseId: 'course-1',
        moduleId: 'module-1',
        operationId: 'op-arch-course',
        answers: {},
      }),
      env: {},
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });
    expect(courseRes.init.status).toBe(200);
    expect(courseRes.body.maxScore).toBe(10);

    // Unstarted Homework start on pinned archived Part -> 200
    const hwAssignment = {
      id: 'hw-arch',
      status: 'active',
      archived: false,
      createdBy: 'teacher-1',
      createdAt: 1_699_000_000_000,
      materialId: partTestId,
      materialType: 'test',
      materialSkill: 'listening',
      target: { type: 'students', studentIds: ['student-1'] },
      contentRef: { source: 'listening-v2', contentKind: 'ielts_listening', contentId: partTestId, version: partVersionId },
      scheduling: { availableFrom: 1_699_000_000_000, dueDate: 1_800_000_000_000, allowLateSubmission: true },
      config: { maxAttempts: 2 },
    };
    const createHomeworkAttempt = vi.fn().mockResolvedValue(true);
    const startHandlers = createListeningSubmitWorkerHandlers({
      repository: () => ({
        read: (path: string, query?: unknown) => repository.read(path, query as any),
        readWithEtag: (path: string) => repository.readWithEtag(path),
        putIfMatch: (path: string, value: unknown, etag: string) => repository.putIfMatch(path, value, etag),
        patch: (updates: Record<string, unknown>) => repository.patch(updates),
        readHomework: async () => ({ id: 'hw-arch', updateTime: '2026-12-03T00:00:00Z', data: hwAssignment }),
        readHomeworkAttempts: async () => [],
        createHomeworkAttempt,
        completeHomework: async () => undefined,
      }) as any,
    });
    const started = await startHandlers.homeworkStart({
      request: jsonRequest({ homeworkId: 'hw-arch', operationId: 'op-arch-start' }),
      env: {},
      uid: 'student-1',
      now: () => 1_700_000_000_000,
    });
    expect(started.body).toMatchObject({
      submission: { studentId: 'student-1', status: 'in_progress', listeningVersionId: partVersionId },
    });
    expect(createHomeworkAttempt).toHaveBeenCalledTimes(1);
    expect(data.size).toBeGreaterThan(0);
  });
});

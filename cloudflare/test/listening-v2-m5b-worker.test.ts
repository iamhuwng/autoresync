import { describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../src/services/listening-v2/fixtures/listeningV2CanonicalFixtures.ts';
import { buildListeningV2StudentProjection } from '../../src/services/listening-v2/listeningV2Projection.service.ts';
import { readListeningCourseAccess } from '../src/upload-worker/listening-course-access.ts';
import {
  COURSE_SESSION_RELOAD_CODE,
  startListeningV2CourseAttempt,
} from '../src/upload-worker/listening-v2-course-start.ts';
import { deliverListeningV2 } from '../src/upload-worker/listening-v2-delivery.ts';
import { createListeningV2SubmitWorkerHandlers } from '../src/upload-worker/listening-v2-submit.ts';
import type { ListeningV2SubmitRepository } from '../src/upload-worker/listening-v2-submit-contract.ts';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function createInMemoryRtdb(initial: Record<string, unknown>) {
  const tree: Record<string, unknown> = clone(initial);

  const getPath = (path: string): unknown => {
    const parts = path.split('/').filter(Boolean);
    let cur: any = tree;
    for (const part of parts) {
      if (!cur || typeof cur !== 'object') return null;
      cur = cur[part];
    }
    return cur === undefined ? null : clone(cur);
  };

  const setPath = (path: string, value: unknown): void => {
    const parts = path.split('/').filter(Boolean);
    let cur: any = tree;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (!cur[part] || typeof cur[part] !== 'object') cur[part] = {};
      cur = cur[part];
    }
    const leaf = parts[parts.length - 1];
    if (value === null || value === undefined) {
      delete cur[leaf];
    } else {
      cur[leaf] = clone(value);
    }
  };

  const read = async (path: string, query?: { orderBy?: string; equalTo?: unknown }) => {
    const raw = getPath(path);
    if (!query || !raw || typeof raw !== 'object') return raw;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
      if (v && typeof v === 'object' && v[query.orderBy!] === query.equalTo) {
        out[k] = v;
      }
    }
    return out;
  };

  const applyUpdates = (updates: Readonly<Record<string, unknown>>) => {
    for (const [path, value] of Object.entries(updates)) {
      setPath(path, value);
    }
  };

  return { tree, getPath, setPath, read, applyUpdates };
}

function buildSeed(overrides?: {
  placement?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  versionOverrides?: Record<string, unknown>;
}) {
  const doc = createCanonical40QuestionListeningV2Document();
  const v1Projection = buildListeningV2StudentProjection(doc, {
    testId: 'lisv2_master_1',
    versionId: 'v1',
    materialKind: 'listening-v2-full-test',
  });
  const v2Projection = buildListeningV2StudentProjection(doc, {
    testId: 'lisv2_master_1',
    versionId: 'v2',
    materialKind: 'listening-v2-full-test',
  });
  return {
    users: {
      'student-1': { role: 'student', displayName: 'Student One' },
    },
    courses: {
      'course-1': { ownerId: 'teacher-1', name: 'IELTS Course 1' },
    },
    course_modules: {
      'mod-1': { courseId: 'course-1', name: 'Module 1' },
    },
    course_enrollments: {
      'enr-1': { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 },
    },
    course_materials: {
      'pl-1': overrides?.placement ?? {
        id: 'pl-1',
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        materialKind: 'listening-v2-full-test',
        snapshotVersionId: 'v1',
        titleSnapshot: 'Master 1',
        placementPinRuleVersion: 2,
        publicAudioEligible: false,
        isCopy: false,
      },
    },
    listening_v2: {
      material_metadata: {
        lisv2_master_1: overrides?.metadata ?? {
          engine: 'listening-v2',
          testId: 'lisv2_master_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          state: 'published',
          visibility: 'private',
          latestVersionId: 'v1',
          latestVersionNumber: 1,
        },
      },
      versions: {
        v1: {
          versionId: 'v1',
          versionNumber: 1,
          testId: 'lisv2_master_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          publishedVisibility: 'private',
          publishedAt: 1000,
          document: doc,
          ...(overrides?.versionOverrides ?? {}),
        },
        v2: {
          versionId: 'v2',
          versionNumber: 2,
          testId: 'lisv2_master_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          publishedVisibility: 'private',
          publishedAt: 2000,
          document: doc,
        },
      },
      projections: {
        student_safe: {
          v1: v1Projection,
          v2: v2Projection,
        },
      },
    },
  };
}

function jsonReq(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('Listening V2 M5B Worker Cutover & Concurrency Scenarios', () => {
  it('(b) validates exact placementId and restricts archived/privatized exemption to validated pinned placements only', async () => {
    const db = createInMemoryRtdb({
      courses: { 'course-1': { ownerId: 'teacher-1' } },
      course_modules: { 'mod-1': { courseId: 'course-1' } },
      course_enrollments: { e1: { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 } },
      course_materials: {
        'pl-legacy-unvalidated': {
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          snapshotVersionId: 'v1',
        },
        'pl-validated-m5': {
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          materialKind: 'listening-v2-full-test',
          snapshotVersionId: 'v1',
          placementPinRuleVersion: 2,
          publicAudioEligible: false,
        },
      },
      listening_v2: {
        material_metadata: {
          lisv2_master_1: {
            engine: 'listening-v2',
            ownerId: 'teacher-1',
            materialKind: 'listening-v2-full-test',
            state: 'archived',
            visibility: 'private',
            latestVersionId: 'v1',
          },
        },
      },
    });

    const unvalidated = await readListeningCourseAccess(
      db.read,
      { testId: 'lisv2_master_1', versionId: 'v1', courseId: 'course-1', moduleId: 'mod-1', placementId: 'pl-legacy-unvalidated' },
      'student-1',
      'teacher-1',
      5000,
      { listeningV2: true },
    );
    expect(unvalidated).toBeNull();

    const validated = await readListeningCourseAccess(
      db.read,
      { testId: 'lisv2_master_1', versionId: 'v1', courseId: 'course-1', moduleId: 'mod-1', placementId: 'pl-validated-m5' },
      'student-1',
      'teacher-1',
      5000,
      { listeningV2: true },
    );
    expect(validated?.placement?.placementPinRuleVersion).toBe(2);
  });

  it('rejects conditional Course start under all 3 restore_in_progress shapes and ignores untrusted legacy publicAudioEligible', async () => {
    for (const shape of [true, { active: true }, { inProgress: true }]) {
      const db = createInMemoryRtdb({
        ...buildSeed(),
        system_flags: { restore_in_progress: shape },
      });
      const res = await startListeningV2CourseAttempt({
        request: jsonReq('https://worker.test/api/listening-v2/course-start', {
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          placementId: 'pl-1',
        }),
        env: {},
        uid: 'student-1',
        now: () => 5000,
        deps: { read: db.read, commitStart: async (i) => db.applyUpdates(i.updates) },
      });
      expect(res.init.status).toBe(503);
      expect(res.body.error).toBe('restore_in_progress');
    }

    // Legacy row with untrusted publicAudioEligible: true on a private material -> pin MUST record false
    const legacyDb = createInMemoryRtdb(
      buildSeed({
        placement: {
          id: 'pl-1',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_master_1',
          publicAudioEligible: true,
        },
      }),
    );
    const legacyRes = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: legacyDb.read,
        createAttemptId: () => 'att-legacy-1',
        commitStart: async (i) => legacyDb.applyUpdates(i.updates),
      },
    });
    expect(legacyRes.init.status).toBe(200);
    const pin = legacyDb.getPath('listening_v2/course_attempt_pins/pl-1/student-1/att-legacy-1') as Record<string, unknown>;
    expect(pin.publicAudioEligible).toBe(false);
  });

  it('(c) enforces M4 submit vs M5 attach mutual exclusion on course_draft_claims', async () => {
    const db = createInMemoryRtdb(buildSeed());
    // M4 submit wins first
    db.setPath('listening_v2/course_draft_claims/pl-1/student-1/sub-race', {
      kind: 'm4_submitted',
      resultId: 'res-m4',
      versionId: 'v1',
      submittedAt: 4000,
    });

    const m5AfterM4 = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-race',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: db.read,
        createAttemptId: () => 'att-after-m4',
        commitStart: async (i) => db.applyUpdates(i.updates),
      },
    });
    expect(m5AfterM4.init.status).toBe(200);
    expect(m5AfterM4.body.m4DraftAttachAllowed).toBe(false);
    expect(m5AfterM4.body.supersededDraftVersion).toBe(false);

    // M5 wins first -> racing M4 submit receives 409 reload required
    const db2 = createInMemoryRtdb(buildSeed());
    await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-race-2',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: db2.read,
        createAttemptId: () => 'att-winner',
        commitStart: async (i) => db2.applyUpdates(i.updates),
      },
    });
    const repo: ListeningV2SubmitRepository = {
      read: db2.read,
      readWithEtag: async (p) => ({ data: db2.getPath(p), etag: 'etag-1' }),
      createIfUnchanged: async () => true,
      update: async (u) => db2.applyUpdates(u),
      commitCourseM4Submit: async () => {
        throw new Error('rule_rejected_existing_claim');
      },
      completeHomework: async () => undefined,
    };
    const handlers = createListeningV2SubmitWorkerHandlers({ repository: repo });
    const m4Res = await handlers.submit({
      request: jsonReq('https://worker.test/api/listening-v2/submit', {
        mode: 'course_material',
        testId: 'lisv2_master_1',
        versionId: 'v1',
        operationId: 'sub-race-2',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        answers: {},
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'disabled' },
      uid: 'student-1',
      now: () => 5100,
    });
    expect(m4Res.init.status).toBe(409);
    expect(m4Res.body.error).toBe(COURSE_SESSION_RELOAD_CODE);
  });

  it('(d) & (i) concurrent M5 starts & dropped start response retry reuse winning in_progress pin with m4DraftAttachAllowed: true', async () => {
    const db = createInMemoryRtdb(buildSeed());
    let commitCount = 0;
    const resLoser = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-m4-1',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: db.read,
        createAttemptId: () => 'att-loser',
        commitStart: async () => {
          commitCount += 1;
          // Simulate winning concurrent M5 start committing first
          db.setPath('listening_v2/course_active_attempts/pl-1/student-1', {
            attemptId: 'att-winner',
            versionId: 'v1',
            courseId: 'course-1',
            moduleId: 'mod-1',
            materialId: 'lisv2_master_1',
          });
          db.setPath('listening_v2/course_attempt_pins/pl-1/student-1/att-winner', {
            attemptId: 'att-winner',
            versionId: 'v1',
            placementId: 'pl-1',
            courseId: 'course-1',
            moduleId: 'mod-1',
            materialId: 'lisv2_master_1',
            publicAudioEligible: false,
            attachedM4DraftSubmissionId: 'sub-m4-1',
            startedAt: 4999,
            status: 'in_progress',
          });
          throw new Error('firebase_rtdb_multi_location_patch_failed:401');
        },
      },
    });
    expect(commitCount).toBe(1);
    expect(resLoser.init.status).toBe(200);
    expect(resLoser.body.courseAttemptId).toBe('att-winner');
    expect(resLoser.body.m4DraftAttachAllowed).toBe(true);
    expect(resLoser.body.supersededDraftVersion).toBe(false);

    // (i) Dropped start response retry reloads and still gets att-winner + m4DraftAttachAllowed: true
    const retryRes = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-m4-1',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5050,
      deps: { read: db.read, commitStart: async () => { throw new Error('should_not_commit'); } },
    });
    expect(retryRes.init.status).toBe(200);
    expect(retryRes.body.courseAttemptId).toBe('att-winner');
    expect(retryRes.body.m4DraftAttachAllowed).toBe(true);
  });

  it('(e) Step 1 never returns a completed pin when a concurrent submit finishes between lock read and pin read', async () => {
    const db = createInMemoryRtdb(buildSeed());
    db.setPath('listening_v2/course_active_attempts/pl-1/student-1', {
      attemptId: 'att-old',
      versionId: 'v1',
      courseId: 'course-1',
      moduleId: 'mod-1',
      materialId: 'lisv2_master_1',
    });
    db.setPath('listening_v2/course_attempt_pins/pl-1/student-1/att-old', {
      attemptId: 'att-old',
      versionId: 'v1',
      placementId: 'pl-1',
      courseId: 'course-1',
      moduleId: 'mod-1',
      materialId: 'lisv2_master_1',
      publicAudioEligible: false,
      startedAt: 1000,
      status: 'completed',
      resultId: 'res-old',
      completedAt: 4999,
    });

    const res = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: async (path, query) => {
          const val = await db.read(path, query);
          // Concurrent submit clears active lock right after the first lock read
          if (path === 'listening_v2/course_active_attempts/pl-1/student-1') {
            db.setPath(path, null);
          }
          return val;
        },
        createAttemptId: () => 'att-retake-2',
        commitStart: async (i) => db.applyUpdates(i.updates),
      },
    });
    expect(res.init.status).toBe(200);
    expect(res.body.courseAttemptId).toBe('att-retake-2');
    expect(res.body.supersededDraftVersion).toBe(false);
  });

  it('(f) & (g) handles pre-start and mid-flight unpinned Master v1->v2 republish cleanly with exact supersededDraftVersion semantics', async () => {
    // (f) Republished before start
    const dbF = createInMemoryRtdb(
      buildSeed({
        placement: { id: 'pl-1', courseId: 'course-1', moduleId: 'mod-1', materialId: 'lisv2_master_1' },
        metadata: {
          engine: 'listening-v2',
          testId: 'lisv2_master_1',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-full-test',
          state: 'published',
          visibility: 'private',
          latestVersionId: 'v2',
          latestVersionNumber: 2,
        },
      }),
    );
    const resF = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-v1',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: dbF.read,
        createAttemptId: () => 'att-f-1',
        commitStart: async (i) => dbF.applyUpdates(i.updates),
      },
    });
    expect(resF.init.status).toBe(200);
    expect(resF.body.versionId).toBe('v2');
    expect(resF.body.m4DraftAttachAllowed).toBe(false);
    expect(resF.body.supersededDraftVersion).toBe(true);
    expect(dbF.getPath('listening_v2/course_draft_claims/pl-1/student-1/sub-v1')).toBeNull();

    // (g) Mid-flight republish v1 -> v2 between initial read and commit
    const dbG = createInMemoryRtdb(
      buildSeed({
        placement: { id: 'pl-1', courseId: 'course-1', moduleId: 'mod-1', materialId: 'lisv2_master_1' },
      }),
    );
    let attempts = 0;
    const resG = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-v1-mid',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: dbG.read,
        createAttemptId: () => `att-g-${++attempts}`,
        commitStart: async (i) => {
          if (i.versionId === 'v1') {
            dbG.setPath('listening_v2/material_metadata/lisv2_master_1/latestVersionId', 'v2');
            throw new Error('rtdb_rule_rejected_stale_latestVersionId');
          }
          dbG.applyUpdates(i.updates);
        },
      },
    });
    expect(resG.init.status).toBe(200);
    expect(resG.body.versionId).toBe('v2');
    expect(resG.body.m4DraftAttachAllowed).toBe(false);
    expect(resG.body.supersededDraftVersion).toBe(true);
    expect(dbG.getPath('listening_v2/course_draft_claims/pl-1/student-1/sub-v1-mid')).toBeNull();

    // (g) without m4DraftVersionId -> supersededDraftVersion MUST be false
    const dbGNoDraft = createInMemoryRtdb(
      buildSeed({
        placement: { id: 'pl-1', courseId: 'course-1', moduleId: 'mod-1', materialId: 'lisv2_master_1' },
      }),
    );
    let noDraftAttempts = 0;
    const resGNoDraft = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: dbGNoDraft.read,
        createAttemptId: () => `att-gn-${++noDraftAttempts}`,
        commitStart: async (i) => {
          if (i.versionId === 'v1') {
            dbGNoDraft.setPath('listening_v2/material_metadata/lisv2_master_1/latestVersionId', 'v2');
            throw new Error('rtdb_rule_rejected_stale_latestVersionId');
          }
          dbGNoDraft.applyUpdates(i.updates);
        },
      },
    });
    expect(resGNoDraft.init.status).toBe(200);
    expect(resGNoDraft.body.versionId).toBe('v2');
    expect(resGNoDraft.body.supersededDraftVersion).toBe(false);
  });

  it('(h) delayed-start retake refuses M4 draft attachment when prior completed attempt exists', async () => {
    const db = createInMemoryRtdb(buildSeed());
    db.setPath('listening_v2/course_attempt_pins/pl-1/student-1/att-1', {
      attemptId: 'att-1',
      versionId: 'v1',
      placementId: 'pl-1',
      courseId: 'course-1',
      moduleId: 'mod-1',
      materialId: 'lisv2_master_1',
      publicAudioEligible: false,
      startedAt: 1000,
      status: 'completed',
      resultId: 'res-1',
      completedAt: 2000,
    });
    const res = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-delayed',
        m4DraftVersionId: 'v1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: db.read,
        createAttemptId: () => 'att-2',
        commitStart: async (i) => db.applyUpdates(i.updates),
      },
    });
    expect(res.init.status).toBe(200);
    expect(res.body.m4DraftAttachAllowed).toBe(false);
    expect(db.getPath('listening_v2/course_draft_claims/pl-1/student-1/sub-delayed')).toBeNull();
  });

  it('(j) & (n) commits single atomic M5 submit with attempt-bound resultId, replays after upgrade, and enforces unified LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED flag', async () => {
    const db = createInMemoryRtdb(buildSeed());
    await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: db.read,
        createAttemptId: () => 'att-m5-1',
        commitStart: async (i) => db.applyUpdates(i.updates),
      },
    });

    // Teacher upgrades placement to v2 while att-m5-1 is in progress!
    db.setPath('course_materials/pl-1/snapshotVersionId', 'v2');

    // M5 delivery still works for in-progress att-m5-1 on v1 even after upgrade to v2!
    const deliveryRes = await deliverListeningV2({
      request: jsonReq('https://worker.test/api/listening-v2/delivery', {
        testId: 'lisv2_master_1',
        versionId: 'v1',
        mode: 'course_material',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        courseAttemptId: 'att-m5-1',
      }),
      env: {
        LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled',
        readDatabaseValue: db.read,
      },
      uid: 'student-1',
      now: () => 5100,
    });
    expect(deliveryRes.init.status).toBe(200);

    // M5 single atomic submit commits result + 4 indexes + pin completion + active lock clear
    const commitM5Spy = vi.fn(async ({ updates }: { updates: Readonly<Record<string, unknown>> }) => {
      db.applyUpdates(updates);
    });
    const repo: ListeningV2SubmitRepository = {
      read: db.read,
      readWithEtag: async (p) => ({ data: db.getPath(p), etag: 'etag-1' }),
      createIfUnchanged: async () => true,
      update: async (u) => db.applyUpdates(u),
      commitCourseM5Submit: commitM5Spy,
      completeHomework: async () => undefined,
    };
    const handlers = createListeningV2SubmitWorkerHandlers({ repository: repo });
    const submit1 = await handlers.submit({
      request: jsonReq('https://worker.test/api/listening-v2/submit', {
        mode: 'course_material',
        testId: 'lisv2_master_1',
        versionId: 'v1',
        operationId: 'op-1',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        courseAttemptId: 'att-m5-1',
        answers: {},
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled' },
      uid: 'student-1',
      now: () => 5200,
    });
    expect(submit1.init.status).toBe(200);
    expect(commitM5Spy).toHaveBeenCalledTimes(1);
    expect(db.getPath('listening_v2/course_active_attempts/pl-1/student-1')).toBeNull();
    expect((db.getPath('listening_v2/course_attempt_pins/pl-1/student-1/att-m5-1') as Record<string, unknown>).status).toBe('completed');

    // Delayed replay with a DIFFERENT operationId returns the exact same attempt-bound resultId!
    const submitReplay = await handlers.submit({
      request: jsonReq('https://worker.test/api/listening-v2/submit', {
        mode: 'course_material',
        testId: 'lisv2_master_1',
        versionId: 'v1',
        operationId: 'op-different',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        courseAttemptId: 'att-m5-1',
        answers: {},
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled' },
      uid: 'student-1',
      now: () => 5300,
    });
    expect(submitReplay.init.status).toBe(200);
    expect(submitReplay.body.resultId).toBe(submit1.body.resultId);
    expect(commitM5Spy).toHaveBeenCalledTimes(1);

    // (n) Unified flag: disabled logs telemetry; enabled returns 409 on BOTH delivery AND submit
    const telemetryEvents: string[] = [];
    const legacyDeliveryDisabled = await deliverListeningV2({
      request: jsonReq('https://worker.test/api/listening-v2/delivery', {
        testId: 'lisv2_master_1',
        versionId: 'v2',
        mode: 'course_material',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
      }, { 'X-Listening-V2-Client-Version': 'm4' }),
      env: {
        LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'disabled',
        readDatabaseValue: db.read,
        onListeningV2LegacyTelemetry: (event) => telemetryEvents.push(event),
      },
      uid: 'student-1',
      now: () => 5400,
    });
    expect(legacyDeliveryDisabled.init.status).toBe(200);
    expect(telemetryEvents).toContain('legacy_course_audio_without_pin');

    const legacyDeliveryEnabled = await deliverListeningV2({
      request: jsonReq('https://worker.test/api/listening-v2/delivery', {
        testId: 'lisv2_master_1',
        versionId: 'v2',
        mode: 'course_material',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
      }),
      env: {
        LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled',
        readDatabaseValue: db.read,
      },
      uid: 'student-1',
      now: () => 5400,
    });
    expect(legacyDeliveryEnabled.init.status).toBe(409);
    expect(legacyDeliveryEnabled.body.error).toBe(COURSE_SESSION_RELOAD_CODE);

    const legacySubmitEnabled = await handlers.submit({
      request: jsonReq('https://worker.test/api/listening-v2/submit', {
        mode: 'course_material',
        testId: 'lisv2_master_1',
        versionId: 'v2',
        operationId: 'op-legacy',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        answers: {},
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled' },
      uid: 'student-1',
      now: () => 5400,
    });
    expect(legacySubmitEnabled.init.status).toBe(409);
    expect(legacySubmitEnabled.body.error).toBe(COURSE_SESSION_RELOAD_CODE);
  });

  it('rechecks live enrollment on pinned delivery/submit, enforces maxAttempts, handles concurrent mixed-read submit replay, and returns 409 reload on start retry exhaustion', async () => {
    const db = createInMemoryRtdb(buildSeed());
    db.setPath('courses/course-1/practiceSettings', { enabled: true, maxAttempts: 1 });
    await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5000,
      deps: {
        read: db.read,
        createAttemptId: () => 'att-policy-1',
        commitStart: async (i) => db.applyUpdates(i.updates),
      },
    });

    // Fix #3: Revoking enrollment immediately blocks pinned delivery and new submit
    db.setPath('course_enrollments/enr-1/status', 'revoked');
    const revokedDelivery = await deliverListeningV2({
      request: jsonReq('https://worker.test/api/listening-v2/delivery', {
        testId: 'lisv2_master_1',
        versionId: 'v1',
        mode: 'course_material',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        courseAttemptId: 'att-policy-1',
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled', readDatabaseValue: db.read },
      uid: 'student-1',
      now: () => 5100,
    });
    expect(revokedDelivery.init.status).toBe(403);

    // Restore enrollment, commit submit, then verify maxAttempts blocks a 2nd attempt start
    db.setPath('course_enrollments/enr-1/status', 'active');
    const repo: ListeningV2SubmitRepository = {
      read: db.read,
      readWithEtag: async (p) => ({ data: db.getPath(p), etag: 'etag-1' }),
      createIfUnchanged: async () => true,
      update: async (u) => db.applyUpdates(u),
      commitCourseM5Submit: async ({ updates }) => db.applyUpdates(updates),
      completeHomework: async () => undefined,
    };
    const handlers = createListeningV2SubmitWorkerHandlers({ repository: repo });
    const submitted = await handlers.submit({
      request: jsonReq('https://worker.test/api/listening-v2/submit', {
        mode: 'course_material',
        testId: 'lisv2_master_1',
        versionId: 'v1',
        operationId: 'op-policy-1',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        courseAttemptId: 'att-policy-1',
        answers: {},
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled' },
      uid: 'student-1',
      now: () => 5200,
    });
    expect(submitted.init.status).toBe(200);

    // Fix #4: maxAttempts=1 blocks starting a 2nd attempt
    const secondStart = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5300,
      deps: { read: db.read, commitStart: async (i) => db.applyUpdates(i.updates) },
    });
    expect(secondStart.init.status).toBe(409);
    expect(secondStart.body.error).toBe('listening_v2_max_attempts_reached');

    // Fix #7: Mixed-read race (first pin read sees in_progress, activeLock is null, second pin read sees completed) replays cleanly!
    let pinReads = 0;
    const mixedRepo: ListeningV2SubmitRepository = {
      ...repo,
      read: async (path, query) => {
        if (path === 'listening_v2/course_attempt_pins/pl-1/student-1/att-policy-1') {
          pinReads += 1;
          const actual = await db.read(path, query);
          if (pinReads === 1 && actual && typeof actual === 'object') {
            return { ...(actual as Record<string, unknown>), status: 'in_progress' };
          }
          return actual;
        }
        return db.read(path, query);
      },
    };
    const mixedHandlers = createListeningV2SubmitWorkerHandlers({ repository: mixedRepo });
    const replayed = await mixedHandlers.submit({
      request: jsonReq('https://worker.test/api/listening-v2/submit', {
        mode: 'course_material',
        testId: 'lisv2_master_1',
        versionId: 'v1',
        operationId: 'op-policy-replay',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
        courseAttemptId: 'att-policy-1',
        answers: {},
      }),
      env: { LISTENING_V2_COURSE_ATTEMPT_PINS_REQUIRED: 'enabled' },
      uid: 'student-1',
      now: () => 5400,
    });
    expect(replayed.init.status).toBe(200);
    expect(replayed.body.resultId).toBe(submitted.body.resultId);

    // Fix #8: Retry exhaustion on course-start returns shared 409 reload code
    const dbExhaust = createInMemoryRtdb(buildSeed());
    const exhausted = await startListeningV2CourseAttempt({
      request: jsonReq('https://worker.test/api/listening-v2/course-start', {
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_master_1',
        placementId: 'pl-1',
      }),
      env: {},
      uid: 'student-1',
      now: () => 5500,
      deps: {
        read: dbExhaust.read,
        commitStart: async () => {
          throw new Error('persistent_rtdb_conflict');
        },
      },
    });
    expect(exhausted.init.status).toBe(409);
    expect(exhausted.body.error).toBe(COURSE_SESSION_RELOAD_CODE);
  });
});

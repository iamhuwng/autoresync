import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { Timestamp } from 'firebase/firestore';
import { buildHomeworkTargetDatabaseRules, registerHomeworkRtdbContracts } from './homeworkIntegrityRtdb.contract';
import { buildHomeworkTargetFirestoreRules } from './homeworkIntegrityFirestore.fixture';
import { registerHomeworkAuthorityContracts } from './homeworkIntegrityAuthority.contract';

// Supply the real emulator client to the actual query services. Only unrelated app
// bootstrap and notification integrations are stubbed. Firebase itself is never mocked.
const client = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../../services/firebase', () => ({
    get firestore() { return client.db; },
    auth: { currentUser: null }, database: {},
}));
vi.mock('../../services/restoreGuard', () => ({ withRestoreGuard: () => (fn: unknown) => fn }));
vi.mock('../../services/notificationProducerClient', () => ({}));
vi.mock('../../services/homeworkManager', () => ({}));
vi.mock('../../services/homeworkAssignmentClient', () => ({}));
vi.mock('../../services/resultOwnershipResolver', () => ({}));
vi.mock('../../services/resultVisibilityReporting.service', () => ({}));
vi.mock('../../services/resultVisibilityReindex.service', () => ({}));
vi.mock('../../services/draftCloudService', () => ({}));
vi.mock('../../features/assessment/listening/runtime/listeningSubmissionClient', () => ({}));

const firestoreSource = readFileSync('firestore.rules', 'utf8');
const databaseSource = readFileSync('database.rules.json', 'utf8');
const studentId = 'student';
const teacherId = 'teacher';
const homeworkId = 'assignment';
const assignment = {
    id: homeworkId, materialType: 'test', materialSkill: 'writing', createdBy: teacherId, createdAt: 1,
    updatedAt: 1, stats: { totalAssigned: 1, started: 0, submitted: 0, lateSubmissions: 0 },
};
const attempt = {
    id: 'attempt', homeworkId, teacherId, studentId, startedAt: 10, attemptNumber: 1, status: 'in_progress',
};
const submitted = { ...attempt, id: 'submitted', status: 'submitted', submittedAt: 30, resultId: 'result' };
const writing = {
    id: 'result', studentId, submittedAt: 30, markingStatus: 'pending-review', tasks: [],
    context: { type: 'homework', assigningTeacherId: teacherId, homeworkId, homeworkSubmissionId: 'submitted' },
};
const metadata = { source: 'external-admin-import', importedByTeacherId: teacherId, importedAt: 50 };
const proof = {
    kind: 'homework-submitted', eventId: submitted.id, homeworkId,
    actorUid: studentId, studentId, occurredAt: submitted.submittedAt, resultId: submitted.resultId,
};
const statsUpdate = { 'stats.started': 1, updatedAt: 2 };
const reports = ['homework_integrity_reports', 'homework_integrity_timelines'] as const;
const workerOnly = ['homework_assignment_student_stats', 'homework_start_idempotency'] as const;
const settings = ['teacher_student_accommodations', 'homework_integrity_overrides'] as const;

let env: RulesTestEnvironment;
function endpoint(variable: string) {
    const match = /^(localhost|127\.0\.0\.1):(\d+)$/u.exec(process.env[variable] ?? '');
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) {
        throw Error('This suite requires a local ' + variable);
    }
    return { host: match[1], port: Number(match[2]) };
}

function db(uid: string) {
    return env.authenticatedContext(uid, { role: uid.startsWith('teacher') ? 'teacher' : 'student' }).firestore();
}

async function seed(environment: RulesTestEnvironment) {
    await environment.clearFirestore();
    await environment.withSecurityRulesDisabled(async context => {
        const fs = context.firestore();
        const batch = fs.batch();
        batch.set(fs.doc('homework_assignments/assignment'), assignment);
        batch.set(fs.doc('homework_assignments/other'), { ...assignment, id: 'other', createdBy: 'teacher2' });
        batch.set(fs.doc('homework_assignments/thcs'), { ...assignment, id: 'thcs', materialType: 'thcs-test' });
        batch.set(fs.doc('homework_submissions/attempt'), attempt);
        batch.set(fs.doc('homework_submissions/submitted'), submitted);
        batch.set(fs.doc('homework_submissions/other'), {
            ...attempt, id: 'other', homeworkId: 'other', teacherId: 'teacher2', studentId: 'peer',
        });
        batch.set(fs.doc('writing_submissions/result'), writing);
        batch.set(fs.doc('writing_submissions/solo'), {
            ...writing, id: 'solo', context: { type: 'solo-practice', selectedTeacherId: teacherId },
        });
        for (const name of [...reports, ...workerOnly]) {
            batch.set(fs.doc(name + '/attempt'), {
                studentId, teacherId, homeworkId, attemptId: 'attempt', expireAt: Timestamp.fromMillis(100),
            });
        }
        await batch.commit();
    });
}

beforeAll(async () => {
    const firestore = endpoint('FIRESTORE_EMULATOR_HOST');
    const database = endpoint('FIREBASE_DATABASE_EMULATOR_HOST');
    env = await initializeTestEnvironment({
        projectId: 'demo-hw-integrity-target',
        firestore: { ...firestore, rules: buildHomeworkTargetFirestoreRules(firestoreSource) },
        database: { ...database, rules: buildHomeworkTargetDatabaseRules(databaseSource) },
    });
    await env.clearDatabase();
    await seed(env);
}, 60_000);

afterAll(async () => { await env?.cleanup(); });

it('keeps the deployed Stage 0 student stats and legacy reads available during migration', async () => {
    const baseline = await initializeTestEnvironment({
        projectId: 'demo-hw-integrity-baseline',
        firestore: { ...endpoint('FIRESTORE_EMULATOR_HOST'), rules: firestoreSource },
    });
    try {
        await seed(baseline);
        const student = baseline.authenticatedContext(studentId).firestore();
        await assertSucceeds(student.collection('homework_submissions').where('homeworkId', '==', homeworkId).get());
        await assertSucceeds(student.doc('homework_assignments/assignment').update(statsUpdate));
        await assertSucceeds(student.doc('homework_notification_proofs/submitted').set(proof));
        await assertSucceeds(baseline.authenticatedContext('peer').firestore().doc('writing_submissions/result').get());
    } finally {
        await baseline.cleanup();
    }
});

describe('Stage 3 candidate Firestore boundaries', () => {
    it.each(['open', 'monitored', 'exam', 'other', null, 1, false])('validates mode %j on both writes', async mode => {
        const teacher = db(teacherId);
        const id = 'mode-' + String(mode);
        const ref = teacher.doc('homework_assignments/' + id);
        const check = mode === 'open' || mode === 'monitored' ? assertSucceeds : assertFails;
        await check(ref.set({ ...assignment, id, integrityMode: mode }));
        await assertSucceeds(ref.set({ ...assignment, id }));
        await check(ref.update({ integrityMode: mode }));
    });

    it('removes student stats authority but preserves assignment owner edits', async () => {
        const path = 'homework_assignments/assignment';
        await assertFails(db(studentId).doc(path).update(statsUpdate));
        await assertFails(db('teacher2').doc(path).update({ integrityMode: 'open' }));
        await assertSucceeds(db(teacherId).doc(path).update({ integrityMode: 'monitored' }));
    });

    it.each(['homework_submissions', 'writing_submissions', ...reports, ...settings, 'homework_notification_proofs'])(
        'permits a missing authenticated get on %s and rejects anonymous probes', async name => {
            const path = name + '/absent';
            const missing = await assertSucceeds(db(studentId).doc(path).get());
            expect(missing.exists).toBe(false);
            await assertFails(env.unauthenticatedContext().firestore().doc(path).get());
        },
    );

    it('permits scoped attempts, including the actual teacher and student queries, and rejects unscoped lists', async () => {
        const teacher = db(teacherId);
        const student = db(studentId);
        const path = 'homework_submissions/attempt';
        await assertSucceeds(teacher.doc(path).get());
        await assertSucceeds(student.doc(path).get());
        for (const uid of ['peer', 'teacher2']) {
            await assertFails(db(uid).doc(path).get());
            await assertFails(db(uid).collection('homework_submissions').where('teacherId', '==', teacherId).get());
        }
        await assertFails(teacher.collection('homework_submissions').where('homeworkId', '==', homeworkId).get());
        await assertFails(student.collection('homework_submissions').get());
        const { getHomeworkSubmissions, getStudentSubmissionsForHomework, getStudentSubmissions } =
            await import('../../services/homeworkSubmissionService');
        client.db = teacher;
        expect(await getHomeworkSubmissions(homeworkId, teacherId)).toHaveLength(2);
        expect(await getStudentSubmissionsForHomework(homeworkId, studentId, teacherId)).toHaveLength(2);
        expect(await getStudentSubmissions(studentId, teacherId)).toHaveLength(2);
        client.db = student;
        expect(await getStudentSubmissionsForHomework(homeworkId, studentId)).toHaveLength(2);
        await assertFails(getHomeworkSubmissions(homeworkId));
    });

    it('denies student starts, submissions, edits and deletion, including impersonated imports', async () => {
        const student = db(studentId);
        const ref = student.doc('homework_submissions/attempt');
        await assertFails(student.doc('homework_submissions/new').set({ ...attempt, id: 'new' }));
        await assertFails(student.doc('homework_submissions/new').set({
            ...submitted, id: 'new', teacherId: studentId, administrativeImport: { ...metadata, importedByTeacherId: studentId },
        }));
        await assertFails(ref.update({ status: 'submitted', submittedAt: 30, resultId: 'forged' }));
        await assertFails(ref.update({ answers: {} }));
        await assertFails(ref.delete());
        await assertFails(db('teacher2').doc('homework_submissions/attempt').delete());
    });

    it('allows teacher import creation and completion, scoped grading and the teacher delete fallback', async () => {
        const path = 'homework_submissions/import';
        const teacher = db(teacherId);
        const imported = { ...submitted, id: 'import', administrativeImport: metadata };
        await assertFails(db('teacher2').doc(path).set(imported));
        await assertFails(teacher.doc(path).set({ ...submitted, id: 'import' }));
        await assertSucceeds(teacher.doc(path).set(imported));
        await assertFails(teacher.doc(path).update({ studentId: 'peer', status: 'graded' }));
        await assertFails(teacher.doc(path).update({ resultId: 'changed', status: 'graded' }));
        await assertFails(db('teacher2').doc(path).update({ status: 'graded', score: 50 }));
        client.db = teacher;
        const { markHomeworkSubmissionGraded } = await import('../../services/homeworkSubmissionService');
        await assertSucceeds(markHomeworkSubmissionGraded('import', { score: 10, maxScore: 10, percentage: 100, bandScore: 9 }));
        await assertSucceeds(teacher.doc(path).delete());
        const edit = teacher.doc('homework_submissions/attempt');
        await assertFails(edit.update({ status: 'graded' }));
        await assertSucceeds(edit.update({
            status: 'submitted', submittedAt: 40, resultId: 'imported', administrativeImport: metadata, isLate: false, timeSpent: 30,
        }));
        await assertFails(edit.update({ submittedAt: 41, administrativeImport: { ...metadata, importedAt: 52 } }));
    });

    it('retains THCS assigned proofs and actor reads, but only a Worker can create a submitted proof', async () => {
        const path = 'homework_notification_proofs/submitted';
        await assertFails(db(studentId).doc(path).set(proof));
        await env.withSecurityRulesDisabled(async ctx => { await ctx.firestore().doc(path).set(proof); });
        await assertSucceeds(db(studentId).doc(path).get());
        await assertFails(db('peer').doc(path).get());
        await assertFails(db(studentId).collection('homework_notification_proofs').get());
        const assigned = { eventId: 'thcs', kind: 'thcs-homework-assigned', actorUid: teacherId, homeworkId: 'thcs', occurredAt: 1 };
        await assertFails(db('teacher2').doc('homework_notification_proofs/thcs').set(assigned));
        await assertSucceeds(db(teacherId).doc('homework_notification_proofs/thcs').set(assigned));
    });

    it('limits Writing to the author or linked teacher and restricts edits to grading fields', async () => {
        const teacher = db(teacherId);
        for (const [id, field] of [['result', 'assigningTeacherId'], ['solo', 'selectedTeacherId']]) {
            const path = 'writing_submissions/' + id;
            await assertSucceeds(db(studentId).doc(path).get());
            await assertSucceeds(teacher.doc(path).get());
            await assertFails(db('peer').doc(path).get());
            await assertFails(db('teacher2').doc(path).get());
            await assertFails(db(studentId).doc(path).update({ markingStatus: 'graded' }));
            await assertFails(db('teacher2').doc(path).update({ 'context.assigningTeacherId': 'teacher2', grading: {} }));
            await assertFails(teacher.doc(path).update({ tasks: ['replaced'] }));
            await assertSucceeds(teacher.doc(path).update({ gradingDraftMeta: { ownerTeacherId: teacherId } }));
            await assertSucceeds(teacher.doc(path).update({
                publishedGrading: { teacherId }, grading: { teacherId }, gradingDraftMeta: null,
                markingStatus: 'graded', annotations: [], auditTrail: [],
            }));
            await assertFails(teacher.doc(path).delete());
            const list = await assertSucceeds(teacher.collection('writing_submissions').where('context.' + field, '==', teacherId).get());
            expect(list.docs.some(doc => doc.id === id)).toBe(true);
            await assertFails(db('peer').collection('writing_submissions').where('context.' + field, '==', teacherId).get());
        }
        await assertFails(teacher.collection('writing_submissions').where('markingStatus', '==', 'graded').get());
        await assertSucceeds(db(studentId).collection('writing_submissions').where('studentId', '==', studentId).get());
    });

    it('preserves self-owned Solo and teacher external imports and denies ordinary Homework creation', async () => {
        const student = db(studentId);
        const teacher = db(teacherId);
        const path = 'writing_submissions/new';
        const candidate = { ...writing, id: 'new' };
        await assertFails(student.doc(path).set(candidate));
        await assertFails(teacher.doc(path).set(candidate));
        const external = { ...candidate, context: { ...writing.context, externalImport: metadata } };
        await assertFails(student.doc(path).set(external));
        await assertFails(db('teacher2').doc(path).set({
            ...external, context: {
                ...external.context, assigningTeacherId: 'teacher2', externalImport: { ...metadata, importedByTeacherId: 'teacher2' },
            },
        }));
        await assertSucceeds(teacher.doc(path).set(external));
        const solo = { ...writing, id: 'solo-new', context: { type: 'solo-practice' }, sourceActorUid: studentId };
        await assertFails(db('peer').doc('writing_submissions/solo-new').set(solo));
        await assertSucceeds(student.doc('writing_submissions/solo-new').set(solo));
    });

    it('allows the parked Live monitor and student save, and scopes actual student session reads', async () => {
        const teacher = db(teacherId);
        const student = db(studentId);
        const sessionCode = 'live-session-1';
        const context = { type: 'live-session', sessionCode, assigningTeacherId: teacherId };
        const live = { ...writing, context, id: 'live' };
        await assertSucceeds(student.doc('writing_submissions/live').set(live));
        await assertSucceeds(teacher.doc('writing_submissions/auto').set({
            ...live, id: 'auto', studentId: 'peer', submittedAt: 40,
        }));
        await assertSucceeds(db('peer').doc('writing_submissions/live').get());
        await assertFails(student.collection('writing_submissions').where('context.sessionCode', '==', sessionCode).get());
        const { getSubmissionsBySession } = await import('../../services/writingSubmissionService');
        client.db = teacher;
        const all = await getSubmissionsBySession(sessionCode);
        expect(all.data?.map(row => row.id)).toEqual(['auto', 'live']);
        client.db = student;
        expect((await getSubmissionsBySession(sessionCode, studentId)).data?.map(row => row.id)).toEqual(['live']);
    });

    it.each(reports)('makes %s teacher-readable with a scoped list and no client mutations', async name => {
        const path = name + '/attempt';
        const teacher = db(teacherId);
        await assertSucceeds(teacher.doc(path).get());
        const query = teacher.collection(name).where('homeworkId', '==', homeworkId);
        await assertFails(query.get());
        expect((await assertSucceeds(query.where('teacherId', '==', teacherId).get())).size).toBe(1);
        for (const uid of [studentId, 'peer', 'teacher2']) {
            const actor = db(uid);
            await assertFails(actor.doc(path).get());
            await assertFails(actor.collection(name).where('teacherId', '==', teacherId).get());
        }
        for (const actor of [teacher, db(studentId)]) {
            await assertFails(actor.doc(name + '/new').set({ studentId, teacherId, homeworkId }));
            await assertFails(actor.doc(path).update({ telemetryIncomplete: true }));
            await assertFails(actor.doc(path).delete());
        }
    });

    it.each(workerOnly)('denies all client access to %s, even a missing get', async name => {
        for (const uid of [studentId, teacherId, 'peer', 'teacher2']) {
            const col = db(uid).collection(name);
            await assertFails(col.doc('attempt').get());
            await assertFails(col.doc('missing').get());
            await assertFails(col.where('teacherId', '==', teacherId).get());
            await assertFails(col.doc('new').set({ studentId, teacherId, homeworkId }));
            await assertFails(col.doc('attempt').update({ submitted: true }));
            await assertFails(col.doc('attempt').delete());
        }
    });

    it.each(settings)('binds %s to the owner and the exact student ID', async name => {
        const override = name === 'homework_integrity_overrides';
        const data = { studentId, teacherId, ...(override && { homeworkId }), enabled: true };
        const id = (override ? homeworkId : teacherId) + '_' + studentId;
        const teacher = db(teacherId).collection(name);
        const ref = teacher.doc(id);
        await assertFails(teacher.doc('unrelated').set(data));
        await assertFails(db('teacher2').collection(name).doc(id).set({ ...data, teacherId: 'teacher2' }));
        await assertFails(db(studentId).collection(name).doc('student_peer').set({ ...data, teacherId: studentId, studentId: 'peer' }));
        if (override) await assertFails(teacher.doc('other_student').set({ ...data, homeworkId: 'other' }));
        await assertSucceeds(ref.set(data));
        await assertSucceeds(ref.get());
        await assertSucceeds(ref.update({ enabled: false }));
        await assertFails(ref.update({ studentId: 'peer' }));
        const scoped = teacher.where('teacherId', '==', teacherId);
        expect((await assertSucceeds((override ? scoped.where('homeworkId', '==', homeworkId) : scoped).get())).size).toBe(1);
        await assertFails(teacher.get());
        for (const uid of ['peer', 'teacher2', studentId]) {
            const other = db(uid).collection(name);
            await assertFails(other.doc(id).get());
            await assertFails(other.where('teacherId', '==', teacherId).get());
            await assertFails(other.doc(id).update({ enabled: true }));
            await assertFails(other.doc(id).delete());
        }
        await assertSucceeds(ref.delete());
    });

    it.each(['homework_integrity_timelines', 'homework_start_idempotency'])(
        'queries %s by the inclusive single-field Timestamp expiry boundary', async name => {
            await env.withSecurityRulesDisabled(async context => {
                const col = context.firestore().collection(name);
                await col.doc('later').set({ expireAt: Timestamp.fromMillis(101) });
                const expired = await col.where('expireAt', '<=', Timestamp.fromMillis(100)).orderBy('expireAt').limit(500).get();
                expect(expired.docs.map(doc => doc.id)).toEqual(['attempt']);
            });
        },
    );
});

registerHomeworkRtdbContracts(() => env);
registerHomeworkAuthorityContracts(() => env);

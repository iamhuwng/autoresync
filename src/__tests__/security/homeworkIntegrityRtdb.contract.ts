import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { describe, expect, it } from 'vitest';

const studentId = 'integrity-rtdb-student';
const peerId = 'integrity-rtdb-peer';
const teacherId = 'integrity-rtdb-teacher';
const adminId = 'integrity-rtdb-admin';
const thcsId = 'integrity-rtdb-thcs';
const writingId = 'integrity-rtdb-writing';

async function fixture(environment: RulesTestEnvironment) {
    await environment.withSecurityRulesDisabled(async context => {
        await context.database().ref().update({
            [`users/${studentId}/role`]: 'student',
            [`users/${peerId}/role`]: 'student',
            [`users/${teacherId}/role`]: 'teacher',
            [`users/${adminId}/role`]: 'super_admin',
            [`tests/${thcsId}`]: { testType: 'THCS-THPT', ownerId: teacherId, isPublic: true, answer: 'private' },
            [`tests/${writingId}`]: { testType: 'Writing', ownerId: teacherId, isPublic: true },
            [`tests/${thcsId}-assigned`]: { testType: 'THCS-THPT', ownerId: teacherId, publishedAt: 1, isPublic: false },
            [`homework_test_access/${thcsId}-assigned/${studentId}/hw`]: true,
        });
    });
    return environment.authenticatedContext(studentId).database();
}

function resultRow(resultId: string, testType: string, testSkill: string, type: string) {
    return {
        studentId, resultId, testType, testSkill, isGuest: false, studentName: 'Lan',
        testId: testType === 'THCS-THPT' ? thcsId : `integrity-rtdb-${testSkill}`,
        context: { type }, visibility: { ownershipResolved: false },
    };
}

export function registerHomeworkRtdbContracts(getEnvironment: () => RulesTestEnvironment) {
    describe('Stage 3 Realtime Database boundaries', () => {
        it('blocks cascading student queries and direct THCS reads while retaining staff and public Writing access', async () => {
            const env = getEnvironment();
            const student = await fixture(env);
            await assertFails(student.ref('tests').orderByChild('isPublic').equalTo(true).once('value'));
            for (const field of ['ownerId', 'createdBy']) {
                await assertFails(student.ref('tests').orderByChild(field).equalTo(studentId).once('value'));
            }
            await assertFails(student.ref(`tests/${thcsId}`).get());
            await assertFails(student.ref(`tests/${thcsId}/answer`).get());
            await assertFails(student.ref(`tests/${thcsId}-assigned`).get());
            expect((await assertSucceeds(student.ref(`tests/${writingId}`).get())).exists()).toBe(true);
            for (const uid of [teacherId, adminId]) {
                const staffDb = env.authenticatedContext(uid).database();
                const list = await assertSucceeds(staffDb.ref('tests').orderByChild('isPublic').equalTo(true).once('value'));
                expect(list.hasChild(thcsId)).toBe(true);
                await assertSucceeds(staffDb.ref(`tests/${thcsId}-assigned`).get());
            }
        });

        it('rejects new THCS results in all modes and homework results for every skill', async () => {
            const db = await fixture(getEnvironment());
            for (const mode of ['homework', 'course_material', 'self_study', 'live_session']) {
                const id = `integrity-thcs-${mode}`;
                const row = resultRow(id, 'THCS-THPT', 'Mixed', mode === 'live_session' ? 'class_session' : mode);
                await assertFails(db.ref(`test_results/${id}`).set(row));
            }
            for (const skill of ['writing', 'Reading', 'Listening']) {
                const id = `integrity-homework-${skill}`;
                await assertFails(db.ref('test_results').update({ [id]: resultRow(id, 'homework', skill, 'homework') }));
            }
        });

        it('keeps existing protected results student-readable and closes replacement, field update and deletion paths', async () => {
            const env = getEnvironment();
            const db = await fixture(env);
            const peer = env.authenticatedContext(peerId).database();
            for (const row of [
                resultRow('integrity-existing-thcs', 'THCS-THPT', 'Mixed', 'self_study'),
                resultRow('integrity-existing-writing', 'homework', 'writing', 'homework'),
                resultRow('integrity-existing-reading', 'Reading', 'Reading', 'homework'),
                resultRow('integrity-existing-listening', 'Listening', 'Listening', 'homework'),
            ]) {
                const path = `test_results/${row.resultId}`;
                await env.withSecurityRulesDisabled(async context => { await context.database().ref(path).set(row); });
                await assertFails(peer.ref(path).get());
                await assertFails(db.ref(path).set(resultRow(row.resultId, 'Writing', 'writing', 'self_study')));
                await assertFails(db.ref().update({ [`${path}/studentName`]: 'changed' }));
                await assertFails(db.ref(path).remove());
                expect((await assertSucceeds(db.ref(path).get())).val()).toEqual(row);
            }
        });

        it('preserves self-owned solo Writing creates', async () => {
            const db = await fixture(getEnvironment());
            const id = 'integrity-writing-self_study';
            const row = resultRow(id, 'Writing', 'writing', 'self_study');
            await assertSucceeds(db.ref(`test_results/${id}`).set(row));
            expect((await assertSucceeds(db.ref(`test_results/${id}`).get())).val()).toEqual(row);
        });

        it('guards Reading V2 homework projections and preserves solo attempts and results', async () => {
            const env = getEnvironment();
            const db = await fixture(env);
            for (const mode of ['homework', 'solo-practice']) {
                const id = `integrity-reading-${mode}`;
                const context = { mode };
                const rows = {
                    [`reading_v2/attempts/${id}`]: { attemptId: id, studentId, context },
                    [`reading_v2/results/${id}`]: { resultId: id, studentId, ownerId: teacherId, attemptContext: context },
                };
                if (mode !== 'homework') {
                    await assertSucceeds(db.ref().update(rows));
                    continue;
                }
                for (const [path, value] of Object.entries(rows)) await assertFails(db.ref(path).set(value));
                await env.withSecurityRulesDisabled(async ctx => { await ctx.database().ref().update(rows); });
                for (const [path, value] of Object.entries(rows)) {
                    await assertFails(db.ref(path).remove());
                    await assertFails(db.ref(path).update({ score: 100 }));
                    expect((await assertSucceeds(db.ref(path).get())).val()).toEqual(value);
                }
                await assertFails(db.ref(`reading_v2/results/${id}/attemptContext`).set({ mode: 'solo-practice' }));
            }
        });
    });
}

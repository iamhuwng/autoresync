import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { describe, expect, it } from 'vitest';
import { deliverHomeworkNotice } from '../../../cloudflare/homework-notification';
import { verifyHomeworkResultAuthority } from '../../../cloudflare/homework-result-authority';
import { decodeFirestoreFields } from '../../../shared/reading-v2/firestoreValueDecoder';
import { buildCanonicalHomeworkResultId, sha256HexUtf8 } from '../../../shared/integrity/integritySealCore';

const cutoff = '2025-01-01T00:00:00.000Z';
const privateText = 'synthetic-private-essay';

function emulatorOrigin(endpoint?: { host: string; port: number }) {
    if (!endpoint || !['localhost', '127.0.0.1'].includes(endpoint.host)) {
        throw Error('Authority fixtures require local emulators');
    }
    return `http://${endpoint.host}:${endpoint.port}`;
}

// Mirror the bridge's field masks and shallow reads. Firestore createTime must be
// the actual document metadata, independent of the submittedAt in the fixture.
function sourceReaders(environment: RulesTestEnvironment) {
    const { projectId, emulators } = environment;
    const firestore = emulatorOrigin(emulators.firestore);
    const database = emulatorOrigin(emulators.database);
    async function read(url: URL) {
        const response = await fetch(url, { headers: { Authorization: 'Bearer owner' }, redirect: 'error' });
        if (!response.ok) throw Error(`Emulator read failed: ${url.pathname} (${response.status})`);
        const value = await response.json();
        expect(JSON.stringify(value)).not.toMatch(/synthetic-private-essay|integritySummary|accommodated|integrityMode|thresholdVersion/);
        return value;
    }
    return {
        async readSource(collection: string, id: string, mask: string[]) {
            const url = new URL(`${firestore}/v1/projects/${projectId}/databases/(default)/documents/${collection}/${id}`);
            for (const field of mask) url.searchParams.append('mask.fieldPaths', field);
            const { name, createTime, fields: raw } = await read(url);
            return { name, createTime, data: decodeFirestoreFields(raw) };
        },
        async read(path: string, shallow = false) {
            const url = new URL(`${database}/${path}.json`);
            url.searchParams.set('ns', projectId);
            if (shallow) url.searchParams.set('shallow', 'true');
            return read(url);
        },
    };
}

export function registerHomeworkAuthorityContracts(getEnvironment: () => RulesTestEnvironment) {
    describe('Worker homework submission authority', () => {
        it.each(['writing', 'thcs', 'reading', 'listening'] as const)(
            '%s binds the sealed attempt to one receipt and one teacher notice',
            async skill => {
                const environment = getEnvironment();
                const { read, readSource } = sourceReaders(environment);
                await environment.withSecurityRulesDisabled(async context => {
                    const firestore = context.firestore();
                    const db = context.database();
                    const attemptId = `hw_att_${crypto.randomUUID()}`;
                    const homeworkId = `hw_${attemptId}`;
                    const studentId = `student_${skill}_${attemptId.slice(-12)}`;
                    const teacherId = `teacher_${skill}_${attemptId.slice(-12)}`;
                    const testId = `material_${skill}`;
                    const versionId = 'version_1';
                    const resultId = skill === 'listening'
                        ? 'listening_result_' + await sha256HexUtf8(JSON.stringify([
                            'homework', studentId, testId, versionId, homeworkId, attemptId, '', '', '', '',
                        ]))
                        : await buildCanonicalHomeworkResultId(skill, attemptId);
                    const submittedAt = Date.now();
                    const materialType = skill === 'thcs' ? 'thcs-test' : skill === 'reading' ? 'reading-passage' : 'test';
                    const writing = skill === 'writing';
                    const sourceRulesetName = `projects/${environment.projectId}/rulesets/sealed`;
                    const receiptPath = `result_notification_authority/${resultId}`;
                    const resultPath = `test_results/${resultId}`;
                    const noticeId = `ordinary_homework_submitted_${attemptId}_${teacherId}`;
                    const noticePath = `notifications/${teacherId}/${noticeId}`;
                    const proof = firestore.doc(`homework_notification_proofs/${attemptId}`);
                    const batch = firestore.batch();
                    batch.set(firestore.doc(`homework_assignments/${homeworkId}`), {
                        id: homeworkId, createdBy: teacherId, materialId: testId, materialType, materialSkill: skill,
                        target: { type: 'students', studentIds: [studentId] },
                        ...(writing && { contentRef: { contentKind: 'ielts_writing', contentId: testId } }),
                    });
                    batch.set(firestore.doc(`homework_submissions/${attemptId}`), {
                        id: attemptId, attemptId, attemptNumber: 1, studentId, homeworkId, teacherId, resultId,
                        status: 'submitted', projectionState: 'complete', integrityMode: 'monitored', submittedAt,
                        ...(skill === 'listening' && { listeningVersionId: versionId }),
                        ...(skill === 'thcs' && { shuffleSeed: attemptId }),
                    });
                    batch.set(firestore.doc(`homework_integrity_reports/${attemptId}`), {
                        studentId, teacherId, homeworkId, attemptId, submissionId: attemptId,
                        skill,
                        policy: { mode: 'monitored', timed: false, thresholdVersion: 1, accommodated: true, accommodationScope: 'homework' },
                        sealed: true, sealedAt: submittedAt, archivedByReset: false,
                        lastBatchHash: '', acceptedClientSeqs: {}, acceptedBatchIds: [],
                        telemetryIncomplete: false, hasTimeline: false, timelineExpiresAt: submittedAt + 90 * 86_400_000,
                        summary: { level: 'Clear', timed: false, thresholdVersion: 1, telemetryIncomplete: false },
                    });
                    batch.set(proof, {
                        eventId: attemptId, kind: 'homework-submitted', actorUid: studentId,
                        homeworkId, studentId, resultId, occurredAt: submittedAt,
                    });
                    if (writing) {
                        batch.set(firestore.doc(`writing_submissions/${resultId}`), {
                            id: resultId, studentId, submittedAt, testMeta: { testId }, essay: privateText,
                            context: { type: 'homework', homeworkId, homeworkSubmissionId: attemptId, assigningTeacherId: teacherId },
                        });
                    }
                    await batch.commit();
                    // The client compares all proof keys, including those omitted by the bridge mask.
                    const submission = (await firestore.doc(`homework_submissions/${attemptId}`).get()).data()!;
                    expect((await proof.get()).data()).toStrictEqual({
                        eventId: submission.id, kind: 'homework-submitted', actorUid: studentId,
                        homeworkId: submission.homeworkId, studentId: submission.studentId,
                        resultId: submission.resultId, occurredAt: submission.submittedAt,
                    });
                    const identity = {
                        contextType: 'homework', resultId, studentId, ownerTeacherId: teacherId,
                        homeworkId, homeworkSubmissionId: attemptId, testId, submittedAt, homeworkSubmittedAt: submittedAt,
                    };
                    const receipt = writing
                        ? { ...identity, schemaVersion: 2, writingSubmittedAt: submittedAt, sourceRulesetName, sourceRulesCutoff: cutoff }
                        : skill === 'listening'
                            ? { ...identity, schemaVersion: 4, materialType, testSkill: 'Listening', versionId, createdAt: submittedAt }
                            : { ...identity, schemaVersion: skill === 'thcs' ? 3 : 5, materialType, createdAt: submittedAt, sourceRulesCutoff: cutoff };
                    await db.ref().update({
                        [`users/${teacherId}/role`]: 'teacher',
                        [`users/${studentId}/role`]: 'student',
                        [resultPath]: {
                            resultId, studentId, testId, submittedAt, createdAt: submittedAt, isGuest: false,
                            testType: skill === 'thcs' ? 'THCS-THPT' : 'homework',
                            testSkill: { writing: 'writing', thcs: 'Mixed', reading: 'Reading', listening: 'Listening' }[skill],
                            visibility: { ownershipResolved: false }, studentName: 'Lan', testTitle: 'Practice',
                            context: {
                                type: 'homework', assignment: { homeworkId },
                                source: { type: 'homework', id: homeworkId, submissionId: writing ? resultId : attemptId },
                            },
                            ...(writing && { writingData: { submissionId: resultId, essay: privateText } }),
                            ...(skill === 'thcs' && { sessionCode: `homework_practice_${attemptId}`, thcsData: { answers: [privateText] } }),
                            ...(skill === 'listening' && { deliveryEngine: 'listening' }),
                        },
                        ...(skill === 'listening' && { [receiptPath]: receipt }),
                    });

                    const writes: string[] = [];
                    const database = async () => ({
                        read,
                        async create(path: string, value: unknown) {
                            writes.push(path);
                            const result = await db.ref(path).transaction(prior => prior === null ? value : undefined);
                            return result.committed;
                        },
                    });
                    const verify = (actorUid = studentId, rulesCutoff = cutoff) => verifyHomeworkResultAuthority({
                        actorUid, resultId, readSource, database,
                        env: {
                            FIREBASE_PROJECT_ID: environment.projectId,
                            RESULT_NOTIFICATION_AUTHORITY_RULESET_NAME: sourceRulesetName,
                            RESULT_NOTIFICATION_AUTHORITY_RULES_CUTOFF: rulesCutoff,
                            NOTIFICATION_RATE_LIMITER: { limit: async () => ({ success: true }) },
                        },
                    });
                    const notify = (sourceRulesCutoff = cutoff) => deliverHomeworkNotice({
                        kind: 'homework-submitted', eventId: attemptId, actorUid: studentId,
                        readSource, database, sourceRulesCutoff,
                    });

                    await proof.update({ resultId: 'different_result' });
                    await expect(notify()).rejects.toThrow('homework_denied');
                    await proof.update({ resultId });
                    const lateCutoff = new Date(submittedAt + 60_000).toISOString();
                    if (writing) {
                        await expect(verify(teacherId)).rejects.toThrow('authority_denied');
                        await expect(verify(studentId, lateCutoff)).rejects.toThrow('authority_denied');
                        await db.ref(`${resultPath}/context/source/submissionId`).set(attemptId);
                        await expect(verify()).rejects.toThrow('authority_denied');
                        await db.ref(`${resultPath}/context/source/submissionId`).set(resultId);
                        await expect(verify()).resolves.toBe('created');
                        await expect(verify(teacherId)).resolves.toBe('replayed');
                        await expect(verify()).resolves.toBe('replayed');
                    } else if (skill === 'thcs') {
                        await expect(notify(lateCutoff)).rejects.toThrow('homework_denied');
                        await db.ref(`${resultPath}/teacherId`).set(teacherId);
                        await expect(notify()).rejects.toThrow('homework_denied');
                        await db.ref(`${resultPath}/teacherId`).remove();
                    }
                    expect(writes).toEqual(writing ? [receiptPath, receiptPath] : []);
                    writes.length = 0;
                    await expect(notify()).resolves.toBe('created');
                    await expect(notify()).resolves.toBe('replayed');
                    const expectedCreates = writing || skill === 'listening' ? [noticePath] : [receiptPath, noticePath];
                    expect(writes).toEqual([...expectedCreates, ...expectedCreates]);
                    expect(await read(receiptPath)).toStrictEqual(receipt);
                    expect(await read(noticePath)).toStrictEqual({
                        id: noticeId, type: 'info', title: 'Homework submitted', message: 'Lan submitted "Practice".',
                        link: `/teacher/homework/${homeworkId}`, createdAt: submittedAt, read: false,
                    });
                    if (writing || skill === 'thcs') {
                        const conflicting = { ...receipt, ownerTeacherId: 'different_teacher' };
                        await db.ref(receiptPath).set(conflicting);
                        await expect(writing ? verify() : notify()).rejects.toThrow(writing ? 'authority_conflict' : 'homework_conflict');
                        expect(await read(receiptPath)).toStrictEqual(conflicting);
                    }
                });
            },
        );
    });
}

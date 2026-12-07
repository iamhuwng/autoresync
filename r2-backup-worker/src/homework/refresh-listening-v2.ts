import type { WorkerEnv } from '../types';
import { isLocalHomeworkEmulator, verifyFirebaseToken } from '../auth/firebase-auth';
import { getFirebaseAccessToken } from '../auth/google-oauth';

type Data = Record<string, unknown>;

const SAFE_ID = /^[A-Za-z0-9_:@.-]{1,200}$/u;

function isRecord(value: unknown): value is Data {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', Vary: 'Origin' },
    });
}

function firestoreBaseUrl(env: WorkerEnv): string {
    const emulatorHost = env.FIRESTORE_EMULATOR_HOST?.trim();
    if (emulatorHost) {
        return `http://${emulatorHost}/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
    }
    return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
}

function firestoreAuthHeader(env: WorkerEnv, accessToken: string): string {
    return env.FIRESTORE_EMULATOR_HOST?.trim() ? 'Bearer owner' : `Bearer ${accessToken}`;
}

function encodeFirestoreValue(value: unknown): Record<string, unknown> {
    if (value === null || value === undefined) return { nullValue: null };
    if (typeof value === 'boolean') return { booleanValue: value };
    if (typeof value === 'number') {
        return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    }
    if (typeof value === 'string') return { stringValue: value };
    if (Array.isArray(value)) {
        return { arrayValue: { values: value.map((item) => encodeFirestoreValue(item)) } };
    }
    if (isRecord(value)) {
        const fields: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
            if (v !== undefined) fields[k] = encodeFirestoreValue(v);
        }
        return { mapValue: { fields } };
    }
    return { stringValue: String(value) };
}

function decodeFirestoreValue(value: unknown): unknown {
    if (!isRecord(value)) return undefined;
    if ('nullValue' in value) return null;
    if ('booleanValue' in value) return Boolean(value.booleanValue);
    if ('integerValue' in value) return Number(value.integerValue);
    if ('doubleValue' in value) return Number(value.doubleValue);
    if ('stringValue' in value) return String(value.stringValue);
    if ('arrayValue' in value) {
        const arr = isRecord(value.arrayValue) && Array.isArray(value.arrayValue.values)
            ? value.arrayValue.values
            : [];
        return arr.map(decodeFirestoreValue);
    }
    if ('mapValue' in value) {
        const fields = isRecord(value.mapValue) && isRecord(value.mapValue.fields)
            ? value.mapValue.fields
            : {};
        return decodeFirestoreFields(fields);
    }
    return undefined;
}

function decodeFirestoreFields(fields: unknown): Data {
    if (!isRecord(fields)) return {};
    const out: Data = {};
    for (const [k, v] of Object.entries(fields)) {
        out[k] = decodeFirestoreValue(v);
    }
    return out;
}

function rtdbUrl(env: WorkerEnv, path: string, accessToken: string): string {
    const url = new URL(env.FIREBASE_DB_URL);
    const cleanPath = path.replace(/^\/+/u, '').replace(/\/+$/u, '');
    url.pathname = cleanPath ? `/${cleanPath}.json` : '/.json';
    if (isLocalHomeworkEmulator(env)) {
        url.searchParams.set('auth', accessToken);
    }
    return url.toString();
}

async function readRtdb<T>(env: WorkerEnv, accessToken: string, path: string): Promise<T | null> {
    const headers: Record<string, string> = isLocalHomeworkEmulator(env)
        ? {}
        : { Authorization: `Bearer ${accessToken}` };
    const response = await fetch(rtdbUrl(env, path, accessToken), { headers });
    if (!response.ok) throw new Error(`rtdb_read_failed:${response.status}`);
    return (await response.json()) as T | null;
}

async function patchRtdb(env: WorkerEnv, accessToken: string, path: string, body: Data): Promise<void> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(isLocalHomeworkEmulator(env) ? {} : { Authorization: `Bearer ${accessToken}` }),
    };
    const response = await fetch(rtdbUrl(env, path, accessToken), {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`rtdb_patch_failed:${response.status}`);
}

async function readHomeworkDoc(
    env: WorkerEnv,
    accessToken: string,
    assignmentId: string,
): Promise<{ data: Data; updateTime: string } | null> {
    const url = `${firestoreBaseUrl(env)}/homework_assignments/${encodeURIComponent(assignmentId)}`;
    const response = await fetch(url, {
        headers: { Authorization: firestoreAuthHeader(env, accessToken) },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`firestore_read_failed:${response.status}`);
    const doc = (await response.json()) as Data;
    if (typeof doc.updateTime !== 'string' || !isRecord(doc.fields)) {
        throw new Error('firestore_document_invalid');
    }
    return { data: decodeFirestoreFields(doc.fields), updateTime: doc.updateTime };
}

async function hasAnyHomeworkSubmissions(
    env: WorkerEnv,
    accessToken: string,
    assignmentId: string,
): Promise<boolean> {
    const url = `${firestoreBaseUrl(env)}:runQuery`;
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: firestoreAuthHeader(env, accessToken),
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            structuredQuery: {
                from: [{ collectionId: 'homework_submissions' }],
                where: {
                    fieldFilter: {
                        field: { fieldPath: 'homeworkId' },
                        op: 'EQUAL',
                        value: { stringValue: assignmentId },
                    },
                },
                limit: 1,
            },
        }),
    });
    if (!response.ok) throw new Error(`firestore_query_failed:${response.status}`);
    const rows = (await response.json()) as Data[];
    return Array.isArray(rows) && rows.some((row) => isRecord(row.document));
}

async function resolveRecipientStudentIds(
    env: WorkerEnv,
    accessToken: string,
    target: Data,
): Promise<string[]> {
    if (target.type === 'students' && Array.isArray(target.studentIds)) {
        return [...new Set(target.studentIds.filter((id): id is string => typeof id === 'string' && SAFE_ID.test(id)))];
    }
    if (target.type === 'class' && typeof target.classId === 'string' && SAFE_ID.test(target.classId)) {
        const classroom = await readRtdb<Data>(env, accessToken, `classes/${target.classId}`);
        const students = isRecord(classroom) && isRecord(classroom.students) ? classroom.students : {};
        const ids: string[] = [];
        for (const [key, entry] of Object.entries(students)) {
            if (isRecord(entry) && entry.status !== undefined && entry.status !== 'active') continue;
            const uid = isRecord(entry) && typeof entry.uid === 'string' && SAFE_ID.test(entry.uid) ? entry.uid : key;
            if (SAFE_ID.test(uid)) ids.push(uid);
        }
        return [...new Set(ids)];
    }
    return [];
}

async function validateTargetListeningVersion(input: {
    env: WorkerEnv;
    accessToken: string;
    materialId: string;
    newVersionId: string;
    uid: string;
    role: string;
}): Promise<{ title: string; assetIds: string[]; publicAudioEligible: boolean } | Response> {
    const { env, accessToken, materialId, newVersionId, uid, role } = input;
    const [metadata, version, projection] = await Promise.all([
        readRtdb<Data>(env, accessToken, `listening_v2/material_metadata/${materialId}`),
        readRtdb<Data>(env, accessToken, `listening_v2/versions/${newVersionId}`),
        readRtdb<Data>(env, accessToken, `listening_v2/projections/student_safe/${newVersionId}`),
    ]);
    if (
        !metadata || metadata.engine !== 'listening-v2' || metadata.testId !== materialId ||
        metadata.state !== 'published' ||
        !version || version.versionId !== newVersionId || version.testId !== materialId ||
        !isRecord(version.document) || typeof version.ownerId !== 'string' || version.ownerId !== metadata.ownerId ||
        !projection || projection.engine !== 'listening-v2' || projection.versionId !== newVersionId ||
        projection.testId !== materialId
    ) {
        return jsonResponse({ error: 'content_not_assignable', message: 'Target Listening V2 version is not an active published version.' }, 400);
    }
    const isOwner = version.ownerId === uid || role === 'super_admin';
    const isPublicLatest = metadata.visibility === 'public' && metadata.latestVersionId === newVersionId;
    if (!isOwner && !isPublicLatest) {
        return jsonResponse({ error: 'content_not_authorized', message: 'You are not authorized to assign this Listening V2 version.' }, 403);
    }

    const parts = Array.isArray(version.document.parts) ? version.document.parts : [];
    const assetIds = [...new Set<string>(
        parts
            .map((part) => {
                if (!isRecord(part) || !isRecord(part.audio)) return undefined;
                const ext = isRecord(part.audio.externalAudio) ? part.audio.externalAudio.assetId : undefined;
                return typeof ext === 'string' ? ext : part.audio.assetId;
            })
            .filter((id): id is string => typeof id === 'string' && SAFE_ID.test(id)),
    )];
    const everPublic = isRecord(metadata.everPublicVersionIds) ? metadata.everPublicVersionIds : {};
    const publicAudioEligible =
        version.publishedVisibility === 'public' ||
        everPublic[newVersionId] === true ||
        (metadata.latestVersionId === newVersionId && metadata.visibility === 'public');
    const title = String(version.document.title ?? metadata.title ?? 'Untitled Listening Test');
    return { title, assetIds, publicAudioEligible };
}

async function commitHomeworkVersionRefresh(input: {
    env: WorkerEnv;
    accessToken: string;
    assignmentId: string;
    updateTime: string;
    contentRef: Data;
    materialTitle: string;
    now: number;
}): Promise<'committed' | 'conflict'> {
    const { env, accessToken, assignmentId, updateTime, contentRef, materialTitle, now } = input;
    const docName = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/homework_assignments/${encodeURIComponent(assignmentId)}`;
    const response = await fetch(`${firestoreBaseUrl(env)}:commit`, {
        method: 'POST',
        headers: {
            Authorization: firestoreAuthHeader(env, accessToken),
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            writes: [{
                update: {
                    name: docName,
                    fields: {
                        contentRef: encodeFirestoreValue(contentRef),
                        materialTitle: encodeFirestoreValue(materialTitle),
                        updatedAt: encodeFirestoreValue(now),
                    },
                },
                updateMask: { fieldPaths: ['contentRef', 'materialTitle', 'updatedAt'] },
                currentDocument: { updateTime },
            }],
        }),
    });
    if (response.ok) return 'committed';
    const errBody = (await response.json().catch(() => null)) as Data | null;
    const status = isRecord(errBody?.error) ? String(errBody.error.status ?? '') : '';
    if ([409, 412].includes(response.status) || ['ABORTED', 'FAILED_PRECONDITION'].includes(status)) {
        return 'conflict';
    }
    throw new Error(`firestore_commit_failed:${response.status}`);
}

async function stageGrantsAndCommitRefresh(input: {
    env: WorkerEnv;
    accessToken: string;
    assignmentId: string;
    materialId: string;
    newVersionId: string;
    hw: Data;
    updateTime: string;
    contentRef: Data;
    validated: { title: string; assetIds: string[]; publicAudioEligible: boolean };
    now: number;
}): Promise<Response> {
    const { env, accessToken, assignmentId, materialId, newVersionId, hw, updateTime, contentRef, validated, now } = input;
    const target = isRecord(hw.target) ? hw.target : {};
    const studentIds = await resolveRecipientStudentIds(env, accessToken, target);
    const createdAt = Number(hw.createdAt);
    const teacherId = String(hw.createdBy);

    // Step 1: Stage additive retention + version-keyed recipient grants (NEVER overwrite oldVersionId grant).
    // Also mirror any existing top-level oldVersionId grant into versions/{oldVersionId} so a racing first start
    // can still authorize oldVersionId and hit the Firestore updateTime fence cleanly even after Step 3 runs.
    const oldVersionId = typeof contentRef.version === 'string' && SAFE_ID.test(contentRef.version)
        ? contentRef.version
        : undefined;
    const existingGrants = oldVersionId
        ? await Promise.all(studentIds.map(async (studentId) => ({
            studentId,
            raw: await readRtdb<Data>(env, accessToken, `homework_test_access/${materialId}/${studentId}/${assignmentId}`),
        })))
        : [];

    const stagedPatch: Data = {};
    for (const assetId of validated.assetIds) {
        stagedPatch[`media_assets/${assetId}/references/assignments/${assignmentId}`] = true;
    }
    const versionGrant: Data = {
        contentKind: 'ielts_listening',
        versionId: newVersionId,
        teacherId,
        createdAt,
        publicAudioEligible: validated.publicAudioEligible,
        ...(validated.assetIds.length > 0 ? { assetIds: validated.assetIds } : {}),
    };
    for (const studentId of studentIds) {
        stagedPatch[`homework_test_access/${materialId}/${studentId}/${assignmentId}/versions/${newVersionId}`] = versionGrant;
    }
    for (const { studentId, raw } of existingGrants) {
        if (!oldVersionId || !isRecord(raw) || raw.versionId !== oldVersionId) continue;
        const existingVersions = isRecord(raw.versions) ? raw.versions : {};
        if (!isRecord(existingVersions[oldVersionId])) {
            const { versions: _omit, ...legacyGrant } = raw;
            stagedPatch[`homework_test_access/${materialId}/${studentId}/${assignmentId}/versions/${oldVersionId}`] = legacyGrant;
        }
    }
    if (Object.keys(stagedPatch).length > 0) {
        await patchRtdb(env, accessToken, '', stagedPatch);
    }

    // Step 2: Atomic Firestore commit fenced by currentDocument.updateTime.
    const nextContentRef: Data = { ...contentRef, version: newVersionId, title: validated.title };
    const commitResult = await commitHomeworkVersionRefresh({
        env, accessToken, assignmentId, updateTime, contentRef: nextContentRef, materialTitle: validated.title, now,
    });
    if (commitResult === 'conflict') {
        return jsonResponse({
            error: 'already_started',
            message: 'Homework was started or modified concurrently; previous version grant remains active.',
        }, 409);
    }

    // Step 3: Best-effort refresh of top-level grant pointer after Firestore commits.
    if (studentIds.length > 0) {
        const topLevelPatch: Data = {};
        for (const studentId of studentIds) {
            const base = `homework_test_access/${materialId}/${studentId}/${assignmentId}`;
            topLevelPatch[`${base}/contentKind`] = 'ielts_listening';
            topLevelPatch[`${base}/versionId`] = newVersionId;
            topLevelPatch[`${base}/teacherId`] = teacherId;
            topLevelPatch[`${base}/createdAt`] = createdAt;
            topLevelPatch[`${base}/publicAudioEligible`] = validated.publicAudioEligible;
            topLevelPatch[`${base}/assetIds`] = validated.assetIds.length > 0 ? validated.assetIds : null;
        }
        await patchRtdb(env, accessToken, '', topLevelPatch).catch((err) => {
            console.warn('[RefreshListeningV2HW] Best-effort top-level grant refresh failed:', err);
        });
    }

    return jsonResponse({
        ok: true,
        assignmentId,
        previousVersionId: contentRef.version,
        versionId: newVersionId,
        materialTitle: validated.title,
        recipientCount: studentIds.length,
    }, 200);
}

export async function handleRefreshListeningV2HomeworkVersion(
    request: Request,
    env: WorkerEnv,
    now = Date.now(),
): Promise<Response> {
    const auth = await verifyFirebaseToken(request.headers.get('Authorization'), env);
    if (!auth.valid || !auth.uid) {
        return jsonResponse({ error: 'unauthorized', message: auth.error ?? 'Unauthorized' }, 401);
    }

    try {
        const body = await request.json().catch(() => null);
        if (!isRecord(body)) {
            return jsonResponse({ error: 'invalid_request', message: 'Invalid JSON body.' }, 400);
        }
        const assignmentId = typeof body.assignmentId === 'string' ? body.assignmentId.trim() : '';
        const newVersionId = typeof body.newVersionId === 'string' ? body.newVersionId.trim() : '';
        const expectedOldVersionId = typeof body.expectedOldVersionId === 'string' ? body.expectedOldVersionId.trim() : undefined;
        if (!SAFE_ID.test(assignmentId) || !SAFE_ID.test(newVersionId) || (expectedOldVersionId !== undefined && !SAFE_ID.test(expectedOldVersionId))) {
            return jsonResponse({ error: 'invalid_request', message: 'Missing or invalid assignmentId or newVersionId.' }, 400);
        }

        const accessToken = isLocalHomeworkEmulator(env)
            ? 'owner'
            : await getFirebaseAccessToken(env.GOOGLE_SA_KEY);
        const user = await readRtdb<Data>(env, accessToken, `users/${auth.uid}`);
        const role = String(user?.role ?? '').trim();
        if (role !== 'teacher' && role !== 'super_admin') {
            return jsonResponse({ error: 'teacher_required', message: 'Teacher role is required.' }, 403);
        }

        const [hwDoc, hasSubmissions] = await Promise.all([
            readHomeworkDoc(env, accessToken, assignmentId),
            hasAnyHomeworkSubmissions(env, accessToken, assignmentId),
        ]);
        if (!hwDoc) {
            return jsonResponse({ error: 'homework_not_found', message: 'Homework assignment not found.' }, 404);
        }
        const hw = hwDoc.data;
        if (hw.createdBy !== auth.uid && role !== 'super_admin') {
            return jsonResponse({ error: 'forbidden', message: 'Only the assignment owner can refresh its version.' }, 403);
        }
        if (hw.archived === true) {
            return jsonResponse({ error: 'homework_archived', message: 'Archived homework cannot be refreshed.' }, 409);
        }
        const contentRef = isRecord(hw.contentRef) ? hw.contentRef : {};
        const materialId = typeof hw.materialId === 'string' ? hw.materialId : '';
        if (
            contentRef.contentKind !== 'ielts_listening' ||
            contentRef.source !== 'listening-v2' ||
            !SAFE_ID.test(materialId) ||
            contentRef.contentId !== materialId
        ) {
            return jsonResponse({ error: 'not_listening_v2', message: 'Homework is not a Listening V2 assignment.' }, 400);
        }

        const stats = isRecord(hw.stats) ? hw.stats : {};
        if (Number(stats.started ?? 0) !== 0 || hasSubmissions) {
            return jsonResponse({ error: 'already_started', message: 'Homework has already been started by a student.' }, 409);
        }
        if (expectedOldVersionId && contentRef.version !== expectedOldVersionId) {
            return jsonResponse({
                error: 'version_conflict',
                message: 'Homework version already changed; refusing stale refresh.',
            }, 409);
        }
        if (contentRef.version === newVersionId) {
            return jsonResponse({ ok: true, alreadyCurrent: true, assignmentId, versionId: newVersionId }, 200);
        }

        const validated = await validateTargetListeningVersion({
            env, accessToken, materialId, newVersionId, uid: auth.uid, role,
        });
        if (validated instanceof Response) return validated;

        return await stageGrantsAndCommitRefresh({
            env, accessToken, assignmentId, materialId, newVersionId, hw, updateTime: hwDoc.updateTime, contentRef, validated, now,
        });
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to refresh homework version.';
        console.error('[RefreshListeningV2HW] Error:', message);
        return jsonResponse({ error: 'refresh_failed', message: 'Failed to refresh homework version.' }, 500);
    }
}

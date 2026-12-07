import { readListeningDatabaseValue, type ListeningDeliveryWorkerEnv } from './listening-delivery.ts';
import {
  FirebaseRtdbRestClient,
  getFirebaseServiceAccountAccessToken,
  mintListeningV2CourseStudentToken,
} from './listening-authoring/rtdb.ts';
import { clean, fail, isRecord, type Data, type ListeningV2SubmitRepository } from './listening-v2-submit-contract.ts';

interface FirestoreDocument {
  readonly data: Data;
  readonly updateTime: string;
}

const decodeFirestoreValue = (value: Data): unknown =>
  'stringValue' in value
    ? value.stringValue
    : 'booleanValue' in value
      ? value.booleanValue
      : 'integerValue' in value
        ? Number(value.integerValue)
        : 'doubleValue' in value
          ? Number(value.doubleValue)
          : 'timestampValue' in value
            ? value.timestampValue
            : isRecord(value.mapValue)
              ? decodeFirestoreFields(value.mapValue.fields)
              : isRecord(value.arrayValue)
                ? (value.arrayValue.values ?? []).map(decodeFirestoreValue)
                : null;

const decodeFirestoreFields = (fields: Data = {}): Data =>
  Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [field, decodeFirestoreValue(value)]),
  );

const encodeFirestoreValue = (value: any): Data =>
  value === null
    ? { nullValue: null }
    : typeof value === 'string'
      ? { stringValue: value }
      : typeof value === 'boolean'
        ? { booleanValue: value }
        : typeof value === 'number'
          ? Number.isInteger(value)
            ? { integerValue: String(value) }
            : { doubleValue: value }
          : Array.isArray(value)
            ? { arrayValue: { values: value.map(encodeFirestoreValue) } }
            : { mapValue: { fields: encodeFirestoreFields(value) } };

const encodeFirestoreFields = (data: Data): Data =>
  Object.fromEntries(
    Object.entries(data).map(([field, value]) => [field, encodeFirestoreValue(value)]),
  );

export function createDefaultListeningV2SubmitRepository(
  env: ListeningDeliveryWorkerEnv,
  fetchImpl: typeof fetch = globalThis.fetch,
  getAccessToken?: () => Promise<string>,
): ListeningV2SubmitRepository {
  const client = new FirebaseRtdbRestClient({
    env,
    fetchImpl,
    ...(getAccessToken ? { getAccessToken } : {}),
  });
  const isLocalEmulator =
    env.LOCAL_EMULATOR_AUTH === 'true' &&
    env.FIREBASE_PROJECT_ID === 'demo-luyentap-local' &&
    typeof env.FIRESTORE_EMULATOR_URL === 'string' &&
    /^http:\/\/localhost:[1-9][0-9]{1,4}$/u.test(env.FIRESTORE_EMULATOR_URL);
  const firestoreOrigin = isLocalEmulator
    ? env.FIRESTORE_EMULATOR_URL
    : 'https://firestore.googleapis.com';
  const resolveToken =
    getAccessToken ??
    (() => (isLocalEmulator ? Promise.resolve('owner') : getFirebaseServiceAccountAccessToken(env)));
  const documentName = (path: string) =>
    `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;

  const firestoreFetch = async (path: string, init: RequestInit = {}) =>
    fetchImpl(`${firestoreOrigin}/v1/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await resolveToken()}`,
        'Content-Type': 'application/json',
      },
    });

  const readDocument = async (path: string): Promise<FirestoreDocument> => {
    const response = await firestoreFetch(documentName(path));
    if (!response.ok) {
      fail('listening_v2_homework_read_failed', response.status === 404 ? 404 : 503);
    }
    const value = (await response.json()) as Data;
    if (!value.updateTime || !isRecord(value.fields)) {
      fail('listening_v2_homework_invalid', 500);
    }
    return { data: decodeFirestoreFields(value.fields), updateTime: value.updateTime };
  };

  return {
    read: (path, query) => query ? client.readValue(path, query) : readListeningDatabaseValue(env, path),
    readWithEtag: (path) => client.readWithEtag(path),
    createIfUnchanged: (path, value, etag) => client.writeIfMatch(path, value, etag),
    update: (updates) => client.patchAdminMultiLocation(updates),
    commitCourseM4Submit: async ({ studentId, placementId, draftSubmissionId, resultId, updates }) => {
      const token = await mintListeningV2CourseStudentToken(
        env,
        studentId,
        { op: 'm4_submit', pid: placementId, sid: studentId, subId: draftSubmissionId, resId: resultId },
        fetchImpl,
      );
      const studentClient = new FirebaseRtdbRestClient({
        env,
        fetchImpl,
        firebaseAuthToken: true,
        getFirebaseAuthToken: async () => token,
      });
      await studentClient.patchMultiLocation(
        Object.entries(updates).map(([path, value]) => ({ path, value })),
      );
    },
    commitCourseM5Submit: async ({ studentId, placementId, attemptId, resultId, enrollmentId, updates }) => {
      const token = await mintListeningV2CourseStudentToken(
        env,
        studentId,
        { op: 'm5_submit', pid: placementId, sid: studentId, attId: attemptId, resId: resultId, enrId: enrollmentId },
        fetchImpl,
      );
      const studentClient = new FirebaseRtdbRestClient({
        env,
        fetchImpl,
        firebaseAuthToken: true,
        getFirebaseAuthToken: async () => token,
      });
      await studentClient.patchMultiLocation(
        Object.entries(updates).map(([path, value]) => ({ path, value })),
      );
    },
    completeHomework: (input) => completeHomework(input, { readDocument, firestoreFetch, documentName, projectId: env.FIREBASE_PROJECT_ID }),
  };
}

async function completeHomework(
  { request, result }: Parameters<ListeningV2SubmitRepository['completeHomework']>[0],
  { readDocument, firestoreFetch, documentName, projectId }: {
    readDocument: (path: string) => Promise<FirestoreDocument>;
    firestoreFetch: (path: string, init?: RequestInit) => Promise<Response>;
    documentName: (path: string) => string;
    projectId?: string;
  },
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [submission, assignment] = await Promise.all([
      readDocument(`homework_submissions/${request.submissionId}`),
      readDocument(`homework_assignments/${request.homeworkId}`),
    ]);
    const current = submission.data;
    const resolvedVersion =
      current.listeningVersionId ?? assignment.data.contentRef?.version;
    if (
      current.studentId !== result.studentId ||
      current.homeworkId !== request.homeworkId ||
      current.teacherId !== result.teacherId ||
      assignment.data.createdBy !== result.teacherId ||
      (resolvedVersion && resolvedVersion !== request.versionId) ||
      assignment.data.materialId !== request.testId
    ) {
      fail('listening_v2_homework_changed', 409);
    }
    if (['submitted', 'graded'].includes(current.status)) {
      if (current.resultId !== result.resultId) {
        fail('listening_v2_homework_already_submitted', 409);
      }
      return;
    }
    if (current.status !== 'in_progress') {
      fail('listening_v2_homework_changed', 409);
    }

    const homework = assignment.data;
    const dueDate =
      homework.studentOverrides?.[result.studentId]?.dueDate ??
      homework.scheduling?.dueDate;
    const isLate = Number.isFinite(Number(dueDate)) && result.submittedAt > Number(dueDate);
    const submissionUpdate = clean({
      status: 'submitted',
      submittedAt: result.submittedAt,
      resultId: result.resultId,
      score: result.totalScore,
      totalScore: result.totalScore,
      maxScore: result.maxScore,
      percentage: result.percentage,
      bandScore: result.bandScore,
      timeSpent: result.timeElapsed,
      isLate,
      integrity: result.listeningIntegrity,
      ...(result.listeningAttemptsNullified ? { attemptsNullified: true } : {}),
    });
    const stats: Data = {
      ...(homework.stats ?? {}),
      submitted: Number(homework.stats?.submitted ?? 0) + 1,
      lateSubmissions: Number(homework.stats?.lateSubmissions ?? 0) + (isLate ? 1 : 0),
    };
    if (Number(stats.totalAssigned) > 0) {
      stats.completionRate = Math.round(
        (stats.submitted / Number(stats.totalAssigned)) * 100,
      );
    }

    const response = await firestoreFetch(
      `projects/${projectId}/databases/(default)/documents:commit`,
      {
        method: 'POST',
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: documentName(`homework_submissions/${request.submissionId}`),
                fields: encodeFirestoreFields(submissionUpdate),
              },
              updateMask: { fieldPaths: Object.keys(submissionUpdate) },
              currentDocument: { updateTime: submission.updateTime },
            },
            {
              update: {
                name: documentName(`homework_assignments/${request.homeworkId}`),
                fields: encodeFirestoreFields({ stats }),
              },
              updateMask: { fieldPaths: ['stats'] },
              currentDocument: { updateTime: assignment.updateTime },
            },
          ],
        }),
      },
    );
    if (response.ok) return;
    const error = (await response.json().catch(() => null)) as Data | null;
    if (
      ![409, 412].includes(response.status) &&
      !['ABORTED', 'FAILED_PRECONDITION'].includes(error?.error?.status)
    ) {
      fail('listening_v2_homework_write_failed', 503);
    }
  }
  fail('listening_v2_homework_changed', 409);
}

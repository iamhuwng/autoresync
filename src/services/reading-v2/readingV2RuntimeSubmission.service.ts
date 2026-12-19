// Reading V2 runtime submission client: sends projection-bound answers to a trusted endpoint only.
// The browser must not fetch canonical snapshots, answer keys, or write scored results directly.
import { auth } from '../firebase';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { READING_V2_ENGINE } from '../../config/readingV2FeatureFlags';
import {
  createTelemetryRequestId,
  telemetryAdapter,
  withCorrelatedRequestHeaders,
} from '../telemetryAdapter';
import type { ReadingV2LaunchSurface } from './readingV2LaunchIntegration.service';
import type { IntegrityReport } from '../../types/integrity.types';
import { resolveUploadSignerWorkerOrigin } from '../homeworkAssignmentClient';
import { homeworkServerAuthorityEnabled, isV2AttemptId } from '../homeworkAttemptClient';

export type ReadingV2ClientAnswerValue = string | readonly string[];

export interface ReadingV2RuntimeSubmissionAnswer {
  readonly interactionId: string;
  readonly taskGroupId: string;
  readonly visibleNumber: number;
  readonly value: ReadingV2ClientAnswerValue;
}

export interface ReadingV2RuntimeSubmissionPayload {
  readonly projectionId: string;
  readonly sourceSnapshotVersionId: string;
  readonly materialId?: string;
  readonly answers: readonly ReadingV2RuntimeSubmissionAnswer[];
  readonly integrityReport?: IntegrityReport | null;
}

export interface ReadingV2RuntimeSubmissionContext {
  readonly surface: ReadingV2LaunchSurface;
  readonly sessionCode?: string;
  readonly homeworkId?: string;
  readonly attemptId?: string;
  readonly timeElapsed?: number;
  readonly inlineBatch?: Record<string, unknown>;
  readonly courseId?: string;
  readonly classId?: string;
  readonly moduleId?: string;
  readonly assignmentId?: string;
  readonly sourceName?: string;
}

export interface ReadingV2TrustedSubmissionRequest {
  readonly deliveryEngine: typeof READING_V2_ENGINE;
  readonly projectionId: string;
  readonly sourceSnapshotVersionId: string;
  readonly materialId?: string;
  readonly answers: readonly {
    readonly interactionId: string;
    readonly taskGroupId: string;
    readonly displayNumber: number;
    readonly value: ReadingV2ClientAnswerValue;
  }[];
  readonly integrityReport?: IntegrityReport | null;
  readonly context: ReadingV2RuntimeSubmissionContext;
}

export interface ReadingV2RuntimeSubmissionResult {
  readonly resultId: string;
  readonly attemptId?: string;
  readonly totalScore?: number;
  readonly maxScore?: number;
  readonly percentage?: number;
}

export class ReadingV2TrustedSubmissionUnavailableError extends Error {
  constructor() {
    super('Trusted Reading V2 submission endpoint is not configured.');
    this.name = 'ReadingV2TrustedSubmissionUnavailableError';
  }
}

export class ReadingV2TrustedSubmissionAuthError extends Error {
  constructor() {
    super('Sign in is required before submitting Reading V2 answers.');
    this.name = 'ReadingV2TrustedSubmissionAuthError';
  }
}

export const buildDefaultReadingV2SubmissionEndpoint = (input: {
  readonly projectId?: string;
  readonly region?: string;
  readonly useLocalEmulator?: boolean;
  readonly emulatorOrigin?: string;
}): string => {
  const projectId = input.projectId?.trim();
  const region = input.region?.trim() || 'us-central1';

  if (!projectId || !input.useLocalEmulator) {
    return '';
  }

  const emulatorOrigin = input.emulatorOrigin?.trim() || 'http://127.0.0.1:5001';
  return `${emulatorOrigin}/${projectId}/${region}/readingV2Submit`;
};

export const READING_V2_SUBMISSION_ENDPOINT =
  typeof import.meta.env.VITE_READING_V2_SUBMISSION_ENDPOINT === 'string'
    && import.meta.env.VITE_READING_V2_SUBMISSION_ENDPOINT.trim().length > 0
    ? import.meta.env.VITE_READING_V2_SUBMISSION_ENDPOINT.trim()
    : buildDefaultReadingV2SubmissionEndpoint({
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      useLocalEmulator: import.meta.env.DEV,
      emulatorOrigin: import.meta.env.VITE_READING_V2_SUBMISSION_EMULATOR_ORIGIN,
    });

export const isReadingV2RuntimeSubmissionConfigured = (
  endpoint = READING_V2_SUBMISSION_ENDPOINT,
  surface?: ReadingV2LaunchSurface,
): boolean => {
  if (surface === 'homework' && homeworkServerAuthorityEnabled()) {
    return resolveUploadSignerWorkerOrigin().trim().length > 0;
  }
  return endpoint.trim().length > 0;
};

export const buildReadingV2TrustedSubmissionRequest = (input: {
  readonly payload: ReadingV2RuntimeSubmissionPayload;
  readonly context: ReadingV2RuntimeSubmissionContext;
}): ReadingV2TrustedSubmissionRequest => ({
  deliveryEngine: READING_V2_ENGINE,
  projectionId: input.payload.projectionId,
  sourceSnapshotVersionId: input.payload.sourceSnapshotVersionId,
  materialId: input.payload.materialId,
  answers: input.payload.answers.map((answer) => ({
    interactionId: answer.interactionId,
    taskGroupId: answer.taskGroupId,
    displayNumber: answer.visibleNumber,
    value: answer.value,
  })),
  integrityReport: input.payload.integrityReport ?? null,
  context: input.context,
});

const readResponseBody = async (response: Response): Promise<unknown> => {
  const text = await response.text();

  if (!text.trim()) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
};

const parseSubmissionResponse = (body: unknown): ReadingV2RuntimeSubmissionResult => {
  const record = body && typeof body === 'object'
    ? body as {
      resultId?: unknown;
      attemptId?: unknown;
      totalScore?: unknown;
      maxScore?: unknown;
      percentage?: unknown;
    }
    : {};

  if (typeof record.resultId !== 'string' || record.resultId.trim().length === 0) {
    throw new Error('Trusted Reading V2 submission endpoint returned no result id.');
  }

  return {
    resultId: record.resultId,
    attemptId: typeof record.attemptId === 'string' ? record.attemptId : undefined,
    totalScore: typeof record.totalScore === 'number' ? record.totalScore : undefined,
    maxScore: typeof record.maxScore === 'number' ? record.maxScore : undefined,
    percentage: typeof record.percentage === 'number' ? record.percentage : undefined,
  };
};

const isBrowserOffline = (): boolean =>
  typeof navigator !== 'undefined' && navigator.onLine === false;

export const submitReadingV2RuntimeAttempt = async (input: {
  readonly payload: ReadingV2RuntimeSubmissionPayload;
  readonly context: ReadingV2RuntimeSubmissionContext;
  readonly endpoint?: string;
  readonly fetchImpl?: typeof fetch;
  readonly getIdToken?: () => Promise<string | null | undefined>;
}): Promise<ReadingV2RuntimeSubmissionResult> => {
  const useServerHomeworkAuthority =
    !input.endpoint
    && input.context.surface === 'homework'
    && homeworkServerAuthorityEnabled()
    && isV2AttemptId(input.context.attemptId);
  const endpoint = useServerHomeworkAuthority
    ? `${resolveUploadSignerWorkerOrigin().replace(/\/+$/u, '')}/api/homework/reading-v2/submit`
    : (input.endpoint ?? READING_V2_SUBMISSION_ENDPOINT);

  if (!isReadingV2RuntimeSubmissionConfigured(endpoint, input.context.surface)) {
    throw new ReadingV2TrustedSubmissionUnavailableError();
  }

  const token = await (
    input.getIdToken
      ? input.getIdToken()
      : auth.currentUser?.getIdToken()
  );

  if (!token) {
    throw new ReadingV2TrustedSubmissionAuthError();
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  const requestId = createTelemetryRequestId('reading-v2');
  const startedAtMs = Date.now();
  const wasOfflineBeforeSend = isBrowserOffline();

  telemetryAdapter.recordAttemptSubmitStarted({
    engine: 'reading-v2',
    feature: FEATURE_IDS.testTaking,
    requestId,
    attributes: {
      surface: input.context.surface,
      answerCount: input.payload.answers.length,
    },
  });

  const headers = withCorrelatedRequestHeaders(
    endpoint,
    {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    requestId,
  );

  let response: Response;
  try {
    const requestPayload = useServerHomeworkAuthority
      ? {
        ...buildReadingV2TrustedSubmissionRequest({
          payload: { ...input.payload, integrityReport: null },
          context: input.context,
        }),
        attemptId: input.context.attemptId,
        homeworkId: input.context.homeworkId,
        ...(typeof input.context.timeElapsed === 'number' && Number.isFinite(input.context.timeElapsed)
          ? { timeElapsed: Math.max(0, Math.round(input.context.timeElapsed)) }
          : {}),
        ...(input.context.inlineBatch ? { inlineBatch: input.context.inlineBatch } : {}),
      }
      : buildReadingV2TrustedSubmissionRequest(input);
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestPayload),
    });
  } catch (error) {
    if (!wasOfflineBeforeSend && !isBrowserOffline()) {
      telemetryAdapter.recordAttemptSubmitFailure({
        engine: 'reading-v2',
        feature: FEATURE_IDS.testTaking,
        requestId,
        error,
        code: 'transport_failure',
        durationMs: Date.now() - startedAtMs,
        attributes: {
          surface: input.context.surface,
        },
      });
    }
    throw error;
  }

  const body = await readResponseBody(response);

  if (!response.ok) {
    const message = body && typeof body === 'object' && 'message' in body
      ? String((body as { message?: unknown }).message)
      : 'Trusted Reading V2 submission failed.';
    const failureError = new Error(message);
    const status = typeof response.status === 'number' ? response.status : undefined;
    const isExpectedClientRejection = status !== undefined && status >= 400 && status < 500;
    if (!isExpectedClientRejection && !wasOfflineBeforeSend && !isBrowserOffline()) {
      const responseCode =
        body && typeof body === 'object' && 'code' in body && typeof (body as { code?: unknown }).code === 'string'
          ? (body as { code: string }).code
          : `http_${status ?? 'unknown'}`;
      telemetryAdapter.recordAttemptSubmitFailure({
        engine: 'reading-v2',
        feature: FEATURE_IDS.testTaking,
        requestId,
        error: failureError,
        code: responseCode,
        status,
        durationMs: Date.now() - startedAtMs,
        attributes: {
          surface: input.context.surface,
        },
      });
    }
    throw failureError;
  }

  try {
    const result = parseSubmissionResponse(body);
    telemetryAdapter.recordAttemptSubmitSuccess({
      engine: 'reading-v2',
      feature: FEATURE_IDS.testTaking,
      requestId,
      durationMs: Date.now() - startedAtMs,
      attributes: {
        surface: input.context.surface,
      },
    });
    return result;
  } catch (error) {
    if (!wasOfflineBeforeSend && !isBrowserOffline()) {
      telemetryAdapter.recordAttemptSubmitFailure({
        engine: 'reading-v2',
        feature: FEATURE_IDS.testTaking,
        requestId,
        error,
        code: 'invalid_response',
        status: typeof response.status === 'number' ? response.status : 502,
        durationMs: Date.now() - startedAtMs,
        attributes: {
          surface: input.context.surface,
        },
      });
    }
    throw error;
  }
};

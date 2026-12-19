import type { WritingTimelinePoint } from '../../../../shared/integrity/assessmentIntegrity.types.ts';
import {
  validateAttemptResetRequest,
  validateAttemptStartRequest,
  validateIntegrityBatch,
  validateStudentIntegrityPurgeRequest,
  type HomeworkAttemptResetRequest,
  type HomeworkAttemptStartRequest,
  type HomeworkGuardFlags,
  type IntegrityBatchEvent,
  type StudentIntegrityPurgeRequest,
} from './contracts.ts';
import {
  createHomeworkIntegrityRepository,
  HomeworkIntegrityError,
  type HomeworkAttemptBatchOutput,
  type HomeworkAttemptResetOutput,
  type HomeworkAttemptStartOutput,
  type HomeworkIntegrityRepository,
  type HomeworkIntegrityRepositoryEnv,
} from './repository.ts';

const MAX_BODY_BYTES = 64 * 1024;

export interface HomeworkIntegrityWorkerEnvironment {
  readonly [key: string]: unknown;
}

export interface HomeworkAttemptStartResponse {
  readonly attemptId: string;
  readonly mode: 'open' | 'monitored';
  readonly expireAt?: number;
  readonly guardFlags?: HomeworkGuardFlags;
  readonly shuffleSeed?: string;
  readonly attemptToken?: string;
}

export interface HomeworkIntegrityWorkerHandlers {
  readonly purge: (input: {
    readonly request: StudentIntegrityPurgeRequest;
    readonly uid: string;
    readonly env: HomeworkIntegrityWorkerEnvironment;
    readonly now: number;
  }) => Promise<{ readonly cursor?: string; readonly hasMore: boolean; readonly deleted: number }>;
  readonly reset: (input: {
    readonly request: HomeworkAttemptResetRequest;
    readonly uid: string;
    readonly env: HomeworkIntegrityWorkerEnvironment;
    readonly now: number;
  }) => Promise<HomeworkAttemptResetOutput>;
  readonly start: (input: {
    readonly request: HomeworkAttemptStartRequest;
    readonly uid: string;
    readonly env: HomeworkIntegrityWorkerEnvironment;
    readonly now: number;
  }) => Promise<HomeworkAttemptStartOutput>;
  readonly batch: (input: {
    readonly attemptId: string;
    readonly batchId: string;
    readonly clientId: string;
    readonly seq: number;
    readonly events: readonly IntegrityBatchEvent[];
    readonly writingPoints?: readonly WritingTimelinePoint[];
    readonly chainHash: string;
    readonly uid: string;
    readonly env: HomeworkIntegrityWorkerEnvironment;
    readonly now: number;
  }) => Promise<HomeworkAttemptBatchOutput>;
}

const json = (body: unknown, status = 200): { body: unknown; init: ResponseInit } => ({
  body,
  init: { status, headers: { 'Cache-Control': 'no-store' } },
});

const readJson = async (request: Request): Promise<unknown> => {
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new Error('invalid_content_type');
  }
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) throw new Error('body_too_large');
  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    throw new Error('invalid_json');
  }
};

export function createHomeworkIntegrityWorkerHandlers(
  handlers: Partial<HomeworkIntegrityWorkerHandlers> & {
    readonly repositoryFactory?: (env: HomeworkIntegrityRepositoryEnv) => HomeworkIntegrityRepository;
    readonly fetchImpl?: typeof fetch;
  } = {},
): HomeworkIntegrityWorkerHandlers {
  const repository = (env: HomeworkIntegrityWorkerEnvironment): HomeworkIntegrityRepository =>
    handlers.repositoryFactory?.(env as HomeworkIntegrityRepositoryEnv)
    ?? createHomeworkIntegrityRepository(env as HomeworkIntegrityRepositoryEnv, handlers.fetchImpl);
  return {
    purge: handlers.purge ?? (async ({ request, uid, env, now }) => repository(env).purge({ ...request, uid, now })),
    reset: handlers.reset ?? (async ({ request, uid, env, now }) => repository(env).reset({ ...request, uid, now })),
    start: handlers.start ?? (async ({ request, uid, env, now }) => repository(env).start({ request, uid, now })),
    batch: handlers.batch ?? (async ({ attemptId, batchId, clientId, seq, events, writingPoints, chainHash, uid, env, now }) =>
      repository(env).batch({ attemptId, batchId, clientId, seq, events, writingPoints, chainHash, uid, now })),
  };
}

export async function handleStudentIntegrityPurge(input: {
  readonly request: Request;
  readonly env: HomeworkIntegrityWorkerEnvironment;
  readonly uid: string;
  readonly now?: number;
  readonly handlers: HomeworkIntegrityWorkerHandlers;
}): Promise<{ body: unknown; init: ResponseInit }> {
  if (input.request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const request = validateStudentIntegrityPurgeRequest(await readJson(input.request));
    return json(await input.handlers.purge({ request, env: input.env, uid: input.uid, now: input.now ?? Date.now() }));
  } catch (error) {
    if (error instanceof HomeworkIntegrityError) return json({ error: error.code }, error.status);
    if (error instanceof Error && error.message === 'body_too_large') {
      return json({ error: 'body_too_large' }, 413);
    }
    if (error instanceof Error && ['invalid_content_type', 'invalid_json', 'invalid_purge'].includes(error.message)) {
      return json({ error: 'invalid_purge' }, 400);
    }
    return json({ error: 'homework_integrity_unavailable' }, 503);
  }
}

export async function handleHomeworkAttemptReset(input: {
  readonly request: Request;
  readonly env: HomeworkIntegrityWorkerEnvironment;
  readonly uid: string;
  readonly now?: number;
  readonly handlers: HomeworkIntegrityWorkerHandlers;
}): Promise<{ body: unknown; init: ResponseInit }> {
  if (input.request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const request = validateAttemptResetRequest(await readJson(input.request));
    return json(await input.handlers.reset({ request, env: input.env, uid: input.uid, now: input.now ?? Date.now() }));
  } catch (error) {
    if (error instanceof HomeworkIntegrityError) return json({ error: error.code }, error.status);
    if (error instanceof Error && error.message === 'body_too_large') {
      return json({ error: 'body_too_large' }, 413);
    }
    if (error instanceof Error && ['invalid_content_type', 'invalid_json', 'invalid_reset'].includes(error.message)) {
      return json({ error: 'invalid_reset' }, 400);
    }
    return json({ error: 'homework_integrity_unavailable' }, 503);
  }
}

export async function handleHomeworkAttemptStart(input: {
  readonly request: Request;
  readonly env: HomeworkIntegrityWorkerEnvironment;
  readonly uid: string;
  readonly now?: number;
  readonly handlers: HomeworkIntegrityWorkerHandlers;
}): Promise<{ body: unknown; init: ResponseInit }> {
  if (input.request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const request = validateAttemptStartRequest(await readJson(input.request));
    return json(await input.handlers.start({ request, env: input.env, uid: input.uid, now: input.now ?? Date.now() }));
  } catch (error) {
    if (error instanceof HomeworkIntegrityError) return json({ error: error.code }, error.status);
    if (error instanceof Error && error.message === 'body_too_large') {
      return json({ error: 'body_too_large' }, 413);
    }
    if (error instanceof Error && ['invalid_content_type', 'invalid_json', 'invalid_request'].includes(error.message)) {
      return json({ error: 'invalid_request' }, 400);
    }
    return json({ error: 'homework_integrity_unavailable' }, 503);
  }
}

export async function handleHomeworkIntegrityBatch(input: {
  readonly request: Request;
  readonly env: HomeworkIntegrityWorkerEnvironment;
  readonly uid: string;
  readonly now?: number;
  readonly handlers: HomeworkIntegrityWorkerHandlers;
}): Promise<{ body: unknown; init: ResponseInit }> {
  if (input.request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const value = validateIntegrityBatch(await readJson(input.request));
    return json(await input.handlers.batch({ ...value, uid: input.uid, env: input.env, now: input.now ?? Date.now() }));
  } catch (error) {
    if (error instanceof HomeworkIntegrityError) return json({ error: error.code }, error.status);
    if (error instanceof Error && error.message === 'body_too_large') {
      return json({ error: 'body_too_large' }, 413);
    }
    if (error instanceof Error && ['invalid_content_type', 'invalid_json', 'invalid_batch'].includes(error.message)) {
      return json({ error: 'invalid_batch' }, 400);
    }
    return json({ error: 'homework_integrity_unavailable' }, 503);
  }
}

import type {
  OpaqueBookResultAddress,
  OpaqueResultTarget,
} from '../../../src/constants/resultHandleCodec.ts';
import {
  BookResultVisibilityError,
  assertBookResultGroupVisible,
  resolveBookResultVisibility,
} from '../upload-worker/book-results/authorization.ts';
import { bookResultGroupsPath } from '../upload-worker/book-results/repository.ts';
import type {
  BookHomeworkReadAuthority,
  BookResultContextReadAuthority,
  BookResultGroupSummary,
  BookResultReadScope,
  BookResultViewerRole,
} from '../upload-worker/book-results/types.ts';
import { bookHomeworkRecipientAuthorityId } from '../upload-worker/book-homework/identity.ts';
import {
  ResultHandlesUpstreamError,
  getResultHandlesServiceAccessToken,
} from './oauth.ts';
import type {
  AuthorizationOutcome,
  ResultHandlesDataAccess,
  ResultHandlesWorkerEnv,
} from './types.ts';

const FIRESTORE_DOC_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const INACTIVE_USER_STATUSES = new Set(['blocked', 'inactive', 'suspended']);

export class SubrequestBudgetExceededError extends Error {
  constructor(readonly used: number, readonly limit: number, readonly label: string) {
    super(`subrequest_budget_exceeded:${used}/${limit}:${label}`);
    this.name = 'SubrequestBudgetExceededError';
  }
}

export class SubrequestBudget {
  private usedCount = 0;

  constructor(readonly limit = 40) {}

  get used(): number {
    return this.usedCount;
  }

  remaining(): number {
    return Math.max(0, this.limit - this.usedCount);
  }

  canAfford(cost: number): boolean {
    return this.usedCount + cost <= this.limit;
  }

  charge(label: string): void {
    if (this.usedCount >= this.limit) {
      throw new SubrequestBudgetExceededError(this.usedCount, this.limit, label);
    }
    this.usedCount += 1;
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
);

const decodeFirestoreField = (value: unknown): unknown => {
  const data = asRecord(value);
  if (!data) return undefined;
  if (typeof data.stringValue === 'string') return data.stringValue;
  if (typeof data.integerValue === 'string') return Number(data.integerValue);
  if (typeof data.doubleValue === 'number') return data.doubleValue;
  if (Object.prototype.hasOwnProperty.call(data, 'nullValue')) return null;
  if (typeof data.booleanValue === 'boolean') return data.booleanValue;
  if (data.mapValue) return decodeFirestoreFields(asRecord(data.mapValue)?.fields);
  if (data.arrayValue) {
    const values = asRecord(data.arrayValue)?.values;
    return Array.isArray(values) ? values.map(decodeFirestoreField) : [];
  }
  return undefined;
};

const decodeFirestoreFields = (value: unknown): Record<string, unknown> => {
  const record = asRecord(value);
  if (!record) return {};
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    out[key] = decodeFirestoreField(entry);
  }
  return out;
};

const validateFirebaseDbUrl = (rawUrl: unknown): string => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ResultHandlesUpstreamError('firebase_db_url_missing', 503);
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ResultHandlesUpstreamError('firebase_db_url_invalid', 503);
  }
  if (
    parsed.protocol !== 'https:'
    || parsed.search
    || parsed.hash
    || !/(?:firebaseio\.com|firebasedatabase\.app)$/u.test(parsed.hostname)
  ) {
    throw new ResultHandlesUpstreamError('firebase_db_url_invalid', 503);
  }
  return parsed.toString().replace(/\/+$/u, '');
};

const validateFirebaseProjectId = (rawProjectId: unknown): string => {
  if (typeof rawProjectId !== 'string' || !/^[a-z0-9-]{4,64}$/u.test(rawProjectId.trim())) {
    throw new ResultHandlesUpstreamError('firebase_project_id_invalid', 503);
  }
  return rawProjectId.trim();
};

export const createProductionResultHandlesDataAccess = (input: {
  readonly env: ResultHandlesWorkerEnv;
  readonly fetchImpl: typeof fetch;
  readonly now: () => number;
  readonly chargeSubrequest: (label: string) => void;
}): ResultHandlesDataAccess => {
  const dbBaseUrl = validateFirebaseDbUrl(input.env.FIREBASE_DB_URL);
  const projectId = validateFirebaseProjectId(input.env.FIREBASE_PROJECT_ID);

  const getAccessToken = () => getResultHandlesServiceAccessToken({
    env: input.env,
    fetchImpl: input.fetchImpl,
    now: input.now,
    chargeSubrequest: input.chargeSubrequest,
  });

  return {
    async readRtdbResultIdAsCaller(resultId: string, callerIdToken: string) {
      input.chargeSubrequest('rtdb_caller_result_id');
      const url = `${dbBaseUrl}/test_results/${encodeURIComponent(resultId)}/resultId.json?auth=${encodeURIComponent(callerIdToken)}`;
      let response: Response;
      try {
        response = await input.fetchImpl.call(globalThis, url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          redirect: 'manual',
        });
      } catch {
        throw new ResultHandlesUpstreamError('rtdb_upstream_unreachable', 503);
      }

      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => {});
        return { status: response.status, value: null };
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        throw new ResultHandlesUpstreamError(`rtdb_upstream_status_${response.status}`, 503);
      }

      try {
        const value = await response.json();
        return { status: 200, value };
      } catch {
        throw new ResultHandlesUpstreamError('rtdb_response_invalid_json', 503);
      }
    },

    async readFirestoreWritingSubmission(docId: string) {
      const accessToken = await getAccessToken();
      input.chargeSubrequest('firestore_writing_submission');
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/writing_submissions/${encodeURIComponent(docId)}`;
      let response: Response;
      try {
        response = await input.fetchImpl.call(globalThis, url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          redirect: 'manual',
        });
      } catch {
        throw new ResultHandlesUpstreamError('firestore_upstream_unreachable', 503);
      }

      if (response.status === 404) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        throw new ResultHandlesUpstreamError(`firestore_upstream_status_${response.status}`, 503);
      }

      try {
        const payload = asRecord(await response.json());
        if (!payload) return null;
        return decodeFirestoreFields(payload.fields);
      } catch {
        throw new ResultHandlesUpstreamError('firestore_response_invalid_json', 503);
      }
    },

    async readRtdbAsService(path: string) {
      const accessToken = await getAccessToken();
      input.chargeSubrequest('rtdb_service_read');
      const encodedPath = path
        .split('/')
        .filter((segment) => segment.length > 0)
        .map((segment) => encodeURIComponent(segment))
        .join('/');
      const url = `${dbBaseUrl}/${encodedPath}.json`;
      let response: Response;
      try {
        response = await input.fetchImpl.call(globalThis, url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          redirect: 'manual',
        });
      } catch {
        throw new ResultHandlesUpstreamError('rtdb_service_unreachable', 503);
      }

      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        throw new ResultHandlesUpstreamError(`rtdb_service_status_${response.status}`, 503);
      }

      try {
        return (await response.json()) ?? null;
      } catch {
        throw new ResultHandlesUpstreamError('rtdb_service_invalid_json', 503);
      }
    },
  };
};

interface NormalizedViewerProfile {
  readonly role: string;
  readonly active: boolean;
}

const normalizeViewerProfile = (raw: unknown): NormalizedViewerProfile | null => {
  const record = asRecord(raw);
  if (!record) return null;
  const role = typeof record.role === 'string' ? record.role : '';
  const status = typeof record.status === 'string' ? record.status : '';
  const active = !INACTIVE_USER_STATUSES.has(status) && record.disabled !== true;
  return { role, active };
};

const isEnrollmentExpired = (expiresAt: unknown, nowMs: number): boolean => {
  if (expiresAt === undefined || expiresAt === null || expiresAt === 0) return false;
  if (typeof expiresAt === 'number') {
    return !Number.isFinite(expiresAt) || expiresAt <= nowMs;
  }
  if (typeof expiresAt === 'string') {
    const parsed = Date.parse(expiresAt);
    return !Number.isFinite(parsed) || parsed <= nowMs;
  }
  return true;
};

export class RequestAuthorizationSession {
  private viewerProfilePromise: Promise<NormalizedViewerProfile | null> | null = null;
  private readonly homeworkAuthorityCache = new Map<string, Promise<BookHomeworkReadAuthority | null>>();
  private readonly contextAuthorityCache = new Map<string, Promise<BookResultContextReadAuthority | null>>();

  constructor(
    private readonly input: {
      readonly uid: string;
      readonly callerIdToken: string;
      readonly request: Request;
      readonly env: ResultHandlesWorkerEnv;
      readonly dataAccess: ResultHandlesDataAccess;
      readonly budget: SubrequestBudget;
      readonly now: () => number;
    },
  ) {}

  private homeworkCacheKey(bookId: string, studentId: string, homeworkId: string): string {
    return `${bookId}\0${studentId}\0${homeworkId}`;
  }

  private contextCacheKey(
    contextKind: 'public' | 'course' | 'class',
    bookId: string,
    studentId: string,
    contextId: string,
  ): string {
    return `${contextKind}\0${bookId}\0${studentId}\0${contextId}`;
  }

  /**
   * Worst-case subrequest cost estimate for dynamic `mint-batch` admission control.
   * Accounts for per-request memoized viewer role and homework/context authorities.
   */
  estimateWorstCaseSubrequests(target: OpaqueResultTarget): number {
    if (target.kind === 'rtdb_result') {
      return 2;
    }
    const { bookId, studentId, homeworkId, contextKind, contextId } = target.address;
    const viewerCost = this.viewerProfilePromise ? 0 : 1;
    if (homeworkId) {
      const cached = this.homeworkAuthorityCache.has(this.homeworkCacheKey(bookId, studentId, homeworkId));
      return viewerCost + (cached ? 1 : 4);
    }
    if (contextKind && contextId) {
      const cached = this.contextAuthorityCache.has(
        this.contextCacheKey(contextKind, bookId, studentId, contextId),
      );
      return viewerCost + (cached ? 1 : 4);
    }
    return viewerCost + 1;
  }

  private getViewerProfile(): Promise<NormalizedViewerProfile | null> {
    if (!this.viewerProfilePromise) {
      this.viewerProfilePromise = this.input.dataAccess
        .readRtdbAsService(`users/${this.input.uid}`)
        .then(normalizeViewerProfile);
    }
    return this.viewerProfilePromise;
  }

  async authorizeTarget(target: OpaqueResultTarget): Promise<AuthorizationOutcome> {
    if (target.kind === 'rtdb_result') {
      return this.authorizeRtdbResult(target.resultId);
    }
    return this.authorizeBookResult(target.address);
  }

  private async authorizeRtdbResult(resultId: string): Promise<AuthorizationOutcome> {
    const rtdbResult = await this.input.dataAccess.readRtdbResultIdAsCaller(
      resultId,
      this.input.callerIdToken,
    );

    if (rtdbResult.status === 200) {
      if (rtdbResult.value === resultId) {
        return { ok: true };
      }
      if (rtdbResult.value === null && FIRESTORE_DOC_ID_PATTERN.test(resultId)) {
        return this.authorizeFirestoreWritingFallback(resultId, 200);
      }
      return { ok: false, status: 404, code: 'not_found' };
    }

    if (rtdbResult.status === 401 || rtdbResult.status === 403) {
      if (FIRESTORE_DOC_ID_PATTERN.test(resultId)) {
        return this.authorizeFirestoreWritingFallback(resultId, rtdbResult.status);
      }
      return { ok: false, status: 403, code: 'forbidden' };
    }

    throw new ResultHandlesUpstreamError(`rtdb_unexpected_status_${rtdbResult.status}`, 503);
  }

  private async authorizeFirestoreWritingFallback(
    docId: string,
    rtdbStatus: number,
  ): Promise<AuthorizationOutcome> {
    const doc = await this.input.dataAccess.readFirestoreWritingSubmission(docId);
    if (!doc) {
      return rtdbStatus === 200
        ? { ok: false, status: 404, code: 'not_found' }
        : { ok: false, status: 403, code: 'forbidden' };
    }

    const viewer = await this.getViewerProfile();
    if (!viewer || !viewer.active) {
      return { ok: false, status: 403, code: 'forbidden' };
    }

    const context = asRecord(doc.context);
    const uid = this.input.uid;
    const allowed = viewer.role === 'super_admin'
      || doc.studentId === uid
      || context?.assigningTeacherId === uid
      || context?.selectedTeacherId === uid;

    return allowed ? { ok: true } : { ok: false, status: 403, code: 'forbidden' };
  }

  private resolveHomeworkAuthorityMemoized(
    bookId: string,
    studentId: string,
    homeworkId: string,
  ): Promise<BookHomeworkReadAuthority | null> {
    const key = this.homeworkCacheKey(bookId, studentId, homeworkId);
    const existing = this.homeworkAuthorityCache.get(key);
    if (existing) return existing;

    const promise = this.loadHomeworkAuthority(bookId, studentId, homeworkId);
    this.homeworkAuthorityCache.set(key, promise);
    return promise;
  }

  private async loadHomeworkAuthority(
    bookId: string,
    studentId: string,
    homeworkId: string,
  ): Promise<BookHomeworkReadAuthority | null> {
    const current = asRecord(
      await this.input.dataAccess.readRtdbAsService(`book_delivery/scopes/${studentId}/${homeworkId}/current`),
    );
    if (
      !current
      || current.status !== 'active'
      || current.recipientId !== studentId
      || current.contextId !== homeworkId
      || typeof current.bindingId !== 'string'
      || !current.bindingId
      || typeof current.bindingRevision !== 'number'
    ) {
      return null;
    }

    const [recordRaw, sagaRaw] = await Promise.all([
      this.input.dataAccess.readRtdbAsService(
        `book_delivery/scopes/${studentId}/${homeworkId}/records/${current.bindingId}`,
      ),
      this.input.dataAccess.readRtdbAsService(`book_homework/operations/${homeworkId}`),
    ]);

    const record = asRecord(recordRaw);
    const binding = asRecord(record?.binding);
    const recipient = asRecord(binding?.recipient);
    const context = asRecord(binding?.context);
    const book = asRecord(binding?.book);
    const issuer = asRecord(binding?.issuer);

    if (
      !record
      || record.status !== 'active'
      || !binding
      || binding.status !== 'active'
      || binding.schemaVersion !== 3
      || binding.bindingId !== current.bindingId
      || binding.revision !== current.bindingRevision
      || recipient?.recipientKind !== 'student'
      || recipient?.recipientId !== studentId
      || context?.kind !== 'homework'
      || context?.contextId !== homeworkId
      || context?.recipientId !== studentId
      || book?.bookId !== bookId
      || typeof issuer?.ownerId !== 'string'
      || !issuer.ownerId
      || issuer.ownerId !== context?.ownerId
    ) {
      return null;
    }

    const ownerId = issuer.ownerId;
    const saga = asRecord(sagaRaw);
    if (
      !saga
      || saga.assignmentId !== homeworkId
      || saga.contextId !== homeworkId
      || saga.ownerId !== ownerId
      || saga.state !== 'committed'
      || saga.visibility !== 'committed'
      || saga.manifestVersionId !== book.manifestVersionId
      || saga.publicationId !== book.publicationId
      || saga.publicationRevision !== book.publicationRevision
    ) {
      return null;
    }

    const rawRecipients = saga.recipients;
    let committedRecipient: Record<string, unknown> | null = null;
    if (Array.isArray(rawRecipients)) {
      committedRecipient = asRecord(
        rawRecipients.find((entry) => asRecord(entry)?.recipientId === studentId),
      );
    } else {
      committedRecipient = asRecord(asRecord(rawRecipients)?.[studentId]);
    }

    const expectedAuthorityId = bookHomeworkRecipientAuthorityId(homeworkId, studentId);
    if (
      !committedRecipient
      || committedRecipient.recipientId !== studentId
      || committedRecipient.state !== 'committed'
      || committedRecipient.bindingId !== binding.bindingId
      || (committedRecipient.bindingRevision !== undefined && committedRecipient.bindingRevision !== binding.revision)
      || committedRecipient.authorityId !== expectedAuthorityId
    ) {
      return null;
    }

    return {
      homeworkId,
      bookId,
      ownerId,
      studentIds: [studentId],
      status: 'current',
    };
  }

  private resolveContextAuthorityMemoized(
    contextKind: 'public' | 'course' | 'class',
    bookId: string,
    studentId: string,
    contextId: string,
  ): Promise<BookResultContextReadAuthority | null> {
    const key = this.contextCacheKey(contextKind, bookId, studentId, contextId);
    const existing = this.contextAuthorityCache.get(key);
    if (existing) return existing;

    const promise = this.loadContextAuthority(contextKind, bookId, studentId, contextId);
    this.contextAuthorityCache.set(key, promise);
    return promise;
  }

  private async loadContextAuthority(
    contextKind: 'public' | 'course' | 'class',
    bookId: string,
    studentId: string,
    contextId: string,
  ): Promise<BookResultContextReadAuthority | null> {
    const current = asRecord(
      await this.input.dataAccess.readRtdbAsService(`book_delivery/scopes/${studentId}/${contextId}/current`),
    );
    if (
      !current
      || current.status !== 'active'
      || current.recipientId !== studentId
      || current.contextId !== contextId
      || typeof current.bindingId !== 'string'
      || !current.bindingId
      || typeof current.bindingRevision !== 'number'
    ) {
      return null;
    }

    const record = asRecord(
      await this.input.dataAccess.readRtdbAsService(
        `book_delivery/scopes/${studentId}/${contextId}/records/${current.bindingId}`,
      ),
    );
    const binding = asRecord(record?.binding);
    const recipient = asRecord(binding?.recipient);
    const context = asRecord(binding?.context);
    const book = asRecord(binding?.book);
    const issuer = asRecord(binding?.issuer);

    if (
      !record
      || record.status !== 'active'
      || !binding
      || binding.status !== 'active'
      || binding.schemaVersion !== 3
      || binding.bindingId !== current.bindingId
      || binding.revision !== current.bindingRevision
      || recipient?.recipientKind !== 'student'
      || recipient?.recipientId !== studentId
      || context?.kind !== contextKind
      || context?.contextId !== contextId
      || context?.recipientId !== studentId
      || book?.bookId !== bookId
      || typeof issuer?.ownerId !== 'string'
      || !issuer.ownerId
      || issuer.ownerId !== context?.ownerId
    ) {
      return null;
    }

    const ownerId = issuer.ownerId;

    if (contextKind === 'public') {
      const projection = asRecord(
        await this.input.dataAccess.readRtdbAsService(`material_catalog/public_book_projections/${bookId}`),
      );
      if (
        !projection
        || projection.bookId !== bookId
        || projection.visibility !== 'public-library-published'
        || projection.status !== 'ready'
      ) {
        return null;
      }
      return { contextKind, contextId, bookId, studentId, ownerId };
    }

    if (contextKind === 'course') {
      const courseId = typeof context.courseId === 'string' ? context.courseId : '';
      if (!courseId) return null;
      const enrollment = asRecord(
        await this.input.dataAccess.readRtdbAsService(`course_book_authority/enrollments/${courseId}/${studentId}`),
      );
      if (
        !enrollment
        || enrollment.status !== 'active'
        || isEnrollmentExpired(enrollment.expiresAt, this.input.now())
      ) {
        return null;
      }
      return { contextKind, contextId, bookId, studentId, ownerId };
    }

    // contextKind === 'class'
    const classLocator = asRecord(context.classLocator);
    const classId = typeof classLocator?.classId === 'string' ? classLocator.classId : '';
    const classPlacementId = typeof classLocator?.classPlacementId === 'string' ? classLocator.classPlacementId : '';
    if (!classId || !classPlacementId) return null;

    const classRecord = asRecord(
      await this.input.dataAccess.readRtdbAsService(`classes/${classId}`),
    );
    if (!classRecord || classRecord.status === 'deleted') {
      return null;
    }
    const students = asRecord(classRecord.students);
    const membership = asRecord(students?.[studentId]);
    if (!membership || (membership.status !== undefined && membership.status !== 'active')) {
      return null;
    }
    const bookLocks = asRecord(classRecord.book_locks);
    const lockRecord = asRecord(bookLocks?.[classPlacementId]);
    if (lockRecord?.locked === true || lockRecord?.status === 'locked') {
      return null;
    }
    return { contextKind, contextId, bookId, studentId, ownerId };
  }

  private async authorizeBookResult(address: OpaqueBookResultAddress): Promise<AuthorizationOutcome> {
    const viewer = await this.getViewerProfile();
    if (!viewer || !viewer.active) {
      return { ok: false, status: 403, code: 'forbidden' };
    }
    // Exact parity with book-results/production-composition.ts:636:
    // super_admin maps to effective 'teacher' role (still strictly subject to ownerId === uid).
    const bookViewerRole: BookResultViewerRole | null =
      viewer.role === 'student'
        ? 'student'
        : viewer.role === 'teacher' || viewer.role === 'super_admin'
          ? 'teacher'
          : null;
    if (!bookViewerRole) {
      return { ok: false, status: 403, code: 'forbidden' };
    }

    const scope: BookResultReadScope = {
      bookId: address.bookId,
      studentId: address.studentId,
      ...(address.homeworkId !== undefined ? { homeworkId: address.homeworkId } : {}),
      ...(address.contextKind !== undefined && address.contextId !== undefined
        ? { contextKind: address.contextKind, contextId: address.contextId }
        : {}),
    };

    let visibility;
    try {
      visibility = await resolveBookResultVisibility({
        uid: this.input.uid,
        request: this.input.request,
        env: this.input.env,
        scope,
        resolveViewerRole: () => bookViewerRole,
        resolveHomeworkAuthorities: async ({ homeworkIds }) => {
          const entries = await Promise.all(
            homeworkIds.map(async (hwId) => [
              hwId,
              await this.resolveHomeworkAuthorityMemoized(address.bookId, address.studentId, hwId),
            ] as const),
          );
          return Object.fromEntries(entries);
        },
        resolveContextAuthority: async (requestedScope) => {
          if (
            (requestedScope.contextKind !== 'public'
              && requestedScope.contextKind !== 'course'
              && requestedScope.contextKind !== 'class')
            || !requestedScope.contextId
          ) {
            return null;
          }
          return this.resolveContextAuthorityMemoized(
            requestedScope.contextKind,
            requestedScope.bookId,
            requestedScope.studentId,
            requestedScope.contextId,
          );
        },
      });
    } catch (error) {
      if (error instanceof BookResultVisibilityError) {
        if (error.status === 503) {
          throw new ResultHandlesUpstreamError(error.code, 503);
        }
        return { ok: false, status: 403, code: 'forbidden' };
      }
      throw error;
    }

    const groupsPath = bookResultGroupsPath(scope);
    const rawGroup = asRecord(
      await this.input.dataAccess.readRtdbAsService(`${groupsPath}/${address.groupKey}`),
    );
    if (!rawGroup || rawGroup.groupKey !== address.groupKey || !Array.isArray(rawGroup.contexts)) {
      return { ok: false, status: 404, code: 'not_found' };
    }

    try {
      assertBookResultGroupVisible(
        visibility,
        { ...scope, groupKey: address.groupKey },
        rawGroup as unknown as BookResultGroupSummary,
      );
    } catch (error) {
      if (error instanceof BookResultVisibilityError) {
        return { ok: false, status: 403, code: 'forbidden' };
      }
      throw error;
    }

    return { ok: true };
  }
}

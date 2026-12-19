import type { OpaqueResultTarget } from '../../../src/constants/resultHandleCodec.ts';

export interface RateLimiterBinding {
  limit(input: { key: string }): Promise<{ success: boolean }> | { success: boolean };
}

export interface ResultHandlesWorkerEnv extends Record<string, unknown> {
  readonly FIREBASE_PROJECT_ID?: unknown;
  readonly FIREBASE_DB_URL?: unknown;
  readonly FIREBASE_WEB_API_KEY?: unknown;
  readonly RESULT_HANDLES_ALLOWED_ORIGINS?: unknown;
  readonly SPARE_ALLOWED_LOCALHOST_PORTS?: unknown;
  readonly RESULT_HANDLES_SERVICE_IDENTITY?: unknown;
  readonly RESULT_HANDLES_GOOGLE_SA_KEY?: unknown;
  readonly RESULT_HANDLE_KEYRING?: unknown;
  readonly RESULT_HANDLES_RATE_LIMITER?: RateLimiterBinding;
}

export interface FirebaseIdentityResult {
  readonly valid: boolean;
  readonly uid?: string;
  readonly reason?: string;
}

export interface FirebaseVerifier {
  verifyToken?: (
    token: string,
    env: ResultHandlesWorkerEnv,
  ) => Promise<FirebaseIdentityResult> | FirebaseIdentityResult;
  verifyAuthorizationHeader: (
    header: string | null,
    env: ResultHandlesWorkerEnv,
  ) => Promise<FirebaseIdentityResult> | FirebaseIdentityResult;
}

export type AuthorizationOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 403 | 404; readonly code: 'forbidden' | 'not_found' };

export interface ResultHandlesDataAccess {
  /**
   * 1-subrequest caller-token RTDB scalar leaf check:
   * GET ${FIREBASE_DB_URL}/test_results/${resultId}/resultId.json?auth=${callerIdToken}
   */
  readRtdbResultIdAsCaller(
    resultId: string,
    callerIdToken: string,
  ): Promise<{ readonly status: number; readonly value: unknown }>;
  /**
   * Trusted SA Firestore document read for `writing_submissions/${docId}`.
   * Returns `null` on 404.
   */
  readFirestoreWritingSubmission(docId: string): Promise<Record<string, unknown> | null>;
  /**
   * Trusted SA RTDB read for `users/${uid}`, `book_delivery/...`, `book_homework/...`,
   * `book_result_read_models/...`, `material_catalog/...`, `course_book_authority/...`, `classes/...`.
   */
  readRtdbAsService(path: string): Promise<unknown>;
}

export interface ResultHandlesWorkerOptions {
  readonly firebaseVerifier?: FirebaseVerifier;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly subrequestBudgetLimit?: number;
  readonly rateLimit?: (
    keys: readonly [string, string],
    env: ResultHandlesWorkerEnv,
  ) => Promise<boolean>;
  readonly createDataAccess?: (
    env: ResultHandlesWorkerEnv,
    fetchImpl: typeof fetch,
    chargeSubrequest: (label: string) => void,
  ) => ResultHandlesDataAccess;
}

export interface BatchAuthorizationSummary {
  readonly target: OpaqueResultTarget;
  readonly outcome: AuthorizationOutcome;
}

/**
 * rtdbAccessLost.ts — PRD-0040 Task 3.3 (FR-035)
 *
 * Utility to detect RTDB PERMISSION_DENIED errors, which indicate
 * that access to a result has been revoked while the shell is open.
 *
 * Used by: ResultSlidePanel, ResultDetailModal
 */

/**
 * Returns true if the error indicates access revocation or denied authorization:
 * RTDB `PERMISSION_DENIED` / `permission_denied`, Firestore `permission-denied`,
 * or HTTP `401` / `403` status codes.
 */
export function isPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;

  if (typeof error === 'object') {
    const record = error as {
      code?: unknown;
      status?: unknown;
      statusCode?: unknown;
      message?: unknown;
      response?: { status?: unknown };
    };

    const numericCandidates = [
      record.status,
      record.statusCode,
      record.code,
      record.response?.status,
    ];
    for (const candidate of numericCandidates) {
      if (candidate === 401 || candidate === 403 || candidate === '401' || candidate === '403') {
        return true;
      }
    }

    const code = typeof record.code === 'string' ? record.code.toLowerCase() : '';
    if (
      code.includes('permission_denied')
      || code.includes('permission-denied')
      || code === 'unauthorized'
      || code === 'forbidden'
    ) {
      return true;
    }

    const msg = typeof record.message === 'string' ? record.message : '';
    const lowerMsg = msg.toLowerCase();
    if (
      lowerMsg.includes('permission_denied')
      || lowerMsg.includes('permission-denied')
    ) {
      return true;
    }
    return false;
  }

  const lower = String(error).toLowerCase();
  return lower.includes('permission_denied') || lower.includes('permission-denied');
}

/** Access-lost state type used by shell components */
export interface AccessLostState {
  isAccessLost: boolean;
  reason: 'permission_denied' | 'deleted' | null;
}

export const ACCESS_LOST_INITIAL: AccessLostState = {
  isAccessLost: false,
  reason: null,
};

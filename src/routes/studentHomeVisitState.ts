export interface ResumeBootstrapLocationState {
  intentionalHomeVisit?: boolean;
  homeVisitNonce?: string;
}

/**
 * Per-page-load token: resets automatically on browser reload (preserving cold-start recovery),
 * while allowing intentional in-app Home navigation to bypass repeated auto-redirects (HM-9).
 */
export const STUDENT_HOME_PAGE_LOAD_NONCE = `home-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function buildIntentionalHomeVisitState(): ResumeBootstrapLocationState {
  return {
    intentionalHomeVisit: true,
    homeVisitNonce: STUDENT_HOME_PAGE_LOAD_NONCE,
  };
}

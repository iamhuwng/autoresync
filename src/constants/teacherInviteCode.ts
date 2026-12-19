/**
 * Canonical Teacher Invite Code Validation Leaf
 *
 * Pure zero-DOM / zero-React / zero-Firebase module shared directly between
 * the frontend route query parser, invitation client, and the Cloudflare
 * teacher-invite redemption Worker.
 */

export const TEACHER_INVITE_CODE_PATTERN = /^[A-Z0-9]{4,32}$/u;

export function normalizeTeacherInviteCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  return TEACHER_INVITE_CODE_PATTERN.test(upper) ? upper : null;
}

import { ref, get, set, update, serverTimestamp } from 'firebase/database';
import { auth, database } from './firebase';
import { normalizeTeacherInviteCode } from '../constants/teacherInviteCode';
import { DEFAULT_R2_UPLOAD_WORKER_URL, trimWorkerEndpoint } from './r2WorkerEndpoint';

export const TEACHER_INVITE_PERMISSION_DENIED_MESSAGE =
  'Self-service teacher invite activation is currently restricted. Please contact an administrator to activate your teacher account.';

const TEACHER_INVITE_ERROR_MESSAGES = {
  invalid_code: 'Invalid invitation code. Please check the code and try again.',
  invite_not_found: 'Invalid invitation code',
  invite_revoked: 'This invitation code has been revoked',
  invite_expired: 'This invitation code has expired',
  invite_already_redeemed: 'This code has already been used',
  invite_claim_in_progress: 'This invitation code is currently being processed. Please try again in a moment.',
  invite_unavailable: 'This invitation code is no longer available.',
  already_elevated: 'Your account already has teacher or administrator access.',
  forbidden_role: 'Only student accounts can redeem a teacher invitation code.',
  account_inactive: 'This account is not active. Please contact an administrator.',
  profile_incomplete: 'Please finish setting up your account profile before redeeming an invitation code.',
  rate_limited: 'Too many attempts. Please wait a moment and try again.',
  restoring: 'System maintenance is in progress. Please try again shortly.',
  unauthorized: 'Your session has expired. Please sign in again and retry.',
  upgrade_failed: 'We could not upgrade your account right now. Your invitation code was not used. Please try again.',
  origin_denied: TEACHER_INVITE_PERMISSION_DENIED_MESSAGE,
  PERMISSION_DENIED: TEACHER_INVITE_PERMISSION_DENIED_MESSAGE,
  teacher_invite_unavailable: 'Teacher invite activation is temporarily unavailable. Please try again later.',
};

function resolveTeacherInviteWorkerUrl() {
  const configured = String(import.meta.env.VITE_R2_UPLOAD_WORKER_URL || '').trim();
  return trimWorkerEndpoint(configured || DEFAULT_R2_UPLOAD_WORKER_URL);
}

function mapTeacherInviteErrorMessage(code) {
  return TEACHER_INVITE_ERROR_MESSAGES[code] || TEACHER_INVITE_ERROR_MESSAGES.teacher_invite_unavailable;
}

/**
 * Generate a unique 6-character invitation code
 * Format: ABC123 (3 uppercase letters + 3 digits)
 */
function generateInviteCode() {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';
  
  let code = '';
  for (let i = 0; i < 3; i++) {
    code += letters.charAt(Math.floor(Math.random() * letters.length));
  }
  for (let i = 0; i < 3; i++) {
    code += digits.charAt(Math.floor(Math.random() * digits.length));
  }
  
  return code;
}

/**
 * Check if an invite code already exists
 */
async function codeExists(code) {
  const codeRef = ref(database, `invitations/${code}`);
  const snapshot = await get(codeRef);
  return snapshot.exists();
}

/**
 * Generate a unique teacher invitation code
 * @param {string} adminUid - UID of the Super Admin creating the invite
 * @param {number} expiresInDays - Number of days until code expires (default: 7)
 * @returns {Promise<{success: boolean, code?: string, error?: string}>}
 */
export async function generateTeacherInvite(adminUid, expiresInDays = 7) {
  try {
    // Generate unique code (retry if collision)
    let code;
    let attempts = 0;
    const maxAttempts = 10;
    
    do {
      code = generateInviteCode();
      attempts++;
      if (attempts > maxAttempts) {
        return { success: false, error: 'Failed to generate unique code' };
      }
    } while (await codeExists(code));
    
    // Calculate expiration timestamp
    const expiresAt = Date.now() + (expiresInDays * 24 * 60 * 60 * 1000);
    
    // Store invitation in database
    const inviteData = {
      code,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      expiresAt,
      status: 'active', // active, redeemed, expired
      redeemedBy: null,
      redeemedAt: null
    };
    
    const inviteRef = ref(database, `invitations/${code}`);
    await set(inviteRef, inviteData);
    
    return { success: true, code };
  } catch (error) {
    console.error('Error generating invite:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Redeem a teacher invitation code via the server-side Cloudflare Worker.
 * Never performs direct client RTDB reads or writes on /invitations or /users/$uid/role.
 * @param {string} code - The invitation code
 * @param {string} [_userUid] - Unused legacy parameter kept for caller compatibility
 * @returns {Promise<{success: boolean, alreadyRedeemedByCaller?: boolean, code?: string, error?: string}>}
 */
export async function redeemTeacherInvite(code, _userUid) {
  const normalizedCode = normalizeTeacherInviteCode(code);
  if (!normalizedCode) {
    return {
      success: false,
      code: 'invalid_code',
      error: mapTeacherInviteErrorMessage('invalid_code'),
    };
  }

  const currentUser = auth?.currentUser;
  if (!currentUser || typeof currentUser.getIdToken !== 'function') {
    return {
      success: false,
      code: 'unauthorized',
      error: mapTeacherInviteErrorMessage('unauthorized'),
    };
  }

  let idToken;
  try {
    idToken = await currentUser.getIdToken();
  } catch (error) {
    console.error('Error retrieving Firebase ID token for invite redemption:', error);
    return {
      success: false,
      code: 'unauthorized',
      error: mapTeacherInviteErrorMessage('unauthorized'),
    };
  }

  if (!idToken) {
    return {
      success: false,
      code: 'unauthorized',
      error: mapTeacherInviteErrorMessage('unauthorized'),
    };
  }

  const workerBaseUrl = resolveTeacherInviteWorkerUrl();
  if (!workerBaseUrl) {
    return {
      success: false,
      code: 'teacher_invite_unavailable',
      error: mapTeacherInviteErrorMessage('teacher_invite_unavailable'),
    };
  }

  let response;
  try {
    response = await fetch(`${workerBaseUrl}/auth/teacher-invite/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ code: normalizedCode }),
    });
  } catch (error) {
    console.error('Error reaching teacher invite redemption Worker:', error);
    return {
      success: false,
      code: 'teacher_invite_unavailable',
      error: 'Could not reach the invitation service. Please check your connection and try again.',
    };
  }

  let payload = {};
  try {
    payload = (await response.json()) || {};
  } catch {
    payload = {};
  }

  if (response.ok && payload.success === true) {
    return {
      success: true,
      ...(payload.alreadyRedeemedByCaller ? { alreadyRedeemedByCaller: true } : {}),
    };
  }

  const errorCode = typeof payload.code === 'string' && payload.code.trim()
    ? payload.code.trim()
    : (response.status === 401
      ? 'unauthorized'
      : response.status === 403
        ? 'forbidden_role'
        : response.status === 429
          ? 'rate_limited'
          : 'teacher_invite_unavailable');

  return {
    success: false,
    code: errorCode,
    error: mapTeacherInviteErrorMessage(errorCode),
  };
}

/**
 * Get all invitations created by a Super Admin
 * @param {string} adminUid - UID of the Super Admin
 * @returns {Promise<Array>} Array of invitation objects
 */
export async function getInvitationsByAdmin(adminUid) {
  try {
    const invitesRef = ref(database, 'invitations');
    const snapshot = await get(invitesRef);
    
    if (!snapshot.exists()) {
      return [];
    }
    
    const allInvites = snapshot.val();
    const adminInvites = Object.entries(allInvites)
      .filter(([_, invite]) => invite.createdBy === adminUid)
      .map(([code, invite]) => ({ ...invite, code }))
      .sort((a, b) => b.createdAt - a.createdAt); // Most recent first
    
    return adminInvites;
  } catch (error) {
    console.error('Error fetching invitations:', error);
    return [];
  }
}

/**
 * Revoke/deactivate an invitation code
 * @param {string} code - The invitation code to revoke
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function revokeInvitation(code) {
  try {
    const inviteRef = ref(database, `invitations/${code}`);
    const snapshot = await get(inviteRef);
    
    if (!snapshot.exists()) {
      return { success: false, error: 'Invitation not found' };
    }
    
    await update(inviteRef, {
      status: 'revoked',
      revokedAt: serverTimestamp()
    });
    
    return { success: true };
  } catch (error) {
    console.error('Error revoking invitation:', error);
    return { success: false, error: error.message };
  }
}

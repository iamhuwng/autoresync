import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  generateTeacherInvite,
  redeemTeacherInvite,
  getInvitationsByAdmin,
  revokeInvitation,
  TEACHER_INVITE_PERMISSION_DENIED_MESSAGE,
} from '../../services/invitationService';
import * as firebaseDatabase from 'firebase/database';

const { mockAuth } = vi.hoisted(() => ({
  mockAuth: {
    currentUser: null as { uid: string; getIdToken: ReturnType<typeof vi.fn> } | null,
  },
}));

// Mock Firebase Database & Auth
vi.mock('firebase/database');
vi.mock('../../services/firebase', () => ({
  database: {},
  auth: mockAuth,
}));

describe('invitationService', () => {
  let mockRef: any;
  let mockGet: any;
  let mockSet: any;
  let mockUpdate: any;
  let mockServerTimestamp: any;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockRef = vi.fn().mockReturnValue({});
    mockGet = vi.fn();
    mockSet = vi.fn();
    mockUpdate = vi.fn();
    mockServerTimestamp = vi.fn().mockReturnValue({ '.sv': 'timestamp' });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mockAuth.currentUser = {
      uid: 'user-uid-456',
      getIdToken: vi.fn().mockResolvedValue('firebase-id-token-123'),
    };

    vi.mocked(firebaseDatabase.ref).mockImplementation(mockRef);
    vi.mocked(firebaseDatabase.get).mockImplementation(mockGet);
    vi.mocked(firebaseDatabase.set).mockImplementation(mockSet);
    vi.mocked(firebaseDatabase.update).mockImplementation(mockUpdate);
    vi.mocked(firebaseDatabase.serverTimestamp).mockImplementation(mockServerTimestamp);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('generateTeacherInvite', () => {
    it('should generate a unique 6-character invite code', async () => {
      // Mock that code doesn't exist
      mockGet.mockResolvedValue({
        exists: () => false,
        val: () => null
      });

      mockSet.mockResolvedValue(undefined);

      const result = await generateTeacherInvite('admin-uid-123', 7);

      expect(result.success).toBe(true);
      expect(result.code).toBeDefined();
      expect(result.code?.length).toBe(6);
      expect(/^[A-Z]{3}[0-9]{3}$/.test(result.code!)).toBe(true);
    });

    it('should retry if code collision occurs', async () => {
      let callCount = 0;
      
      // First call: code exists, second call: code doesn't exist
      mockGet.mockImplementation(() => {
        callCount++;
        return Promise.resolve({
          exists: () => callCount === 1,
          val: () => callCount === 1 ? { code: 'ABC123' } : null
        });
      });

      mockSet.mockResolvedValue(undefined);

      const result = await generateTeacherInvite('admin-uid-123', 7);

      expect(result.success).toBe(true);
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('should store invitation with correct data structure', async () => {
      mockGet.mockResolvedValue({
        exists: () => false,
        val: () => null
      });

      mockSet.mockResolvedValue(undefined);

      const adminUid = 'admin-uid-123';
      const expiresInDays = 7;

      await generateTeacherInvite(adminUid, expiresInDays);

      expect(mockSet).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          createdBy: adminUid,
          status: 'active',
          redeemedBy: null,
          redeemedAt: null
        })
      );
    });

    it('should fail after max retry attempts', async () => {
      // Always return that code exists
      mockGet.mockResolvedValue({
        exists: () => true,
        val: () => ({ code: 'ABC123' })
      });

      const result = await generateTeacherInvite('admin-uid-123', 7);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Failed to generate unique code');
    });
  });

  describe('redeemTeacherInvite', () => {
    it('redeems via POST /auth/teacher-invite/redeem with Bearer ID token and normalized code without any client RTDB reads or writes', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const result = await redeemTeacherInvite('  abc123  ', 'user-uid-456');

      expect(result).toEqual({ success: true });
      expect(mockAuth.currentUser?.getIdToken).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toMatch(/\/auth\/teacher-invite\/redeem$/);
      expect(init).toMatchObject({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer firebase-id-token-123',
        },
        body: JSON.stringify({ code: 'ABC123' }),
      });

      // Zero client RTDB access during redemption!
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockSet).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('preserves alreadyRedeemedByCaller on idempotent Worker success', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, alreadyRedeemedByCaller: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const result = await redeemTeacherInvite('ABC123');

      expect(result).toEqual({ success: true, alreadyRedeemedByCaller: true });
    });

    it('rejects malformed or too-short codes locally before calling fetch', async () => {
      const result = await redeemTeacherInvite('AB!', 'user-uid-456');

      expect(result).toEqual({
        success: false,
        code: 'invalid_code',
        error: 'Invalid invitation code. Please check the code and try again.',
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('returns unauthorized when auth.currentUser is missing', async () => {
      mockAuth.currentUser = null;

      const result = await redeemTeacherInvite('ABC123');

      expect(result).toEqual({
        success: false,
        code: 'unauthorized',
        error: 'Your session has expired. Please sign in again and retry.',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['invite_not_found', 404, 'Invalid invitation code'],
      ['invite_revoked', 410, 'This invitation code has been revoked'],
      ['invite_expired', 410, 'This invitation code has expired'],
      ['invite_already_redeemed', 409, 'This code has already been used'],
      ['invite_claim_in_progress', 409, 'This invitation code is currently being processed. Please try again in a moment.'],
      ['already_elevated', 409, 'Your account already has teacher or administrator access.'],
      ['forbidden_role', 403, 'Only student accounts can redeem a teacher invitation code.'],
      ['account_inactive', 403, 'This account is not active. Please contact an administrator.'],
      ['profile_incomplete', 409, 'Please finish setting up your account profile before redeeming an invitation code.'],
      ['rate_limited', 429, 'Too many attempts. Please wait a moment and try again.'],
      ['restoring', 503, 'System maintenance is in progress. Please try again shortly.'],
      ['unauthorized', 401, 'Your session has expired. Please sign in again and retry.'],
      ['upgrade_failed', 503, 'We could not upgrade your account right now. Your invitation code was not used. Please try again.'],
      ['origin_denied', 403, TEACHER_INVITE_PERMISSION_DENIED_MESSAGE],
    ])('maps structured Worker error code %s cleanly', async (code, status, expectedError) => {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ code }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const result = await redeemTeacherInvite('ABC123');

      expect(result).toEqual({
        success: false,
        code,
        error: expectedError,
      });
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('returns structured unavailable error when network fetch fails', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      const result = await redeemTeacherInvite('ABC123');

      expect(result).toEqual({
        success: false,
        code: 'teacher_invite_unavailable',
        error: 'Could not reach the invitation service. Please check your connection and try again.',
      });
    });
  });

  describe('getInvitationsByAdmin', () => {
    it('should return all invitations created by admin', async () => {
      const mockInvitations = {
        'ABC123': {
          code: 'ABC123',
          createdBy: 'admin-uid-1',
          createdAt: Date.now() - 2000,
          status: 'active'
        },
        'DEF456': {
          code: 'DEF456',
          createdBy: 'admin-uid-1',
          createdAt: Date.now() - 1000,
          status: 'redeemed'
        },
        'GHI789': {
          code: 'GHI789',
          createdBy: 'admin-uid-2',
          createdAt: Date.now(),
          status: 'active'
        }
      };

      mockGet.mockResolvedValue({
        exists: () => true,
        val: () => mockInvitations
      });

      const result = await getInvitationsByAdmin('admin-uid-1');

      expect(result).toHaveLength(2);
      expect(result[0].code).toBe('DEF456'); // Most recent first
      expect(result[1].code).toBe('ABC123');
    });

    it('should return empty array if no invitations exist', async () => {
      mockGet.mockResolvedValue({
        exists: () => false,
        val: () => null
      });

      const result = await getInvitationsByAdmin('admin-uid-1');

      expect(result).toEqual([]);
    });

    it('should return empty array if admin has no invitations', async () => {
      const mockInvitations = {
        'ABC123': {
          code: 'ABC123',
          createdBy: 'other-admin',
          createdAt: Date.now(),
          status: 'active'
        }
      };

      mockGet.mockResolvedValue({
        exists: () => true,
        val: () => mockInvitations
      });

      const result = await getInvitationsByAdmin('admin-uid-1');

      expect(result).toEqual([]);
    });
  });

  describe('revokeInvitation', () => {
    it('should successfully revoke an invitation', async () => {
      mockGet.mockResolvedValue({
        exists: () => true,
        val: () => ({
          code: 'ABC123',
          status: 'active'
        })
      });

      mockUpdate.mockResolvedValue(undefined);

      const result = await revokeInvitation('ABC123');

      expect(result.success).toBe(true);
      expect(mockUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          status: 'revoked'
        })
      );
    });

    it('should fail if invitation does not exist', async () => {
      mockGet.mockResolvedValue({
        exists: () => false,
        val: () => null
      });

      const result = await revokeInvitation('INVALID');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invitation not found');
    });
  });
});

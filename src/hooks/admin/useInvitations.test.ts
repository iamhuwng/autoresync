import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useInvitations } from './useInvitations';

const mockGetInvitationsByAdmin = vi.fn();
const mockGenerateTeacherInvite = vi.fn();
const mockRevokeInvitation = vi.fn();
const mockLogAuditEvent = vi.fn();

vi.mock('../../services/invitationService', () => ({
    getInvitationsByAdmin: (...args: unknown[]) => mockGetInvitationsByAdmin(...args),
    generateTeacherInvite: (...args: unknown[]) => mockGenerateTeacherInvite(...args),
    revokeInvitation: (...args: unknown[]) => mockRevokeInvitation(...args),
}));

vi.mock('../../services/auditService', () => ({
    logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../useSecureService', () => ({
    useSecureService: () => ({
        authContext: {
            userId: 'admin-uid-1',
            userRole: 'super_admin',
            activeRole: 'super_admin',
            roles: ['super_admin'],
        },
    }),
}));

describe('useInvitations', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetInvitationsByAdmin.mockResolvedValue([
            {
                id: 'inv-1',
                code: 'TEA-1234',
                createdBy: 'admin-uid-1',
                createdAt: 1730000000000,
                expiresAt: 1730604800000,
                status: 'active',
            },
        ]);
        mockGenerateTeacherInvite.mockResolvedValue({
            success: true,
            code: 'TEA-5678',
        });
        mockRevokeInvitation.mockResolvedValue(undefined);
    });

    it('passes (adminUid, expiresInDays) in the exact argument order and logs an audit event', async () => {
        const { result } = renderHook(() => useInvitations('admin-uid-1'));

        let response: { success: boolean; inviteCode?: string; error?: string } | undefined;
        await act(async () => {
            response = await result.current.generateInvite(14);
        });

        expect(mockGenerateTeacherInvite).toHaveBeenCalledWith('admin-uid-1', 14);
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'CREATE',
                target: 'invitation',
                targetId: 'TEA-5678',
                details: { expiresInDays: 14 },
            }),
            expect.objectContaining({ userId: 'admin-uid-1' })
        );
        expect(response).toEqual(
            expect.objectContaining({
                success: true,
                inviteCode: 'TEA-5678',
            })
        );
        expect(mockGetInvitationsByAdmin).toHaveBeenCalledWith('admin-uid-1');
    });

    it('falls back to 7 days when a legacy string argument is passed', async () => {
        const { result } = renderHook(() => useInvitations('admin-uid-1'));

        await act(async () => {
            await result.current.generateInvite('teacher@school.edu');
        });

        expect(mockGenerateTeacherInvite).toHaveBeenCalledWith('admin-uid-1', 7);
    });

    it('revokes an invitation, writes an audit event, and reloads invitations', async () => {
        const { result } = renderHook(() => useInvitations('admin-uid-1'));

        await act(async () => {
            await result.current.revokeInvite('inv-1');
        });

        expect(mockRevokeInvitation).toHaveBeenCalledWith('inv-1');
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'DELETE',
                target: 'invitation',
                targetId: 'inv-1',
            }),
            expect.objectContaining({ userId: 'admin-uid-1' })
        );
        expect(mockGetInvitationsByAdmin).toHaveBeenCalledWith('admin-uid-1');
    });
});

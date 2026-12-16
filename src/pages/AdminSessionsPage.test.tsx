import React from 'react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminSessionsPage from './AdminSessionsPage';

const mockFetchAdminSessionsBounded = vi.fn();
const mockEndSession = vi.fn();
const mockExtendSession = vi.fn();
const mockDeleteSession = vi.fn();
const mockGetAllUsersSecure = vi.fn();
const mockLogAuditEvent = vi.fn();
const mockGet = vi.fn();

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockGet(...args),
    ref: (_db: unknown, path: string) => ({ path }),
}));

vi.mock('../services/firebase', () => ({
    database: { __mock: true },
}));

vi.mock('../services/sessionQuery', () => ({
    fetchAdminSessionsBounded: (...args: unknown[]) => mockFetchAdminSessionsBounded(...args),
}));

vi.mock('../services/sessionManager.js', () => ({
    endSession: (...args: unknown[]) => mockEndSession(...args),
    extendSession: (...args: unknown[]) => mockExtendSession(...args),
    deleteSession: (...args: unknown[]) => mockDeleteSession(...args),
}));

vi.mock('../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
}));

vi.mock('../services/auditService', () => ({
    logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'admin-1' },
        profile: { role: 'super_admin', displayName: 'Super Admin' },
        logout: vi.fn(),
    }),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: vi.fn(),
    }),
}));

vi.mock('../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: { userId: 'admin-1', role: 'super_admin' },
    }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: vi.fn(),
    }),
}));

vi.mock('../components/navigation', () => ({
    AdminLayout: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="mock-admin-layout">{children}</div>
    ),
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
    },
}));

beforeAll(() => {
    if (!HTMLDialogElement.prototype.showModal) {
        HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
            this.setAttribute('open', '');
        };
    }
    if (!HTMLDialogElement.prototype.close) {
        HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
            this.removeAttribute('open');
        };
    }
    if (!HTMLElement.prototype.scrollIntoView) {
        HTMLElement.prototype.scrollIntoView = vi.fn();
    }
});

describe('AdminSessionsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        const now = Date.now();
        mockFetchAdminSessionsBounded.mockResolvedValue({
            sessions: [
                {
                    sessionCode: 'LIVE01',
                    status: 'in-progress',
                    testTitle: 'IELTS Reading Practice 1',
                    teacherId: 'teacher-1',
                    classId: 'class-1',
                    createdAt: now - 10 * 60 * 1000,
                    expiresAt: now + 60 * 60 * 1000,
                    players: {
                        p1: { id: 'p1', name: 'An' },
                        p2: { id: 'guest_1', name: 'Guest Minh', isGuest: true },
                    },
                    guests: {
                        g2: { id: 'g2', name: 'Guest Lan' },
                    },
                },
                {
                    sessionCode: 'EXP001',
                    status: 'waiting',
                    testTitle: 'Listening Drill Past Due',
                    teacherId: 'teacher-1',
                    createdAt: now - 3 * 60 * 60 * 1000,
                    expiresAt: now - 5 * 60 * 1000,
                    players: {},
                },
                {
                    sessionCode: 'DONE01',
                    status: 'completed',
                    testTitle: 'Completed Mock Exam',
                    teacherId: 'teacher-1',
                    createdAt: now - 5 * 60 * 60 * 1000,
                    expiresAt: now - 2 * 60 * 60 * 1000,
                    players: {},
                },
            ],
            serverTimeOffsetMs: 0,
            isServerTimeSynchronized: true,
            hasMore: true,
            limitApplied: 100,
        });

        mockGetAllUsersSecure.mockResolvedValue([
            { uid: 'teacher-1', displayName: 'Ms. Linh', email: 'linh@school.edu', role: 'teacher' },
        ]);
        mockGet.mockResolvedValue({
            val: () => ({
                'class-1': { name: 'IELTS Morning A1' },
            }),
        });
        mockEndSession.mockResolvedValue(undefined);
        mockExtendSession.mockResolvedValue(undefined);
        mockDeleteSession.mockResolvedValue(undefined);
    });

    it('derives expired-unclosed sessions even when stored status is waiting, opens Inspector with player breakdown, and runs audited bulk Close All Expired without window.confirm', async () => {
        const confirmSpy = vi.spyOn(window, 'confirm');

        render(
            <MemoryRouter initialEntries={['/admin/sessions']}>
                <AdminSessionsPage />
            </MemoryRouter>
        );

        expect(await screen.findByText('LIVE01')).toBeInTheDocument();
        expect(screen.queryByText('EXP001')).not.toBeInTheDocument();

        // Inspect active session and verify active + guest player breakdown & accessible buttons
        fireEvent.click(screen.getByText('LIVE01'));
        const inspector = await screen.findByRole('dialog', { name: 'Session LIVE01' });
        expect(within(inspector).getByText('1 registered')).toBeInTheDocument();
        expect(within(inspector).getByText('2 guest')).toBeInTheDocument();
        expect(
            within(inspector).getByRole('button', { name: 'Extend session LIVE01 by 24 hours' })
        ).toBeInTheDocument();
        expect(
            within(inspector).getByRole('button', { name: 'Close session LIVE01' })
        ).toBeInTheDocument();
        expect(
            within(inspector).getByRole('button', { name: 'Delete session LIVE01' })
        ).toBeInTheDocument();

        // Switch to Expired / Unclosed tab and verify derived expired session is listed
        fireEvent.click(screen.getByRole('tab', { name: /Expired \/ Unclosed/i }));
        expect(await screen.findByText('EXP001')).toBeInTheDocument();

        // Trigger bulk Close All Expired via Tier-1 AdminDangerConfirmDialog
        fireEvent.click(screen.getByRole('button', { name: /Close All Expired \(1\)/i }));
        expect(
            await screen.findByText(
                /Performs normal Session Closure for 1 expired session while retaining all completed Academic Results/i
            )
        ).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Close all expired' }));

        await waitFor(() => {
            expect(mockEndSession).toHaveBeenCalledWith('EXP001');
        });
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'STATUS_CHANGE',
                target: 'live_session',
                targetId: 'bulk_expired_closure',
            }),
            expect.objectContaining({ userId: 'admin-1' })
        );
        expect(confirmSpy).not.toHaveBeenCalled();
        confirmSpy.mockRestore();
    });

    it('supports inline quick Extend +24h and bulk Close Selected via TeacherBulkDock', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/sessions']}>
                <AdminSessionsPage />
            </MemoryRouter>
        );

        const codeCell = await screen.findByText('LIVE01');
        const row = codeCell.closest('tr')!;

        // 1-click inline Extend +24h without opening inspector
        fireEvent.click(
            within(row).getByRole('button', { name: 'Quick extend session LIVE01 by 24 hours' })
        );
        await waitFor(() => {
            expect(mockExtendSession).toHaveBeenCalledWith('LIVE01', 24);
        });

        // Bulk Close Selected via TeacherBulkDock
        fireEvent.click(screen.getByLabelText('Select session LIVE01'));
        const bulkDock = screen.getByRole('region', { name: 'Bulk session actions' });
        fireEvent.click(within(bulkDock).getByRole('button', { name: /Close Selected \(1\)/i }));
        fireEvent.click(await screen.findByRole('button', { name: 'Close 1 session' }));

        await waitFor(() => {
            expect(mockEndSession).toHaveBeenCalledWith('LIVE01');
        });
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'STATUS_CHANGE',
                target: 'live_session',
                targetId: 'bulk_selected_closure',
            }),
            expect.objectContaining({ userId: 'admin-1' })
        );
    });
});

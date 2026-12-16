import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AdminShellContext, type AdminShellContextValue } from '../context/AdminShellContext';
import { AdminDashboardPage } from './AdminDashboardPage';

const mockGet = vi.fn();
const mockRef = vi.fn((_db: unknown, path: string) => ({ path }));
const mockGetAllAssignmentRequests = vi.fn();
const mockApproveStudentRequest = vi.fn();
const mockDenyStudentRequest = vi.fn();
const mockGetPendingTypeRequests = vi.fn();
const mockGetRecentAuditLogs = vi.fn();
const mockLogAuditEvent = vi.fn();
const mockCancelDeletion = vi.fn();

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockGet(...args),
    ref: (...args: unknown[]) => mockRef(args[0], String(args[1])),
}));

vi.mock('../services/firebase', () => ({
    database: { __mock: true },
}));

vi.mock('../services/assignmentManager', () => ({
    getAllAssignmentRequests: (...args: unknown[]) => mockGetAllAssignmentRequests(...args),
    approveStudentRequest: (...args: unknown[]) => mockApproveStudentRequest(...args),
    denyStudentRequest: (...args: unknown[]) => mockDenyStudentRequest(...args),
}));

vi.mock('../services/courseTypeService', () => ({
    getPendingTypeRequests: (...args: unknown[]) => mockGetPendingTypeRequests(...args),
}));

vi.mock('../services/auditService', () => ({
    getRecentAuditLogs: (...args: unknown[]) => mockGetRecentAuditLogs(...args),
    logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../services/accountDeletionService', () => ({
    cancelDeletion: (...args: unknown[]) => mockCancelDeletion(...args),
}));

const MOCK_USER = { uid: 'admin-1', email: 'admin@test.com' };
const MOCK_PROFILE = { uid: 'admin-1', role: 'super_admin' as const };
const MOCK_AUTH_CONTEXT = {
    userId: 'admin-1',
    userRole: 'super_admin' as const,
    activeRole: 'super_admin' as const,
    roles: ['super_admin' as const],
    isActive: true,
};

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: MOCK_USER,
        profile: MOCK_PROFILE,
    }),
}));

vi.mock('../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: MOCK_AUTH_CONTEXT,
    }),
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warning: vi.fn(),
    },
}));

const LocationDisplay: React.FC = () => {
    const location = useLocation();
    return <div data-testid="current-location">{`${location.pathname}${location.search}`}</div>;
};

function createMockSnapshot(data: unknown) {
    return {
        exists: () => data !== null && data !== undefined,
        val: () => data,
    };
}

function createShellContext(overrides: Partial<AdminShellContextValue> = {}): AdminShellContextValue {
    return {
        sidebarCollapsed: false,
        toggleSidebarCollapsed: vi.fn(),
        quickFinderOpen: false,
        openQuickFinder: vi.fn(),
        closeQuickFinder: vi.fn(),
        quickSearchLoading: false,
        quickSearchError: null,
        pageTitle: 'Operations',
        setPageTitle: vi.fn(),
        badges: { operations: 0, people: 0, materials: 0, sessions: 0 },
        setBadges: vi.fn(),
        pipelineHealth: { state: 'no_telemetry', label: 'No telemetry' },
        refreshShellPulse: vi.fn(async () => {}),
        searchQuickFinderEntities: vi.fn(() => []),
        ...overrides,
    };
}

function renderDashboard(shellValue?: AdminShellContextValue) {
    const content = (
        <MemoryRouter initialEntries={['/admin/overview']}>
            <Routes>
                <Route path="*" element={<><AdminDashboardPage /><LocationDisplay /></>} />
            </Routes>
        </MemoryRouter>
    );

    if (!shellValue) {
        return render(content);
    }

    return render(
        <AdminShellContext.Provider value={shellValue}>
            {content}
        </AdminShellContext.Provider>
    );
}

describe('AdminDashboardPage (Operations Hub)', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        mockGetAllAssignmentRequests.mockResolvedValue([
            {
                id: 'req-1',
                teacherId: 'teacher-1',
                studentEmail: 'student.a@test.com',
                status: 'pending',
                requestedAt: 1760000000000,
            },
        ]);

        mockGetPendingTypeRequests.mockResolvedValue([
            {
                id: 'ct-1',
                name: 'IELTS Intensive',
                requestedBy: 'teacher-1',
                requestedAt: 1760000100000,
                status: 'pending',
            },
        ]);

        mockGet.mockImplementation(async (refObj: { path: string }) => {
            switch (refObj.path) {
                case 'material_catalog/book_indexes/by_visibility/public-library-pending-review':
                    return createMockSnapshot({
                        'book-1': {
                            title: 'Cambridge Practice 19',
                            ownerId: 'teacher-2',
                            submittedAt: 1760000200000,
                        },
                    });
                case 'reports/result_visibility/unresolved':
                    return createMockSnapshot({
                        'res-1': {
                            studentId: 'stu-1',
                            strongestKnownSourceClue: 'orphaned session',
                            updatedAt: 1760000300000,
                        },
                    });
                case 'deleted_users':
                    return createMockSnapshot({
                        'del-1': {
                            userId: 'del-1',
                            email: 'leaving@test.com',
                            displayName: 'Leaving User',
                            requestedAt: 1760000400000,
                            scheduledDeletionAt: 1762592400000,
                            status: 'pending',
                        },
                    });
                case 'game_sessions':
                    return createMockSnapshot({
                        'sess-live': {
                            sessionCode: 'LIVE99',
                            status: 'active',
                            updatedAt: Date.now() - 60_000,
                        },
                        'sess-expired': {
                            sessionCode: 'STALE1',
                            status: 'active',
                            updatedAt: Date.now() - 10 * 60 * 60 * 1000,
                        },
                    });
                default:
                    return createMockSnapshot(null);
            }
        });

        mockGetRecentAuditLogs.mockResolvedValue([
            {
                id: 'audit-1',
                action: 'ROLE_CHANGE',
                userId: 'admin-actor-7',
                userRole: 'super_admin',
                target: 'user',
                targetId: 'stu-42',
                timestamp: '2026-10-10T08:00:00.000Z',
            },
        ]);

        mockApproveStudentRequest.mockResolvedValue({ success: true });
        mockDenyStudentRequest.mockResolvedValue({ success: true });
        mockCancelDeletion.mockResolvedValue(undefined);
    });

    it('renders No telemetry as neutral and never as healthy', async () => {
        const shell = createShellContext({
            pipelineHealth: { state: 'no_telemetry', label: 'No telemetry' },
        });
        renderDashboard(shell);

        const pillLabel = await screen.findByText('No telemetry');
        const pill = pillLabel.closest('.admin-status-pill');
        expect(pill).not.toBeNull();
        expect(pill?.className).toContain('admin-status-pill--neutral');
        expect(pill?.className).not.toContain('admin-status-pill--healthy');
    });

    it('renders an honest partial-failure alert naming failed sources when a source rejects', async () => {
        mockGetPendingTypeRequests.mockRejectedValueOnce(new Error('RTDB permission denied'));
        renderDashboard(createShellContext());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Some live signals could not be loaded');
        expect(alert).toHaveTextContent('Course type requests');
        expect(within(alert).getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });

    it('filters the action queue and triages a student request inline via the contextual inspector', async () => {
        const shell = createShellContext();
        renderDashboard(shell);

        await screen.findByText('student.a@test.com');
        expect(screen.getByText('Cambridge Practice 19')).toBeInTheDocument();

        // Filter to Requests only
        fireEvent.click(screen.getByRole('button', { name: /^Requests/i }));
        expect(screen.getByText('student.a@test.com')).toBeInTheDocument();
        expect(screen.queryByText('Cambridge Practice 19')).not.toBeInTheDocument();

        // Open inline contextual inspector
        fireEvent.click(screen.getByRole('button', { name: 'student.a@test.com' }));
        const inspector = await screen.findByRole('dialog');
        expect(within(inspector).getByText('req-1')).toBeInTheDocument();

        // Approve directly from inspector
        fireEvent.click(within(inspector).getByRole('button', { name: /Approve/i }));

        await waitFor(() => {
            expect(mockApproveStudentRequest).toHaveBeenCalledWith('req-1', 'admin-1');
            expect(mockLogAuditEvent).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'UPDATE',
                    target: 'student_request',
                    targetId: 'req-1',
                }),
                expect.anything()
            );
        });

        expect(shell.setBadges).toHaveBeenCalledWith(
            expect.objectContaining({
                operations: expect.any(Number),
                people: expect.any(Number),
                materials: expect.any(Number),
                sessions: expect.any(Number),
            })
        );
    });

    it('renders real recent audit entries with actor jump and zero coming-soon stubs', async () => {
        renderDashboard(createShellContext());

        const actorButton = await screen.findByRole('button', { name: 'admin-actor-7' });
        expect(screen.getByText('ROLE_CHANGE')).toBeInTheDocument();
        expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();

        fireEvent.click(actorButton);
        expect(screen.getByTestId('current-location')).toHaveTextContent(
            '/admin/people?inspect=admin-actor-7'
        );
    });

    it('navigates Live Sessions to /admin/sessions and never to /sessions', async () => {
        renderDashboard(createShellContext());

        await screen.findByText('Open Live Sessions');
        fireEvent.click(screen.getByRole('button', { name: /Open Live Sessions/i }));

        const currentLocation = screen.getByTestId('current-location').textContent;
        expect(currentLocation).toBe('/admin/sessions');
        expect(currentLocation).not.toBe('/sessions');
    });

    it('approves a student request in one click directly from the Operations Action Queue row without opening the inspector', async () => {
        renderDashboard(createShellContext());

        const rowTitle = await screen.findByText('student.a@test.com');
        const row = rowTitle.closest('tr');
        expect(row).not.toBeNull();

        fireEvent.click(within(row as HTMLElement).getByRole('button', { name: /Approve/i }));

        await waitFor(() => {
            expect(mockApproveStudentRequest).toHaveBeenCalledWith('req-1', 'admin-1');
        });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});

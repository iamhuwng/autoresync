import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AdminShellRoute from './AdminShellRoute';
import { AdminDashboardPage } from '../pages/AdminDashboardPage';
import { AdminPeopleWorkspace } from '../pages/admin-people/AdminPeopleWorkspace';
import { ROUTES } from '../constants/routes';

const mockGet = vi.fn();
const mockRef = vi.fn((_db: unknown, path?: string) => ({ path: path ?? '' }));
const mockGetAllUsersSecure = vi.fn();
const mockGetAllAssignments = vi.fn();
const mockGetAllAssignmentRequests = vi.fn();
const mockGetInvitationsByAdmin = vi.fn();
const mockGetPendingTypeRequests = vi.fn();
const mockGetRecentAuditLogs = vi.fn();
const mockGetClasses = vi.fn();
const mockLogout = vi.fn();

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockGet(...args),
    ref: (...args: unknown[]) => mockRef(args[0], args[1] ? String(args[1]) : ''),
    onValue: (targetRef: { path: string }, cb: (snapshot: unknown) => void) => {
        if (targetRef.path.includes('reports/config/mode')) {
            cb(snap('prod'));
        } else if (targetRef.path.includes('reports/synthetic/latest')) {
            cb(snap({ status: 'ok', lastRunAt: Date.now() - 60_000 }));
        } else {
            cb(snap(null));
        }
        return vi.fn();
    },
}));

vi.mock('../services/firebase', () => ({
    database: { __mock: true },
}));

vi.mock('../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
    getTeacherStudents: vi.fn(async () => []),
    updateUserRole: vi.fn(async () => ({ success: true })),
    updateUserProfileSecure: vi.fn(async () => ({ success: true })),
}));

vi.mock('../services/assignmentManager', () => ({
    getAllAssignments: (...args: unknown[]) => mockGetAllAssignments(...args),
    getAssignmentsByTeacher: vi.fn(async () => []),
    createAssignment: vi.fn(async () => ({ success: true })),
    removeAssignment: vi.fn(async () => ({ success: true })),
    getAllAssignmentRequests: (...args: unknown[]) => mockGetAllAssignmentRequests(...args),
    approveStudentRequest: vi.fn(async () => ({ success: true })),
    denyStudentRequest: vi.fn(async () => ({ success: true })),
    createStudentRequest: vi.fn(async () => ({ success: true })),
}));

vi.mock('../services/invitationService', () => ({
    getInvitationsByAdmin: (...args: unknown[]) => mockGetInvitationsByAdmin(...args),
    generateTeacherInvite: vi.fn(async () => ({ success: true })),
    revokeInvitation: vi.fn(async () => ({ success: true })),
}));

vi.mock('../services/courseTypeService', () => ({
    getPendingTypeRequests: (...args: unknown[]) => mockGetPendingTypeRequests(...args),
    approveCourseType: vi.fn(async () => undefined),
    rejectCourseType: vi.fn(async () => undefined),
}));

vi.mock('../services/auditService', () => ({
    getRecentAuditLogs: (...args: unknown[]) => mockGetRecentAuditLogs(...args),
    logAuditEvent: vi.fn(),
}));

vi.mock('../services/accountDeletionService', () => ({
    requestDeletion: vi.fn(async () => ({ success: true })),
    cancelDeletion: vi.fn(async () => ({ success: true })),
    hardDelete: vi.fn(async () => ({ success: true })),
}));

vi.mock('../services/classManager', () => ({
    getClasses: (...args: unknown[]) => mockGetClasses(...args),
    enrollStudent: vi.fn(async () => ({ success: true })),
}));

vi.mock('../services/sessionManager.js', () => ({
    endSession: vi.fn(async () => undefined),
}));

const MOCK_USER = { uid: 'admin-1', email: 'admin@test.com' };
const MOCK_PROFILE = { uid: 'admin-1', role: 'super_admin' as const, displayName: 'Super Admin' };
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
        logout: mockLogout,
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

function snap(data: unknown) {
    return {
        exists: () => data !== null && data !== undefined,
        val: () => data,
    };
}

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

describe('AdminShellRoute — live shell stability & sidebar navigation', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        mockGet.mockImplementation(async (targetRef: { path: string }) => {
            if (targetRef.path === 'reports/config/mode') return snap('prod');
            if (targetRef.path === 'reports/synthetic/latest') {
                return snap({ status: 'ok', lastRunAt: Date.now() - 60_000 });
            }
            if (targetRef.path === 'users') {
                return snap({
                    'student-1': { uid: 'student-1', displayName: 'Student An', email: 'an@test.com', role: 'student' },
                    'teacher-1': { uid: 'teacher-1', displayName: 'Teacher Linh', email: 'linh@test.com', role: 'teacher' },
                });
            }
            if (targetRef.path === 'student_identifiers/student-1') {
                return snap({ studentId: 'LT-001' });
            }
            if (targetRef.path === 'material_catalog/books') return snap({});
            if (targetRef.path === 'sessions') return snap({});
            if (targetRef.path === 'pending_deletions') return snap({});
            return snap(null);
        });

        mockGetAllUsersSecure.mockResolvedValue([
            {
                uid: 'student-1',
                displayName: 'Student An',
                email: 'an@test.com',
                role: 'student',
                status: 'active',
                createdAt: 1730000000000,
            },
            {
                uid: 'teacher-1',
                displayName: 'Teacher Linh',
                email: 'linh@test.com',
                role: 'teacher',
                status: 'active',
                createdAt: 1730000001000,
            },
        ]);
        mockGetAllAssignments.mockResolvedValue({
            all: [],
            byStudent: {},
            byTeacher: {},
        });
        mockGetAllAssignmentRequests.mockResolvedValue([
            {
                id: 'req-1',
                studentId: 'student-1',
                studentEmail: 'an@test.com',
                studentName: 'Student An',
                teacherId: 'teacher-1',
                teacherName: 'Teacher Linh',
                status: 'pending',
                createdAt: 1730000000000,
            },
        ]);
        mockGetInvitationsByAdmin.mockResolvedValue([]);
        mockGetPendingTypeRequests.mockResolvedValue([]);
        mockGetRecentAuditLogs.mockResolvedValue([]);
        mockGetClasses.mockResolvedValue([]);
    });

    it('renders Operations and People inside the real AdminShellProvider without infinite badge loops and relocates across every sidebar link', async () => {
        render(
            <MemoryRouter initialEntries={[ROUTES.ADMIN_OVERVIEW]}>
                <Routes>
                    <Route element={<AdminShellRoute />}>
                        <Route path={ROUTES.ADMIN_OVERVIEW} element={<AdminDashboardPage />} />
                        <Route path={ROUTES.ADMIN_PEOPLE} element={<AdminPeopleWorkspace />} />
                        <Route
                            path={ROUTES.ADMIN_ACADEMICS}
                            element={<div data-testid="workspace-academics">Academics Workspace</div>}
                        />
                        <Route
                            path={ROUTES.ADMIN_MATERIALS}
                            element={<div data-testid="workspace-materials">Materials Workspace</div>}
                        />
                        <Route
                            path={ROUTES.ADMIN_SESSIONS}
                            element={<div data-testid="workspace-sessions">Sessions Workspace</div>}
                        />
                        <Route
                            path={ROUTES.ADMIN_HEALTH}
                            element={<div data-testid="workspace-health">Health Workspace</div>}
                        />
                        <Route
                            path={ROUTES.ADMIN_BACKUP}
                            element={<div data-testid="workspace-backup">Backup Workspace</div>}
                        />
                        <Route
                            path={ROUTES.ADMIN_SETTINGS}
                            element={<div data-testid="workspace-settings">Settings Workspace</div>}
                        />
                    </Route>
                </Routes>
            </MemoryRouter>
        );

        const sidebar = screen.getByLabelText('Admin sidebar');
        const nav = within(sidebar).getByRole('navigation', { name: 'Admin workspaces' });

        // 1. Operations Hub loads cleanly and updates Operations badge without looping fetches
        expect(await screen.findByText('an@test.com')).toBeInTheDocument();
        await waitFor(() => {
            expect(within(nav).getByRole('button', { name: /Operations/i })).toHaveAttribute(
                'aria-current',
                'page'
            );
        });

        // Allow microtasks to settle and prove loadDashboard did NOT loop when setBadges ran
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(mockGetAllAssignmentRequests).toHaveBeenCalledTimes(1);
        expect(mockGetRecentAuditLogs).toHaveBeenCalledTimes(1);

        // 2. Clicking People & Access in sidebar immediately navigates and mounts real AdminPeopleWorkspace
        // without hitting the previous synchronous infinite setBadges render loop
        fireEvent.click(within(nav).getByRole('button', { name: /People & Access/i }));
        expect(await screen.findByText('Teacher Linh')).toBeInTheDocument();
        expect(within(nav).getByRole('button', { name: /People & Access/i })).toHaveAttribute(
            'aria-current',
            'page'
        );

        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(mockGetAllUsersSecure).toHaveBeenCalledTimes(1);

        // 3. Clicking every other workspace in the sidebar relocates immediately
        const targets: Array<{ label: RegExp; testId: string }> = [
            { label: /Classes & Courses/i, testId: 'workspace-academics' },
            { label: /Materials & Reviews/i, testId: 'workspace-materials' },
            { label: /Live Sessions/i, testId: 'workspace-sessions' },
            { label: /Health & Audit/i, testId: 'workspace-health' },
            { label: /Backup & Recovery/i, testId: 'workspace-backup' },
            { label: /Platform Config/i, testId: 'workspace-settings' },
        ];

        for (const target of targets) {
            const navBtn = within(nav).getByRole('button', { name: target.label });
            fireEvent.click(navBtn);
            expect(await screen.findByTestId(target.testId)).toBeInTheDocument();
            expect(navBtn).toHaveAttribute('aria-current', 'page');
        }

        // Return to Operations cleanly
        const opsBtn = within(nav).getByRole('button', { name: /Operations/i });
        fireEvent.click(opsBtn);
        expect(await screen.findByText('an@test.com')).toBeInTheDocument();
        expect(opsBtn).toHaveAttribute('aria-current', 'page');
    });
});

import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdminPeopleWorkspace } from './AdminPeopleWorkspace';
import type { UserProfile } from '../../services/userService';

const mockGet = vi.fn();
const mockRef = vi.fn((_db: unknown, path: string) => ({ path }));
const mockGetAllUsersSecure = vi.fn();
const mockUpdateUserRole = vi.fn();
const mockUpdateUserProfileSecure = vi.fn();
const mockGetAllAssignments = vi.fn();
const mockCreateAssignment = vi.fn();
const mockRemoveAssignment = vi.fn();
const mockGetAllAssignmentRequests = vi.fn();
const mockApproveStudentRequest = vi.fn();
const mockDenyStudentRequest = vi.fn();
const mockGetInvitationsByAdmin = vi.fn();
const mockGenerateTeacherInvite = vi.fn();
const mockRevokeInvitation = vi.fn();
const mockRequestDeletion = vi.fn();
const mockCancelDeletion = vi.fn();
const mockHardDelete = vi.fn();
const mockLogAuditEvent = vi.fn();
const mockGetClasses = vi.fn();
const mockEnrollStudent = vi.fn();

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockGet(...args),
    ref: (...args: unknown[]) => mockRef(args[0], String(args[1])),
}));

vi.mock('../../services/firebase', () => ({
    database: { __mock: true },
}));

vi.mock('../../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
    getTeacherStudents: vi.fn(async () => []),
    updateUserRole: (...args: unknown[]) => mockUpdateUserRole(...args),
    updateUserProfileSecure: (...args: unknown[]) => mockUpdateUserProfileSecure(...args),
}));

vi.mock('../../services/assignmentManager', () => ({
    getAllAssignments: (...args: unknown[]) => mockGetAllAssignments(...args),
    getAssignmentsByTeacher: vi.fn(async () => []),
    createAssignment: (...args: unknown[]) => mockCreateAssignment(...args),
    removeAssignment: (...args: unknown[]) => mockRemoveAssignment(...args),
    getAllAssignmentRequests: (...args: unknown[]) => mockGetAllAssignmentRequests(...args),
    approveStudentRequest: (...args: unknown[]) => mockApproveStudentRequest(...args),
    denyStudentRequest: (...args: unknown[]) => mockDenyStudentRequest(...args),
    createStudentRequest: vi.fn(async () => ({ success: true })),
}));

vi.mock('../../services/invitationService', () => ({
    getInvitationsByAdmin: (...args: unknown[]) => mockGetInvitationsByAdmin(...args),
    generateTeacherInvite: (...args: unknown[]) => mockGenerateTeacherInvite(...args),
    revokeInvitation: (...args: unknown[]) => mockRevokeInvitation(...args),
}));

vi.mock('../../services/accountDeletionService', () => ({
    requestDeletion: (...args: unknown[]) => mockRequestDeletion(...args),
    cancelDeletion: (...args: unknown[]) => mockCancelDeletion(...args),
    hardDelete: (...args: unknown[]) => mockHardDelete(...args),
}));

vi.mock('../../services/auditService', () => ({
    logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../../services/classManager', () => ({
    getClasses: (...args: unknown[]) => mockGetClasses(...args),
    enrollStudent: (...args: unknown[]) => mockEnrollStudent(...args),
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

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: MOCK_USER,
        profile: MOCK_PROFILE,
    }),
}));

vi.mock('../../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: MOCK_AUTH_CONTEXT,
    }),
}));

vi.mock('../../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warning: vi.fn(),
    },
}));

const SAMPLE_USERS: UserProfile[] = [
    {
        uid: 'stu-1',
        email: 'alice@student.test',
        displayName: 'Alice Nguyen',
        role: 'student',
        status: 'active',
        createdAt: 1760000000000,
    },
    {
        uid: 'teacher-1',
        email: 'minh@teacher.test',
        displayName: 'Minh Tran',
        role: 'teacher',
        status: 'active',
        createdAt: 1759000000000,
    },
];

function createMockSnapshot(data: unknown) {
    return {
        exists: () => data !== null && data !== undefined,
        val: () => data,
    };
}

function renderWorkspace(initialUrl = '/admin/people') {
    return render(
        <MemoryRouter initialEntries={[initialUrl]}>
            <Routes>
                <Route path="/admin/people" element={<AdminPeopleWorkspace />} />
            </Routes>
        </MemoryRouter>
    );
}

describe('AdminPeopleWorkspace (People & Access)', () => {
    beforeAll(() => {
        if (!HTMLElement.prototype.scrollIntoView) {
            HTMLElement.prototype.scrollIntoView = vi.fn();
        }
        if (!HTMLDialogElement.prototype.showModal) {
            HTMLDialogElement.prototype.showModal = function showModal() {
                this.setAttribute('open', '');
            };
        }
        if (!HTMLDialogElement.prototype.close) {
            HTMLDialogElement.prototype.close = function close() {
                this.removeAttribute('open');
            };
        }
    });

    beforeEach(() => {
        vi.clearAllMocks();

        mockGetAllUsersSecure.mockResolvedValue(SAMPLE_USERS);
        mockGetAllAssignments.mockResolvedValue({
            all: [
                {
                    id: 'assign-1',
                    studentId: 'stu-1',
                    teacherId: 'teacher-1',
                    assignedBy: 'admin-1',
                    assignedAt: 1760000000000,
                    unassignedAt: null,
                    coursesEnrolled: [],
                    status: 'active',
                },
            ],
            byStudent: {
                'stu-1': [
                    {
                        id: 'assign-1',
                        studentId: 'stu-1',
                        teacherId: 'teacher-1',
                        assignedBy: 'admin-1',
                        assignedAt: 1760000000000,
                        unassignedAt: null,
                        coursesEnrolled: [],
                        status: 'active',
                    },
                ],
            },
            byTeacher: {},
        });
        mockGetAllAssignmentRequests.mockResolvedValue([]);
        mockGetInvitationsByAdmin.mockResolvedValue([]);
        mockGetClasses.mockResolvedValue([
            {
                id: 'cls-1',
                classCode: 'IELTS1',
                name: 'IELTS Morning',
                status: 'active',
                createdAt: 1760000000000,
                studentCount: 5,
                activeAssignments: 1,
                completedAssignments: 0,
            },
        ]);
        mockUpdateUserRole.mockResolvedValue(undefined);
        mockUpdateUserProfileSecure.mockResolvedValue(undefined);
        mockHardDelete.mockResolvedValue(undefined);
        mockCancelDeletion.mockResolvedValue(undefined);
        mockEnrollStudent.mockResolvedValue({ success: true, classId: 'cls-1' });

        mockGet.mockImplementation(async (refObj: { path: string }) => {
            if (refObj.path === 'student_identifiers/stu-1') {
                return createMockSnapshot({ studentId: 'LT-2026-001' });
            }
            if (refObj.path === 'deleted_users') {
                return createMockSnapshot({
                    'del-user-1': {
                        userId: 'del-user-1',
                        email: 'purge.me@student.test',
                        displayName: 'Purge Target',
                        requestedAt: 1760000000000,
                        scheduledDeletionAt: Date.now() + 10 * 24 * 60 * 60 * 1000,
                        status: 'pending',
                    },
                });
            }
            return createMockSnapshot(null);
        });
    });

    it('renders unified directory without any retired 98% Attendance Rate KPI', async () => {
        renderWorkspace('/admin/people');

        expect(await screen.findByText('Alice Nguyen')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Minh Tran' })).toBeInTheDocument();
        expect(await screen.findByText('LT-2026-001')).toBeInTheDocument();

        expect(screen.queryByText(/Attendance Rate/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/98%/)).not.toBeInTheDocument();
    });

    it('opens Person Inspector from ?inspect=<uid>, excludes super_admin promotion, and requires Tier-1 confirmation for role and block mutations', async () => {
        renderWorkspace('/admin/people?inspect=stu-1');

        const inspector = await screen.findByRole('dialog');
        expect(within(inspector).getByText('stu-1')).toBeInTheDocument();
        expect(await within(inspector).findByText('LT-2026-001')).toBeInTheDocument();

        // Only Student and Teacher roles are selectable (never super_admin)
        const roleSelect = within(inspector).getByLabelText('Role');
        expect(within(roleSelect).queryByRole('option', { name: /Super Admin/i })).not.toBeInTheDocument();

        // Change role and save -> opens Tier-1 confirmation dialog before mutating
        fireEvent.change(roleSelect, { target: { value: 'teacher' } });
        fireEvent.click(within(inspector).getByRole('button', { name: /Save Changes/i }));

        expect(mockUpdateUserRole).not.toHaveBeenCalled();
        const confirmRoleBtn = await screen.findByRole('button', { name: /^Confirm Role Change$/i });
        fireEvent.click(confirmRoleBtn);

        await waitFor(() => {
            expect(mockUpdateUserRole).toHaveBeenCalledWith(
                'stu-1',
                'teacher',
                expect.objectContaining({ userId: 'admin-1' })
            );
        });
        // updateUserRole owns the canonical ROLE_CHANGE audit log; caller must not duplicate it.
        expect(mockLogAuditEvent).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'ROLE_CHANGE' }),
            expect.anything()
        );

        // Open Tier-1 Block dialog and confirm
        fireEvent.click(within(inspector).getByRole('button', { name: /Block Account/i }));
        const confirmButtons = screen.getAllByRole('button', { name: /^Block Account$/i });
        fireEvent.click(confirmButtons[confirmButtons.length - 1]);

        await waitFor(() => {
            expect(mockUpdateUserProfileSecure).toHaveBeenCalledWith(
                'stu-1',
                { status: 'blocked' },
                true
            );
            expect(mockLogAuditEvent).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'STATUS_CHANGE',
                    target: 'user',
                    targetId: 'stu-1',
                }),
                expect.anything()
            );
        });
    });

    it('enforces self-account lockout and read-only super_admin governance inside AdminPersonInspector', async () => {
        const selfAdmin: UserProfile = {
            uid: 'admin-1',
            email: 'admin@test.com',
            displayName: 'Current Admin',
            role: 'super_admin',
            status: 'active',
            createdAt: 1758000000000,
        };
        const otherAdmin: UserProfile = {
            uid: 'admin-2',
            email: 'other.admin@test.com',
            displayName: 'Other Super Admin',
            role: 'super_admin',
            status: 'active',
            createdAt: 1757000000000,
        };
        mockGetAllUsersSecure.mockResolvedValue([...SAMPLE_USERS, selfAdmin, otherAdmin]);

        const { unmount } = renderWorkspace('/admin/people?inspect=admin-1');
        const selfInspector = await screen.findByRole('dialog');
        expect(within(selfInspector).getByTestId('self-account-guard-notice')).toBeInTheDocument();
        expect(within(selfInspector).getByTestId('super-admin-role-readonly')).toHaveTextContent(
            /Managed via Firebase Admin/i
        );
        expect(within(selfInspector).queryByLabelText('Role')).not.toBeInTheDocument();
        expect(within(selfInspector).getByRole('button', { name: /Block Account/i })).toBeDisabled();
        expect(within(selfInspector).getByRole('button', { name: /Schedule Account Deletion/i })).toBeDisabled();
        unmount();

        renderWorkspace('/admin/people?inspect=admin-2');
        const otherInspector = await screen.findByRole('dialog');
        expect(within(otherInspector).getByTestId('super-admin-guard-notice')).toBeInTheDocument();
        expect(within(otherInspector).getByTestId('super-admin-role-readonly')).toHaveTextContent(
            /Managed via Firebase Admin/i
        );
        expect(within(otherInspector).getByRole('button', { name: /Block Account/i })).toBeDisabled();
        expect(within(otherInspector).getByRole('button', { name: /Schedule Account Deletion/i })).toBeDisabled();
    });

    it('reveals TeacherBulkDock when selecting accounts in the directory', async () => {
        renderWorkspace('/admin/people');

        await screen.findByText('Alice Nguyen');
        await screen.findByText('LT-2026-001');
        expect(screen.queryByRole('region', { name: /Bulk actions/i })).not.toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Select Alice Nguyen'));

        const bulkDock = screen.getByRole('region', { name: /Bulk actions/i });
        expect(within(bulkDock).getByText(/1/i)).toBeInTheDocument();
        expect(within(bulkDock).getByRole('button', { name: 'Assign Teacher' })).toBeInTheDocument();
        expect(within(bulkDock).getByRole('button', { name: 'Release Assignment' })).toBeInTheDocument();

        fireEvent.click(within(bulkDock).getByRole('button', { name: 'Clear' }));
        expect(screen.queryByRole('region', { name: /Bulk actions/i })).not.toBeInTheDocument();
    });

    it('blocks hardDelete on Deletions tab until exact confirmation phrase matches', async () => {
        renderWorkspace('/admin/people?tab=deletions');

        expect(await screen.findByText('purge.me@student.test')).toBeInTheDocument();
        expect(screen.getByRole('note')).toHaveTextContent(/Firebase Auth/i);

        fireEvent.click(screen.getByRole('button', { name: /Execute RTDB Hard Delete/i }));

        const confirmInput = screen.getByPlaceholderText('DELETE purge.me@student.test');
        const confirmButtons = screen.getAllByRole('button', { name: /Execute RTDB Hard Delete/i });
        const dialogConfirmButton = confirmButtons[confirmButtons.length - 1];

        // Disabled before phrase matches
        expect(dialogConfirmButton).toBeDisabled();

        // Still disabled on wrong phrase
        fireEvent.change(confirmInput, { target: { value: 'DELETE wrong@student.test' } });
        expect(dialogConfirmButton).toBeDisabled();
        expect(mockHardDelete).not.toHaveBeenCalled();

        // Enabled on exact phrase
        fireEvent.change(confirmInput, { target: { value: 'DELETE purge.me@student.test' } });
        expect(dialogConfirmButton).toBeEnabled();

        fireEvent.click(dialogConfirmButton);

        await waitFor(() => {
            expect(mockHardDelete).toHaveBeenCalledWith('del-user-1', 'admin-1');
            expect(mockLogAuditEvent).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'DELETE',
                    target: 'account_deletion',
                    targetId: 'del-user-1',
                }),
                expect.anything()
            );
        });
    });

    it('badges synthetic probe accounts and locks role changes, teacher/class linking, blocking, deletion, and bulk teacher assignment', async () => {
        const probeUser: UserProfile = {
            uid: 'probe-uid-1',
            email: 'synthetic-probe@hocthem.net',
            displayName: 'Synthetic Probe',
            role: 'student',
            status: 'active',
            isSyntheticProbe: true,
            createdAt: 1760000000000,
        };
        mockGetAllUsersSecure.mockResolvedValue([...SAMPLE_USERS, probeUser]);
        const probeAssignment = {
            id: 'asgn-probe',
            studentId: 'probe-uid-1',
            teacherId: 'teacher-1',
            assignedBy: 'admin-1',
            assignedAt: 1760000000000,
            unassignedAt: null,
            coursesEnrolled: [],
            status: 'active' as const,
        };
        mockGetAllAssignments.mockResolvedValue({
            all: [probeAssignment],
            byStudent: { 'probe-uid-1': [probeAssignment] },
            byTeacher: { 'teacher-1': [probeAssignment] },
        });

        renderWorkspace('/admin/people');

        const probeLink = await screen.findByRole('button', { name: 'Synthetic Probe' });
        const probeRow = probeLink.closest('tr')!;
        expect(within(probeRow).getByText('Synthetic Probe', { selector: 'span' })).toBeInTheDocument();

        // Bulk assign and bulk release both skip synthetic probes even when selected
        fireEvent.click(screen.getByLabelText('Select Synthetic Probe'));
        const bulkDock = screen.getByRole('region', { name: /Bulk actions/i });
        fireEvent.click(within(bulkDock).getByRole('button', { name: 'Release Assignment' }));
        await waitFor(() => {
            expect(mockRemoveAssignment).not.toHaveBeenCalled();
        });

        fireEvent.click(screen.getByLabelText('Select Synthetic Probe'));
        const bulkDockAssign = screen.getByRole('region', { name: /Bulk actions/i });
        fireEvent.click(within(bulkDockAssign).getByRole('button', { name: 'Assign Teacher' }));
        fireEvent.change(screen.getByLabelText(/^Teacher$/i), {
            target: { value: 'teacher-1' },
        });
        fireEvent.click(screen.getByRole('button', { name: /Assign Selected/i }));
        await waitFor(() => {
            expect(mockCreateAssignment).not.toHaveBeenCalled();
            expect(screen.queryByRole('button', { name: /Assign Selected/i })).not.toBeInTheDocument();
        });

        // Open inspector for synthetic probe and verify lifecycle locks
        fireEvent.click(probeLink);
        const inspector = await screen.findByRole('dialog');
        expect(within(inspector).getByTestId('synthetic-probe-guard-notice')).toHaveTextContent(
            /isSyntheticProbe: true/i
        );
        expect(within(inspector).getByLabelText('Role')).toBeDisabled();
        expect(within(inspector).getByRole('button', { name: /Block Account/i })).toBeDisabled();
        expect(within(inspector).getByRole('button', { name: /Schedule Account Deletion/i })).toBeDisabled();
        expect(within(inspector).queryByText('Teacher Oversight')).not.toBeInTheDocument();
        expect(within(inspector).queryByText('Add to Class')).not.toBeInTheDocument();
    });

    it('supports inline row quick Block, row overflow popover Change Role modal, and bulk Block Selected skipping probes', async () => {
        const probeUser: UserProfile = {
            uid: 'probe-uid-1',
            email: 'synthetic-probe@hocthem.net',
            displayName: 'Synthetic Probe',
            role: 'student',
            status: 'active',
            isSyntheticProbe: true,
            createdAt: 1760000000000,
        };
        const selfAdmin: UserProfile = {
            uid: 'admin-1',
            email: 'admin@test.com',
            displayName: 'Current Admin',
            role: 'super_admin',
            status: 'active',
            createdAt: 1758000000000,
        };
        mockGetAllUsersSecure.mockResolvedValue([...SAMPLE_USERS, probeUser, selfAdmin]);
        renderWorkspace('/admin/people');

        // Self-account row overflow locks Change Role and Schedule Deletion
        const selfLink = await screen.findByRole('button', { name: 'Current Admin' });
        const selfRow = selfLink.closest('tr')!;
        fireEvent.click(
            within(selfRow).getByRole('button', { name: 'More actions for Current Admin' })
        );
        expect(await screen.findByRole('button', { name: 'Change Role' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Schedule Deletion' })).toBeDisabled();
        // Dismiss popover before opening another row's popover
        fireEvent.keyDown(document, { key: 'Escape' });

        const studentLink = await screen.findByRole('button', { name: 'Alice Nguyen' });
        const studentRow = studentLink.closest('tr')!;

        // 1. Row overflow popover -> Tier-1 Change Role dialog (no super_admin option, no duplicate audit log)
        fireEvent.click(
            within(studentRow).getByRole('button', { name: 'More actions for Alice Nguyen' })
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Change Role' }));
        const roleDialog = await screen.findByRole('dialog');
        const quickRoleSelect = within(roleDialog).getByLabelText('Account Role');
        expect(within(quickRoleSelect).queryByRole('option', { name: /Super Admin/i })).not.toBeInTheDocument();
        // Selecting the user's current role disables Save Role
        fireEvent.change(quickRoleSelect, { target: { value: 'student' } });
        expect(within(roleDialog).getByRole('button', { name: 'Save Role' })).toBeDisabled();
        fireEvent.change(quickRoleSelect, {
            target: { value: 'teacher' },
        });
        expect(within(roleDialog).getByRole('button', { name: 'Save Role' })).toBeEnabled();
        fireEvent.click(within(roleDialog).getByRole('button', { name: 'Save Role' }));
        await waitFor(() => {
            expect(mockUpdateUserRole).toHaveBeenCalledWith('stu-1', 'teacher', expect.anything());
        });
        expect(mockLogAuditEvent).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'ROLE_CHANGE' }),
            expect.anything()
        );

        // 2. Bulk Block Selected skips synthetic probes while blocking regular accounts
        fireEvent.click(screen.getByLabelText('Select Alice Nguyen'));
        fireEvent.click(screen.getByLabelText('Select Synthetic Probe'));
        const bulkDock = screen.getByRole('region', { name: /Bulk actions/i });
        fireEvent.click(within(bulkDock).getByRole('button', { name: 'Block Selected' }));
        const confirmBtn = await screen.findByRole('button', { name: 'Block Account(s)' });
        fireEvent.click(confirmBtn);

        await waitFor(() => {
            expect(mockUpdateUserProfileSecure).toHaveBeenCalledWith(
                'stu-1',
                expect.objectContaining({ status: 'blocked' }),
                true
            );
        });
        expect(mockUpdateUserProfileSecure).not.toHaveBeenCalledWith(
            'probe-uid-1',
            expect.anything(),
            expect.anything()
        );
    });
});

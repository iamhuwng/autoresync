import React, { useId, useRef } from 'react';
import {
    IconUsers,
    IconUser,
    IconUserPlus,
    IconChartBar,
    IconCopy,
    IconSchool,
} from '@tabler/icons-react';
import type { AdminTab, AssignmentFilter } from '../../types/admin.types';
import { AdminToolbar } from './AdminToolbar';
import { StudentGrid } from './StudentGrid';
import { LoadingState } from './LoadingState';
import { EmptyState } from './EmptyState';
import { TeacherTable } from './TeacherTable';
import { InvitationsPanel } from './InvitationsPanel';
import { RequestsPanel } from './RequestsPanel';
import { CourseTypesPanel } from './CourseTypesPanel';
import { AdminCourseManagement } from './AdminCourseManagement';
import './admin-warm-matte.css';

export interface AdminTabsContainerProps {
    // State
    activeTab: string;
    onTabChange: (tab: string | null) => void;
    isSuperAdmin: boolean;
    isTeacher: boolean;
    currentUserId: string;

    // User Management
    userManagement: {
        users: any[];
        filteredUsers: any[];
        loading: boolean;
        searchTerm: string;
        setSearchTerm: (term: string) => void;
        assignmentFilter: AssignmentFilter;
        setAssignmentFilter: (filter: AssignmentFilter) => void;
        loadUsers: () => Promise<void>;
    };

    // Assignments
    assignments: {
        loading: boolean;
        assignmentsByStudent: Record<string, any[]>;
        assignmentsByTeacher: Record<string, any[]>;
    };

    // Requests
    requests: any[];
    pendingRequestCount: number;

    // Filters
    filterByTeacherId: string | null;
    onTeacherFilterChange: (id: string | null) => void;

    // Invitations
    invitations: any[];
    onGenerateInvite: () => void;
    onRevokeInvite: (code: string) => void;

    // Course Types
    courseTypes: any[];
    pendingTypeRequests: any[];
    onApproveType: (id: string) => void;
    onRejectType: (id: string) => void;

    // Request Actions
    onApproveRequest: (id: string) => void;
    onDenyRequest: (id: string) => void;

    // Student Grid Actions
    onViewAnalytics: (studentId: string) => void;
    onEdit: (user: any) => void;
    onAssignToTeacher: (student: any) => void;
    onRelease: (student: any) => void;
    onAddToClass: (student: any) => void;
    onDeleteUser: (userId: string) => void;
    onAssignStudents: (teacher: any, mode: string) => void;
    onAddStudent: () => void;
}

const SUPER_ADMIN_TABS: Array<{
    value: string;
    label: string;
    icon: React.ReactNode;
}> = [
    { value: 'students', label: 'Students', icon: <IconUsers size={16} aria-hidden="true" /> },
    { value: 'teachers', label: 'Teachers', icon: <IconUser size={16} aria-hidden="true" /> },
    { value: 'requests', label: 'Requests', icon: <IconUserPlus size={16} aria-hidden="true" /> },
    { value: 'course-types', label: 'Course Types', icon: <IconChartBar size={16} aria-hidden="true" /> },
    { value: 'invites', label: 'Invites', icon: <IconCopy size={16} aria-hidden="true" /> },
    { value: 'courses', label: 'Courses', icon: <IconSchool size={16} aria-hidden="true" /> },
];

export const AdminTabsContainer: React.FC<AdminTabsContainerProps> = ({
    activeTab,
    onTabChange,
    isSuperAdmin,
    isTeacher,
    currentUserId,
    userManagement,
    assignments,
    requests,
    pendingRequestCount,
    filterByTeacherId,
    onTeacherFilterChange,
    invitations,
    onGenerateInvite,
    onRevokeInvite,
    courseTypes,
    pendingTypeRequests,
    onApproveType,
    onRejectType,
    onApproveRequest,
    onDenyRequest,
    onViewAnalytics,
    onEdit,
    onAssignToTeacher,
    onRelease,
    onAddToClass,
    onDeleteUser,
    onAssignStudents,
    onAddStudent,
}) => {
    const baseId = useId();
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const teachers = userManagement.users.filter(
        (u) => u.role === 'teacher' || u.role === 'super_admin'
    );

    const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        const count = SUPER_ADMIN_TABS.length;
        let nextIndex: number | null = null;

        if (event.key === 'ArrowRight') {
            nextIndex = (index + 1) % count;
        } else if (event.key === 'ArrowLeft') {
            nextIndex = (index - 1 + count) % count;
        } else if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = count - 1;
        }

        if (nextIndex !== null) {
            event.preventDefault();
            const nextTab = SUPER_ADMIN_TABS[nextIndex];
            onTabChange(nextTab.value);
            tabRefs.current[nextIndex]?.focus();
        }
    };

    const activeTabId = `${baseId}-tab-${activeTab}`;
    const activePanelId = `${baseId}-panel-${activeTab}`;

    return (
        <div className="admin-wm-root admin-wm-stack admin-wm-stack--lg">
            {isSuperAdmin && (
                <div
                    role="tablist"
                    aria-label="User management sections"
                    className="admin-wm-tablist"
                >
                    {SUPER_ADMIN_TABS.map((tab, index) => {
                        const isSelected = activeTab === tab.value;
                        return (
                            <button
                                key={tab.value}
                                ref={(el) => {
                                    tabRefs.current[index] = el;
                                }}
                                id={`${baseId}-tab-${tab.value}`}
                                type="button"
                                role="tab"
                                aria-selected={isSelected}
                                aria-controls={`${baseId}-panel-${tab.value}`}
                                tabIndex={isSelected ? 0 : -1}
                                className="admin-wm-tab"
                                onClick={() => onTabChange(tab.value)}
                                onKeyDown={(e) => handleTabKeyDown(e, index)}
                            >
                                {tab.icon}
                                <span>{tab.label}</span>
                                {tab.value === 'requests' && pendingRequestCount > 0 && (
                                    <span className="admin-wm-badge admin-wm-badge--danger">
                                        {pendingRequestCount}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            )}

            <AdminToolbar
                searchTerm={userManagement.searchTerm}
                onSearchChange={userManagement.setSearchTerm}
                assignmentFilter={userManagement.assignmentFilter}
                onAssignmentFilterChange={userManagement.setAssignmentFilter}
                filterByTeacherId={filterByTeacherId}
                onTeacherFilterChange={onTeacherFilterChange}
                teacherOptions={teachers
                    .filter((u) => u.role === 'teacher')
                    .map((u) => ({
                        value: u.uid,
                        label: u.displayName || u.email,
                    }))}
                onSync={userManagement.loadUsers}
                onAddStudent={onAddStudent}
                loading={userManagement.loading}
                activeTab={activeTab as AdminTab}
                isSuperAdmin={isSuperAdmin}
                showAddStudent={!!filterByTeacherId || isTeacher}
            />

            <div className="admin-wm-sheet" style={{ minHeight: '520px' }}>
                {/* Students/Teachers Panel */}
                {(activeTab === 'students' || activeTab === 'teachers') && (
                    <div
                        id={activePanelId}
                        role="tabpanel"
                        aria-labelledby={isSuperAdmin ? activeTabId : undefined}
                    >
                        {!userManagement.loading &&
                            !assignments.loading &&
                            userManagement.filteredUsers.length > 0 && (
                                <p
                                    className="admin-wm-muted"
                                    style={{ margin: '0 0 1.25rem', fontWeight: 600 }}
                                >
                                    Showing{' '}
                                    <strong style={{ color: 'var(--admin-heading)' }}>
                                        {userManagement.filteredUsers.length}
                                    </strong>{' '}
                                    {activeTab}
                                    {activeTab === 'students' &&
                                        userManagement.assignmentFilter !== 'all' &&
                                        ` (${userManagement.assignmentFilter})`}
                                </p>
                            )}

                        {userManagement.loading || (isTeacher && assignments.loading) ? (
                            <LoadingState message="Synchronizing data..." />
                        ) : userManagement.filteredUsers.length === 0 ? (
                            <EmptyState
                                title="No users match your search"
                                description="We couldn't find any entries for this filter."
                                actionLabel="Add student"
                                onAction={onAddStudent}
                                showAction={isTeacher}
                            />
                        ) : activeTab === 'students' ? (
                            <StudentGrid
                                students={userManagement.filteredUsers}
                                assignments={assignments.assignmentsByStudent}
                                teachers={teachers}
                                onViewAnalytics={onViewAnalytics}
                                onEdit={onEdit}
                                onAssignToTeacher={onAssignToTeacher}
                                onRelease={onRelease}
                                onAddToClass={onAddToClass}
                                isSuperAdmin={isSuperAdmin}
                                isTeacher={isTeacher}
                            />
                        ) : (
                            <TeacherTable
                                teachers={userManagement.filteredUsers}
                                assignmentsByTeacher={assignments.assignmentsByTeacher}
                                onEdit={onEdit}
                                onAssignStudents={onAssignStudents}
                                onDelete={(user) => onDeleteUser(user.uid)}
                                isSuperAdmin={isSuperAdmin}
                                activeTab={activeTab}
                            />
                        )}
                    </div>
                )}

                {/* Invites Panel */}
                {activeTab === 'invites' && (
                    <div
                        id={activePanelId}
                        role="tabpanel"
                        aria-labelledby={isSuperAdmin ? activeTabId : undefined}
                    >
                        <InvitationsPanel
                            invitations={invitations}
                            onGenerate={onGenerateInvite}
                            onRevoke={onRevokeInvite}
                        />
                    </div>
                )}

                {/* Requests Panel */}
                {activeTab === 'requests' && (
                    <div
                        id={activePanelId}
                        role="tabpanel"
                        aria-labelledby={isSuperAdmin ? activeTabId : undefined}
                    >
                        <RequestsPanel
                            requests={requests}
                            users={userManagement.users}
                            onApprove={onApproveRequest}
                            onDeny={onDenyRequest}
                        />
                    </div>
                )}

                {/* Course Types Panel */}
                {activeTab === 'course-types' && (
                    <div
                        id={activePanelId}
                        role="tabpanel"
                        aria-labelledby={isSuperAdmin ? activeTabId : undefined}
                    >
                        <CourseTypesPanel
                            courseTypes={courseTypes}
                            pendingRequests={pendingTypeRequests}
                            users={userManagement.users}
                            onApprove={onApproveType}
                            onReject={onRejectType}
                        />
                    </div>
                )}

                {/* Courses Panel */}
                {activeTab === 'courses' && (
                    <div
                        id={activePanelId}
                        role="tabpanel"
                        aria-labelledby={isSuperAdmin ? activeTabId : undefined}
                    >
                        <AdminCourseManagement currentUserId={currentUserId} />
                    </div>
                )}
            </div>
        </div>
    );
};

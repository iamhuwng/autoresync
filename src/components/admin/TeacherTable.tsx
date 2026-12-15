import React, { useState } from 'react';
import { IconEdit, IconUserPlus, IconTrash } from '@tabler/icons-react';
import { User, Assignment } from './admin.types';
import './admin-warm-matte.css';

export interface TeacherTableProps {
    teachers: User[];
    assignmentsByTeacher: Record<string, Assignment[]>;
    onEdit: (user: User) => void;
    onAssignStudents: (user: User, mode: 'assign-students') => void;
    onDelete: (user: User) => void;
    isSuperAdmin: boolean;
    activeTab: string;
}

const TeacherAvatar: React.FC<{ teacher: User }> = ({ teacher }) => {
    const [failed, setFailed] = useState(false);
    const initial =
        teacher.displayName?.trim().charAt(0).toUpperCase() ||
        teacher.email?.trim().charAt(0).toUpperCase() ||
        '?';

    return (
        <span className="admin-wm-avatar" aria-hidden="true">
            {teacher.photoURL && !failed ? (
                <img
                    src={teacher.photoURL}
                    alt=""
                    onError={() => setFailed(true)}
                />
            ) : (
                initial
            )}
        </span>
    );
};

export const TeacherTable: React.FC<TeacherTableProps> = ({
    teachers,
    assignmentsByTeacher,
    onEdit,
    onAssignStudents,
    onDelete,
    isSuperAdmin,
    activeTab,
}) => {
    return (
        <div className="admin-wm-root admin-wm-table-wrap">
            <table className="admin-wm-table">
                <thead>
                    <tr>
                        <th>Identification</th>
                        <th>Role Path</th>
                        {activeTab === 'teachers' && <th>Managed Student Count</th>}
                        <th>Activity Status</th>
                        <th style={{ textAlign: 'right' }}>Admin Controls</th>
                    </tr>
                </thead>
                <tbody>
                    {teachers.map((teacher) => {
                        const assignedCount = (assignmentsByTeacher[teacher.uid] || []).length;
                        const isBlocked = teacher.status === 'blocked';
                        const isAdmin = teacher.role === 'super_admin';

                        return (
                            <tr key={teacher.uid}>
                                {/* Identification */}
                                <td>
                                    <div className="admin-wm-group admin-wm-group--nowrap" style={{ gap: '10px' }}>
                                        <TeacherAvatar teacher={teacher} />
                                        <div style={{ minWidth: 0 }}>
                                            <div
                                                style={{
                                                    fontSize: '0.875rem',
                                                    fontWeight: 600,
                                                    color: 'var(--admin-heading)',
                                                }}
                                            >
                                                {teacher.displayName || 'Unnamed User'}
                                            </div>
                                            <div className="admin-wm-dim">{teacher.email}</div>
                                        </div>
                                    </div>
                                </td>

                                {/* Role Path */}
                                <td>
                                    <span
                                        className={`admin-wm-badge ${
                                            isAdmin ? 'admin-wm-badge--warm' : 'admin-wm-badge--sage'
                                        }`}
                                    >
                                        {isAdmin ? 'SYSTEM ADMIN' : 'TEACHER'}
                                    </span>
                                </td>

                                {/* Managed Student Count */}
                                {activeTab === 'teachers' && (
                                    <td>
                                        <span className="admin-wm-badge admin-wm-badge--blue">
                                            {assignedCount} Assigned Students
                                        </span>
                                    </td>
                                )}

                                {/* Activity Status */}
                                <td>
                                    <span
                                        className={`admin-wm-badge ${
                                            isBlocked ? 'admin-wm-badge--danger' : 'admin-wm-badge--sage'
                                        }`}
                                    >
                                        {teacher.status?.toUpperCase() || 'ACTIVE'}
                                    </span>
                                </td>

                                {/* Admin Controls */}
                                <td>
                                    <div
                                        className="admin-wm-group admin-wm-group--end admin-wm-group--nowrap"
                                        style={{ gap: '6px' }}
                                    >
                                        <button
                                            type="button"
                                            className="admin-wm-icon-btn"
                                            onClick={() => onEdit(teacher)}
                                            aria-label="Edit Profile"
                                            title="Edit Profile"
                                        >
                                            <IconEdit size={18} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="admin-wm-icon-btn admin-wm-icon-btn--accent"
                                            onClick={() => onAssignStudents(teacher, 'assign-students')}
                                            aria-label="Assign Students"
                                            title="Assign Students"
                                        >
                                            <IconUserPlus size={18} aria-hidden="true" />
                                        </button>
                                        {isSuperAdmin && (
                                            <button
                                                type="button"
                                                className="admin-wm-icon-btn admin-wm-icon-btn--danger"
                                                onClick={() => onDelete(teacher)}
                                                aria-label="Delete Access"
                                                title="Delete Access"
                                            >
                                                <IconTrash size={18} aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};

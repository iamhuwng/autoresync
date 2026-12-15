import React, { useMemo } from 'react';
import { User } from './admin.types';
import './admin-warm-matte.css';

export interface StudentRequest {
    id: string;
    teacherId: string;
    studentEmail: string;
    status: 'pending' | 'approved' | 'denied';
    createdAt: number;
    approvedAt?: number;
    approvedBy?: string;
    deniedAt?: number;
    deniedBy?: string;
}

export interface RequestsPanelProps {
    requests: StudentRequest[];
    users: User[];
    loading?: boolean;
    onApprove: (requestId: string) => void;
    onDeny: (requestId: string) => void;
}

const getStatusBadgeClass = (status: StudentRequest['status']) => {
    switch (status) {
        case 'pending':
            return 'admin-wm-badge admin-wm-badge--warm';
        case 'approved':
            return 'admin-wm-badge admin-wm-badge--sage';
        case 'denied':
            return 'admin-wm-badge admin-wm-badge--danger';
        default:
            return 'admin-wm-badge';
    }
};

export const RequestsPanel: React.FC<RequestsPanelProps> = ({
    requests,
    users,
    loading = false,
    onApprove,
    onDeny,
}) => {
    const teacherMap = useMemo(() => {
        const map = new Map<string, User>();
        users.forEach((user) => {
            if (user.role === 'teacher' || user.role === 'super_admin') {
                map.set(user.uid, user);
            }
        });
        return map;
    }, [users]);

    return (
        <div className="admin-wm-root admin-wm-table-wrap">
            <table className="admin-wm-table">
                <thead>
                    <tr>
                        <th>Teacher</th>
                        <th>Student Email</th>
                        <th>Status</th>
                        <th>Date</th>
                        <th>Actions</th>
                    </tr>
                </thead>
                <tbody>
                    {requests.length === 0 ? (
                        <tr>
                            <td colSpan={5} style={{ textAlign: 'center', padding: '2rem' }}>
                                <span className="admin-wm-muted">No student requests yet.</span>
                            </td>
                        </tr>
                    ) : (
                        requests.map((request) => {
                            const teacher = teacherMap.get(request.teacherId);
                            const teacherDisplay =
                                teacher?.displayName || teacher?.email || request.teacherId;

                            return (
                                <tr key={request.id}>
                                    <td>{teacherDisplay}</td>
                                    <td>{request.studentEmail}</td>
                                    <td>
                                        <span className={getStatusBadgeClass(request.status)}>
                                            {request.status.toUpperCase()}
                                        </span>
                                    </td>
                                    <td>{new Date(request.createdAt).toLocaleDateString()}</td>
                                    <td>
                                        {request.status === 'pending' && (
                                            <div className="admin-wm-group" style={{ gap: '8px' }}>
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--primary admin-wm-btn--sm"
                                                    onClick={() => onApprove(request.id)}
                                                    disabled={loading}
                                                >
                                                    Approve
                                                </button>
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--danger admin-wm-btn--sm"
                                                    onClick={() => onDeny(request.id)}
                                                    disabled={loading}
                                                >
                                                    Deny
                                                </button>
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            );
                        })
                    )}
                </tbody>
            </table>
        </div>
    );
};

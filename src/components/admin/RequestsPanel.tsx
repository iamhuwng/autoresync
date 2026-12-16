import React, { useMemo, useState } from 'react';
import { IconCheck, IconX } from '@tabler/icons-react';
import {
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminStateBlock,
    AdminStatusPill,
    type AdminStatusTone,
} from './shell';
import { TeacherBulkDock } from '../teacher-ui/TeacherBulkDock';
import type { User } from './admin.types';
import '../../styles/admin-workspace.css';
import './admin-warm-matte.css';

export interface StudentRequest {
    id: string;
    teacherId: string;
    studentEmail: string;
    status: 'pending' | 'approved' | 'denied' | 'expired';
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
    onApprove: (requestId: string) => void | Promise<void>;
    onDeny: (requestId: string) => void | Promise<void>;
}

const ICT_TIMEZONE = 'Asia/Ho_Chi_Minh';

function formatIctDate(timestamp: number | undefined): string {
    if (!timestamp || !Number.isFinite(timestamp)) {
        return '—';
    }
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: ICT_TIMEZONE,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(timestamp));
}

function getStatusPillMeta(status: StudentRequest['status']): {
    tone: AdminStatusTone;
    label: string;
} {
    switch (status) {
        case 'pending':
            return { tone: 'warning', label: 'Pending' };
        case 'approved':
            return { tone: 'healthy', label: 'Approved' };
        case 'denied':
            return { tone: 'danger', label: 'Denied' };
        case 'expired':
            return { tone: 'neutral', label: 'Expired' };
        default:
            return { tone: 'neutral', label: String(status) };
    }
}

export const RequestsPanel: React.FC<RequestsPanelProps> = ({
    requests,
    users,
    loading = false,
    onApprove,
    onDeny,
}) => {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [pendingDenyIds, setPendingDenyIds] = useState<string[]>([]);
    const [actionBusy, setActionBusy] = useState(false);

    const teacherMap = useMemo(() => {
        const map = new Map<string, User>();
        users.forEach((user) => {
            if (user.role === 'teacher' || user.role === 'super_admin') {
                map.set(user.uid, user);
            }
        });
        return map;
    }, [users]);

    const pendingRequests = useMemo(
        () => requests.filter((req) => req.status === 'pending'),
        [requests]
    );

    const pendingIdSet = useMemo(
        () => new Set(pendingRequests.map((req) => req.id)),
        [pendingRequests]
    );

    const activeSelectedIds = useMemo(
        () => selectedIds.filter((id) => pendingIdSet.has(id)),
        [selectedIds, pendingIdSet]
    );

    const allPendingSelected =
        pendingRequests.length > 0 && activeSelectedIds.length === pendingRequests.length;

    const toggleSelectAllPending = () => {
        if (allPendingSelected) {
            setSelectedIds([]);
        } else {
            setSelectedIds(pendingRequests.map((req) => req.id));
        }
    };

    const toggleRow = (requestId: string) => {
        setSelectedIds((current) =>
            current.includes(requestId)
                ? current.filter((id) => id !== requestId)
                : [...current, requestId]
        );
    };

    const handleBulkApprove = async () => {
        if (activeSelectedIds.length === 0) return;
        setActionBusy(true);
        try {
            for (const requestId of activeSelectedIds) {
                await onApprove(requestId);
            }
            setSelectedIds([]);
        } finally {
            setActionBusy(false);
        }
    };

    const handleConfirmDeny = async () => {
        if (pendingDenyIds.length === 0) return;
        setActionBusy(true);
        try {
            for (const requestId of pendingDenyIds) {
                await onDeny(requestId);
            }
            setSelectedIds((current) => current.filter((id) => !pendingDenyIds.includes(id)));
            setPendingDenyIds([]);
        } finally {
            setActionBusy(false);
        }
    };

    if (requests.length === 0) {
        return (
            <AdminStateBlock
                variant="empty"
                title="No student assignment requests"
                detail="Requests submitted by teachers to manage students will appear here."
            />
        );
    }

    return (
        <div className="admin-wm-stack">
            <AdminLedgerTable label="Student assignment requests">
                <table>
                    <thead>
                        <tr>
                            <th style={{ width: '40px' }}>
                                <input
                                    type="checkbox"
                                    aria-label="Select all pending requests"
                                    checked={allPendingSelected}
                                    disabled={pendingRequests.length === 0}
                                    onChange={toggleSelectAllPending}
                                />
                            </th>
                            <th>Teacher</th>
                            <th>Student Email</th>
                            <th>Status</th>
                            <th>Submitted (ICT)</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {requests.map((request) => {
                            const teacher = teacherMap.get(request.teacherId);
                            const teacherDisplay =
                                teacher?.displayName || teacher?.email || request.teacherId;
                            const statusMeta = getStatusPillMeta(request.status);
                            const isPending = request.status === 'pending';
                            const isChecked = activeSelectedIds.includes(request.id);

                            return (
                                <tr key={request.id}>
                                    <td>
                                        {isPending ? (
                                            <input
                                                type="checkbox"
                                                aria-label={`Select ${request.studentEmail}`}
                                                checked={isChecked}
                                                onChange={() => toggleRow(request.id)}
                                            />
                                        ) : null}
                                    </td>
                                    <td>{teacherDisplay}</td>
                                    <td>{request.studentEmail}</td>
                                    <td>
                                        <AdminStatusPill
                                            tone={statusMeta.tone}
                                            label={statusMeta.label}
                                        />
                                    </td>
                                    <td className="admin-tabular-nums">
                                        {formatIctDate(request.createdAt)}
                                    </td>
                                    <td>
                                        {isPending ? (
                                            <div className="admin-wm-group" style={{ gap: '8px' }}>
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--primary admin-wm-btn--sm"
                                                    onClick={() => void onApprove(request.id)}
                                                    disabled={loading || actionBusy}
                                                >
                                                    <IconCheck size={14} stroke={1.9} aria-hidden="true" />
                                                    <span>Approve</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--danger admin-wm-btn--sm"
                                                    onClick={() => setPendingDenyIds([request.id])}
                                                    disabled={loading || actionBusy}
                                                >
                                                    <IconX size={14} stroke={1.9} aria-hidden="true" />
                                                    <span>Deny</span>
                                                </button>
                                            </div>
                                        ) : (
                                            <span className="admin-wm-dim">—</span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </AdminLedgerTable>

            <TeacherBulkDock
                selectedCount={activeSelectedIds.length}
                itemLabelSingular="request"
                itemLabelPlural="requests"
                onClear={() => setSelectedIds([])}
                actions={[
                    {
                        id: 'approve-selected',
                        label: 'Approve Selected',
                        tone: 'primary',
                        disabled: loading || actionBusy,
                        onClick: () => void handleBulkApprove(),
                    },
                    {
                        id: 'deny-selected',
                        label: 'Deny Selected',
                        tone: 'danger',
                        disabled: loading || actionBusy,
                        onClick: () => setPendingDenyIds([...activeSelectedIds]),
                    },
                ]}
            />

            <AdminDangerConfirmDialog
                opened={pendingDenyIds.length > 0}
                onClose={() => setPendingDenyIds([])}
                onConfirm={handleConfirmDeny}
                tier="standard"
                title={
                    pendingDenyIds.length > 1
                        ? `Deny ${pendingDenyIds.length} assignment requests`
                        : 'Deny assignment request'
                }
                description="Denied requests will not link the student to the requesting teacher. This decision is recorded in the audit log."
                impactItems={[
                    {
                        label: 'Requests to Deny',
                        value: String(pendingDenyIds.length),
                        tone: 'danger',
                    },
                ]}
                confirmLabel={pendingDenyIds.length > 1 ? 'Deny Selected' : 'Deny Request'}
                busy={actionBusy}
                busyMessage="Denying request..."
            />
        </div>
    );
};

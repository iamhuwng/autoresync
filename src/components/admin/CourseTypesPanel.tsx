import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconCheck, IconX } from '@tabler/icons-react';
import type { User } from './admin.types';
import type { CourseType, PendingTypeRequest } from '../../types/admin.types';
import { ROUTES } from '../../constants/routes';
import { AdminLedgerTable, AdminStateBlock, AdminStatusPill } from './shell';
import './admin-warm-matte.css';

export type TypeRequest = PendingTypeRequest;

export interface CourseTypesPanelProps {
    readonly courseTypes: CourseType[];
    readonly pendingRequests: PendingTypeRequest[];
    readonly users: User[];
    readonly loading?: boolean;
    readonly onApprove: (requestId: string) => void;
    readonly onReject: (requestId: string) => void;
}

const ICT_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

function formatIctTimestamp(timestamp?: number): string {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
        return 'Not set';
    }
    return `${ICT_DATETIME_FORMATTER.format(new Date(timestamp))} ICT`;
}

export const CourseTypesPanel: React.FC<CourseTypesPanelProps> = ({
    courseTypes,
    pendingRequests,
    users,
    loading = false,
    onApprove,
    onReject,
}) => {
    const navigate = useNavigate();

    const userMap = useMemo(() => {
        const map = new Map<string, User>();
        for (const user of users) {
            if (user.uid) {
                map.set(user.uid, user);
            }
        }
        return map;
    }, [users]);

    if (loading) {
        return <AdminStateBlock variant="loading" title="Loading course types..." />;
    }

    return (
        <div className="admin-wm-stack admin-wm-stack--lg">
            <section className="admin-wm-stack" aria-label="Pending course type requests">
                <div className="admin-wm-group admin-wm-group--between">
                    <h3 className="admin-wm-section-title">Pending Requests</h3>
                    <span className="admin-wm-muted admin-tabular-nums">
                        {pendingRequests.length} pending
                    </span>
                </div>

                {pendingRequests.length === 0 ? (
                    <AdminStateBlock
                        variant="empty"
                        title="No pending course type requests."
                        compact
                    />
                ) : (
                    <AdminLedgerTable label="Pending course type requests">
                        <table>
                            <thead>
                                <tr>
                                    <th scope="col">Type Name</th>
                                    <th scope="col">Requester</th>
                                    <th scope="col">Requested (ICT)</th>
                                    <th scope="col">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {pendingRequests.map((request) => {
                                    const requester = userMap.get(request.requestedBy);
                                    const requesterDisplay =
                                        requester?.displayName ||
                                        requester?.email ||
                                        request.requestedBy ||
                                        'Unknown';

                                    return (
                                        <tr key={request.id}>
                                            <td style={{ fontWeight: 600 }}>{request.name}</td>
                                            <td>
                                                {request.requestedBy ? (
                                                    <button
                                                        type="button"
                                                        className="admin-entity-link"
                                                        onClick={() =>
                                                            navigate(
                                                                `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                                    request.requestedBy
                                                                )}`
                                                            )
                                                        }
                                                    >
                                                        {requesterDisplay}
                                                    </button>
                                                ) : (
                                                    requesterDisplay
                                                )}
                                            </td>
                                            <td className="admin-tabular-nums">
                                                {formatIctTimestamp(request.requestedAt)}
                                            </td>
                                            <td>
                                                <div className="admin-wm-group admin-wm-group--nowrap">
                                                    <button
                                                        type="button"
                                                        className="admin-wm-btn admin-wm-btn--soft admin-wm-btn--sm"
                                                        aria-label={`Approve ${request.name}`}
                                                        onClick={() => onApprove(request.id)}
                                                    >
                                                        <IconCheck
                                                            size={14}
                                                            stroke={1.9}
                                                            aria-hidden="true"
                                                        />
                                                        <span>Approve</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="admin-wm-btn admin-wm-btn--danger admin-wm-btn--sm"
                                                        aria-label={`Reject ${request.name}`}
                                                        onClick={() => onReject(request.id)}
                                                    >
                                                        <IconX
                                                            size={14}
                                                            stroke={1.9}
                                                            aria-hidden="true"
                                                        />
                                                        <span>Reject</span>
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </AdminLedgerTable>
                )}
            </section>

            <section className="admin-wm-stack" aria-label="Active course types">
                <div className="admin-wm-group admin-wm-group--between">
                    <h3 className="admin-wm-section-title">Active Course Types</h3>
                    <span className="admin-wm-muted admin-tabular-nums">
                        {courseTypes.length} active
                    </span>
                </div>

                {courseTypes.length === 0 ? (
                    <AdminStateBlock variant="empty" title="No course types configured." compact />
                ) : (
                    <AdminLedgerTable label="Course types">
                        <table>
                            <thead>
                                <tr>
                                    <th scope="col">Course Type</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Created (ICT)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {courseTypes.map((courseType) => (
                                    <tr key={courseType.id}>
                                        <td style={{ fontWeight: 600 }}>{courseType.name}</td>
                                        <td>
                                            <AdminStatusPill
                                                tone={
                                                    courseType.status === 'active'
                                                        ? 'healthy'
                                                        : 'neutral'
                                                }
                                                label={
                                                    courseType.status === 'active'
                                                        ? 'Active'
                                                        : courseType.status || 'Active'
                                                }
                                            />
                                        </td>
                                        <td className="admin-tabular-nums">
                                            {formatIctTimestamp(courseType.createdAt)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </AdminLedgerTable>
                )}
            </section>
        </div>
    );
};

export default CourseTypesPanel;

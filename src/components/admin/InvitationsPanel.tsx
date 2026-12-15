import React, { useEffect, useRef, useState } from 'react';
import { IconUserPlus, IconCheck, IconCopy } from '@tabler/icons-react';
import { useClipboard } from '../../core/platform';
import './admin-warm-matte.css';

export interface Invitation {
    code: string;
    status: 'active' | 'used' | 'expired' | 'revoked';
    createdAt: number;
    expiresAt: number;
    usedAt?: number;
    usedBy?: string;
}

export interface InvitationsPanelProps {
    invitations: Invitation[];
    loading?: boolean;
    onGenerate: () => void;
    onRevoke: (code: string) => void;
}

const getStatusBadge = (invite: Invitation) => {
    const statusConfig: Record<Invitation['status'], { className: string; label: string }> = {
        active: { className: 'admin-wm-badge admin-wm-badge--sage', label: 'Active' },
        used: { className: 'admin-wm-badge admin-wm-badge--blue', label: 'Used' },
        expired: { className: 'admin-wm-badge admin-wm-badge--warm', label: 'Expired' },
        revoked: { className: 'admin-wm-badge admin-wm-badge--danger', label: 'Revoked' },
    };

    const config = statusConfig[invite.status] || {
        className: 'admin-wm-badge',
        label: invite.status,
    };

    return <span className={config.className}>{config.label}</span>;
};

export const InvitationsPanel: React.FC<InvitationsPanelProps> = ({
    invitations,
    loading = false,
    onGenerate,
    onRevoke,
}) => {
    const { writeText } = useClipboard();
    const [copiedCode, setCopiedCode] = useState<string | null>(null);
    const copyResetTimerRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (copyResetTimerRef.current !== null) {
                window.clearTimeout(copyResetTimerRef.current);
            }
        };
    }, []);

    const handleCopy = async (code: string) => {
        const copied = await writeText(code);
        if (!copied) {
            return;
        }
        setCopiedCode(code);
        if (copyResetTimerRef.current !== null) {
            window.clearTimeout(copyResetTimerRef.current);
        }
        copyResetTimerRef.current = window.setTimeout(() => {
            setCopiedCode((current) => (current === code ? null : current));
            copyResetTimerRef.current = null;
        }, 2000);
    };

    return (
        <div className="admin-wm-root admin-wm-stack">
            <div>
                <button
                    type="button"
                    className="admin-wm-btn admin-wm-btn--primary"
                    onClick={onGenerate}
                    disabled={loading}
                >
                    <IconUserPlus size={16} aria-hidden="true" />
                    <span>{loading ? 'Generating...' : 'Generate Invitation'}</span>
                </button>
            </div>

            <div className="admin-wm-table-wrap">
                <table className="admin-wm-table">
                    <thead>
                        <tr>
                            <th>Code</th>
                            <th>Status</th>
                            <th>Created At</th>
                            <th>Expires At</th>
                            <th>Action</th>
                        </tr>
                    </thead>
                    <tbody>
                        {invitations.length === 0 ? (
                            <tr>
                                <td colSpan={5} style={{ textAlign: 'center', padding: '2rem' }}>
                                    <span className="admin-wm-muted">
                                        No invitations yet. Generate one to get started!
                                    </span>
                                </td>
                            </tr>
                        ) : (
                            invitations.map((invite) => {
                                const isCopied = copiedCode === invite.code;
                                return (
                                    <tr key={invite.code}>
                                        <td>
                                            <div className="admin-wm-group admin-wm-group--nowrap" style={{ gap: '6px' }}>
                                                <code
                                                    style={{
                                                        fontFamily: "ui-monospace, 'SFMono-Regular', Menlo, monospace",
                                                        fontSize: '0.84375rem',
                                                        color: 'var(--admin-heading)',
                                                    }}
                                                >
                                                    {invite.code}
                                                </code>
                                                <button
                                                    type="button"
                                                    className={`admin-wm-icon-btn${isCopied ? ' admin-wm-icon-btn--accent' : ''}`}
                                                    onClick={() => void handleCopy(invite.code)}
                                                    aria-label={
                                                        isCopied
                                                            ? `Copied invitation code ${invite.code}`
                                                            : `Copy invitation code ${invite.code}`
                                                    }
                                                    title={isCopied ? 'Copied' : 'Copy code'}
                                                >
                                                    {isCopied ? (
                                                        <IconCheck size={16} aria-hidden="true" />
                                                    ) : (
                                                        <IconCopy size={16} aria-hidden="true" />
                                                    )}
                                                </button>
                                            </div>
                                        </td>

                                        <td>{getStatusBadge(invite)}</td>

                                        <td>{new Date(invite.createdAt).toLocaleDateString()}</td>

                                        <td>{new Date(invite.expiresAt).toLocaleDateString()}</td>

                                        <td>
                                            {invite.status === 'active' && (
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--danger admin-wm-btn--sm"
                                                    onClick={() => onRevoke(invite.code)}
                                                >
                                                    Revoke
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

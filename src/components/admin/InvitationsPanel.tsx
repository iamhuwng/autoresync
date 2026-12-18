import React, { useEffect, useRef, useState } from 'react';
import { IconCheck, IconCopy, IconLink, IconTrash, IconUserPlus } from '@tabler/icons-react';
import {
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminStateBlock,
    AdminStatusPill,
    type AdminStatusTone,
} from './shell';
import { toast } from '../modern/ToastNotification';
import { ROUTES } from '../../constants/routes';
import { useClipboard } from '../../core/platform';
import '../../styles/admin-workspace.css';
import './admin-warm-matte.css';

export interface Invitation {
    code: string;
    status: 'active' | 'used' | 'redeemed' | 'expired' | 'revoked';
    createdAt: number;
    expiresAt: number;
    usedAt?: number;
    usedBy?: string;
    redeemedAt?: number;
    redeemedBy?: string;
}

export interface InvitationsPanelProps {
    invitations: Invitation[];
    loading?: boolean;
    onGenerate: (expiresInDays?: number) => void | Promise<void>;
    onRevoke: (code: string) => void | Promise<void>;
}

const ICT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const EXPIRY_OPTIONS = [3, 7, 14, 30] as const;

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

function getInviteStatusMeta(invite: Invitation): { tone: AdminStatusTone; label: string } {
    if (invite.status === 'active' && invite.expiresAt < Date.now()) {
        return { tone: 'warning', label: 'Expired' };
    }
    switch (invite.status) {
        case 'active':
            return { tone: 'healthy', label: 'Active' };
        case 'used':
        case 'redeemed':
            return { tone: 'info', label: 'Redeemed' };
        case 'expired':
            return { tone: 'warning', label: 'Expired' };
        case 'revoked':
            return { tone: 'danger', label: 'Revoked' };
        default:
            return { tone: 'neutral', label: String(invite.status) };
    }
}

function buildInviteUrl(code: string): string {
    const origin =
        typeof window !== 'undefined' && window.location?.origin
            ? window.location.origin
            : 'https://hocthem.net';
    return `${origin}${ROUTES.TEACHER_INVITE}?code=${encodeURIComponent(code)}`;
}

export const InvitationsPanel: React.FC<InvitationsPanelProps> = ({
    invitations,
    loading = false,
    onGenerate,
    onRevoke,
}) => {
    const { writeText } = useClipboard();
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const [expiryDays, setExpiryDays] = useState<number>(7);
    const [pendingRevoke, setPendingRevoke] = useState<Invitation | null>(null);
    const [revokeBusy, setRevokeBusy] = useState(false);
    const copyResetTimerRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (copyResetTimerRef.current !== null) {
                window.clearTimeout(copyResetTimerRef.current);
            }
        };
    }, []);

    const handleCopy = async (key: string, value: string, label: string) => {
        const copied = await writeText(value);
        if (!copied) {
            toast.error('Clipboard access is unavailable.');
            return;
        }
        setCopiedKey(key);
        toast.success(`Copied ${label}.`);
        if (copyResetTimerRef.current !== null) {
            window.clearTimeout(copyResetTimerRef.current);
        }
        copyResetTimerRef.current = window.setTimeout(() => {
            setCopiedKey((current) => (current === key ? null : current));
            copyResetTimerRef.current = null;
        }, 2000);
    };

    const handleConfirmRevoke = async () => {
        if (!pendingRevoke) return;
        setRevokeBusy(true);
        try {
            await onRevoke(pendingRevoke.code);
            setPendingRevoke(null);
        } finally {
            setRevokeBusy(false);
        }
    };

    return (
        <div className="admin-wm-stack">
            <div className="admin-sheet admin-wm-group admin-wm-group--between">
                <div className="admin-wm-group">
                    <label htmlFor="invitation-expiry" className="admin-wm-label">
                        Expires in
                    </label>
                    <select
                        id="invitation-expiry"
                        className="admin-wm-select"
                        style={{ width: 'auto', minWidth: '124px' }}
                        value={expiryDays}
                        onChange={(event) => setExpiryDays(Number(event.target.value))}
                        disabled={loading}
                    >
                        {EXPIRY_OPTIONS.map((days) => (
                            <option key={days} value={days}>
                                {days} days
                            </option>
                        ))}
                    </select>
                    <button
                        type="button"
                        className="admin-wm-btn admin-wm-btn--primary"
                        onClick={() => void onGenerate(expiryDays)}
                        disabled={loading}
                    >
                        <IconUserPlus size={16} stroke={1.85} aria-hidden="true" />
                        <span>{loading ? 'Generating...' : 'Generate Invitation'}</span>
                    </button>
                </div>
                <span className="admin-wm-dim admin-tabular-nums">
                    {invitations.length} {invitations.length === 1 ? 'code' : 'codes'}
                </span>
            </div>

            {invitations.length === 0 ? (
                <AdminStateBlock
                    variant="empty"
                    title="No teacher invitations yet"
                    detail="Generate a time-limited invite code to onboard a teacher."
                />
            ) : (
                <AdminLedgerTable label="Teacher invitations">
                    <table>
                        <thead>
                            <tr>
                                <th>Invite Code</th>
                                <th>Status</th>
                                <th>Created (ICT)</th>
                                <th>Expires (ICT)</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {invitations.map((invite) => {
                                const codeKey = `code:${invite.code}`;
                                const urlKey = `url:${invite.code}`;
                                const isCodeCopied = copiedKey === codeKey;
                                const isUrlCopied = copiedKey === urlKey;
                                const statusMeta = getInviteStatusMeta(invite);
                                const isRevocable =
                                    invite.status === 'active' && invite.expiresAt >= Date.now();

                                return (
                                    <tr key={invite.code}>
                                        <td>
                                            <div className="admin-wm-group admin-wm-group--nowrap" style={{ gap: '6px' }}>
                                                <code
                                                    style={{
                                                        fontFamily: 'var(--admin-mono)',
                                                        fontSize: '0.84375rem',
                                                        color: 'var(--admin-heading)',
                                                    }}
                                                >
                                                    {invite.code}
                                                </code>
                                                <button
                                                    type="button"
                                                    className={`admin-wm-icon-btn${isCodeCopied ? ' admin-wm-icon-btn--accent' : ''}`}
                                                    onClick={() =>
                                                        void handleCopy(
                                                            codeKey,
                                                            invite.code,
                                                            `code ${invite.code}`
                                                        )
                                                    }
                                                    aria-label={
                                                        isCodeCopied
                                                            ? `Copied invitation code ${invite.code}`
                                                            : `Copy invitation code ${invite.code}`
                                                    }
                                                    title={isCodeCopied ? 'Copied' : 'Copy code'}
                                                >
                                                    {isCodeCopied ? (
                                                        <IconCheck size={15} stroke={1.9} aria-hidden="true" />
                                                    ) : (
                                                        <IconCopy size={15} stroke={1.9} aria-hidden="true" />
                                                    )}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--sm"
                                                    onClick={() =>
                                                        void handleCopy(
                                                            urlKey,
                                                            buildInviteUrl(invite.code),
                                                            `invite link for ${invite.code}`
                                                        )
                                                    }
                                                    aria-label={`Copy invite URL for ${invite.code}`}
                                                >
                                                    {isUrlCopied ? (
                                                        <IconCheck size={14} stroke={1.9} aria-hidden="true" />
                                                    ) : (
                                                        <IconLink size={14} stroke={1.9} aria-hidden="true" />
                                                    )}
                                                    <span>{isUrlCopied ? 'Copied URL' : 'Copy Link'}</span>
                                                </button>
                                            </div>
                                        </td>

                                        <td>
                                            <AdminStatusPill
                                                tone={statusMeta.tone}
                                                label={statusMeta.label}
                                            />
                                        </td>

                                        <td className="admin-tabular-nums">
                                            {formatIctDate(invite.createdAt)}
                                        </td>

                                        <td className="admin-tabular-nums">
                                            {formatIctDate(invite.expiresAt)}
                                        </td>

                                        <td>
                                            {isRevocable ? (
                                                <button
                                                    type="button"
                                                    className="admin-wm-btn admin-wm-btn--danger admin-wm-btn--sm"
                                                    onClick={() => setPendingRevoke(invite)}
                                                    disabled={loading}
                                                >
                                                    <IconTrash size={14} stroke={1.85} aria-hidden="true" />
                                                    <span>Revoke</span>
                                                </button>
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
            )}

            <AdminDangerConfirmDialog
                opened={Boolean(pendingRevoke)}
                onClose={() => setPendingRevoke(null)}
                onConfirm={handleConfirmRevoke}
                tier="standard"
                title="Revoke teacher invitation"
                description={
                    pendingRevoke
                        ? `Revoking code ${pendingRevoke.code} immediately prevents it from being redeemed.`
                        : ''
                }
                impactItems={
                    pendingRevoke
                        ? [
                              { label: 'Invite Code', value: pendingRevoke.code, tone: 'warning' },
                              {
                                  label: 'Current Expiry (ICT)',
                                  value: formatIctDate(pendingRevoke.expiresAt),
                              },
                          ]
                        : undefined
                }
                confirmLabel="Revoke Invitation"
                busy={revokeBusy}
                busyMessage="Revoking invitation..."
            />
        </div>
    );
};

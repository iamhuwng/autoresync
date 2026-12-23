import React, { useEffect, useId, useState } from 'react';
import {
    IconAlertTriangle,
    IconInfoCircle,
    IconShieldCheck,
} from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../assignment/NativeDialog';
import './AdminDangerConfirmDialog.css';

export interface AdminDangerImpactItem {
    readonly label: string;
    readonly value: string;
    readonly tone?: 'neutral' | 'warning' | 'danger' | 'success';
}

export interface AdminDangerConfirmDialogProps {
    readonly opened: boolean;
    readonly onClose: () => void;
    readonly onConfirm: () => void | Promise<void>;
    readonly tier: 'standard' | 'high-impact';
    readonly title: string;
    readonly description: React.ReactNode;
    readonly impactItems?: readonly AdminDangerImpactItem[];
    readonly safetyNotice?: React.ReactNode;
    readonly confirmationPhrase?: string;
    readonly confirmLabel: string;
    readonly cancelLabel?: string;
    readonly tone?: 'danger' | 'warning' | 'primary';
    readonly confirmDisabled?: boolean;
    readonly busy?: boolean;
    readonly busyMessage?: string;
}

/**
 * Two-tier confirmation dialog built on canonical NativeDialog (<dialog>):
 * - Tier 1 (`standard`): impact summary + optional safety notice + safe Cancel autofocus.
 * - Tier 2 (`high-impact`): adds monospace phrase verification before enabling Confirm.
 * Locks backdrop dismissal (`closeOnBackdropClick={false}`) and reserves inline busy
 * notice height with `visibility: hidden` so action buttons never shift under the pointer.
 */
export const AdminDangerConfirmDialog: React.FC<AdminDangerConfirmDialogProps> = ({
    opened,
    onClose,
    onConfirm,
    tier,
    title,
    description,
    impactItems,
    safetyNotice,
    confirmationPhrase,
    confirmLabel,
    cancelLabel = 'Cancel',
    tone = 'danger',
    confirmDisabled: confirmDisabledProp = false,
    busy = false,
    busyMessage,
}) => {
    const [typedPhrase, setTypedPhrase] = useState('');
    const phraseInputId = useId();
    const busyNoticeId = useId();

    useEffect(() => {
        if (!opened) {
            setTypedPhrase('');
        }
    }, [opened]);

    const normalizedPhrase = confirmationPhrase?.trim() ?? '';
    const requiresPhrase = tier === 'high-impact' && normalizedPhrase.length > 0;
    const phraseMatches = !requiresPhrase || typedPhrase.trim() === normalizedPhrase;
    const confirmDisabled = busy || !phraseMatches || confirmDisabledProp;

    const iconBadgeToneClass =
        tone === 'danger'
            ? 'admin-danger-dialog__icon-badge--danger'
            : tone === 'warning'
                ? 'admin-danger-dialog__icon-badge--warning'
                : 'admin-danger-dialog__icon-badge--primary';

    const confirmToneClass =
        tone === 'danger'
            ? 'admin-danger-dialog__btn--danger'
            : tone === 'warning'
                ? 'admin-danger-dialog__btn--warning'
                : 'admin-danger-dialog__btn--primary';

    const headerIcon = (
        <span className={`admin-danger-dialog__icon-badge ${iconBadgeToneClass}`} aria-hidden="true">
            {tone === 'primary' ? (
                <IconInfoCircle size={17} stroke={1.9} />
            ) : (
                <IconAlertTriangle size={17} stroke={1.9} />
            )}
        </span>
    );

    const footer = (
        <div className="admin-danger-dialog__footer-inner">
            <div
                id={busyNoticeId}
                className={`admin-danger-dialog__busy-slot${busy ? ' is-visible' : ''}`}
                role="status"
                aria-live="polite"
            >
                <span className="admin-danger-dialog__busy-spinner" aria-hidden="true" />
                <span>{busyMessage || 'Processing action…'}</span>
            </div>
            <div className="admin-danger-dialog__actions">
                <button
                    ref={setNativeDialogAutofocus}
                    type="button"
                    className="admin-danger-dialog__btn admin-danger-dialog__btn--cancel"
                    disabled={busy}
                    onClick={onClose}
                >
                    {cancelLabel}
                </button>
                <button
                    type="button"
                    className={`admin-danger-dialog__btn ${confirmToneClass}`}
                    disabled={confirmDisabled}
                    aria-describedby={busy ? busyNoticeId : undefined}
                    onClick={() => void onConfirm()}
                >
                    {confirmLabel}
                </button>
            </div>
        </div>
    );

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title={title}
            icon={headerIcon}
            size={tier === 'high-impact' ? 'md' : 'sm'}
            busy={busy}
            closeOnBackdropClick={false}
            footer={footer}
            className="admin-danger-dialog"
        >
            <div className="admin-danger-dialog__content">
                <div className="admin-danger-dialog__description">{description}</div>

                {impactItems && impactItems.length > 0 && (
                    <div className="admin-danger-dialog__impact" aria-label="Impact summary">
                        <div className="admin-danger-dialog__impact-head">Impact Summary</div>
                        <dl className="admin-danger-dialog__impact-list">
                            {impactItems.map((item) => (
                                <div key={item.label} className="admin-danger-dialog__impact-row">
                                    <dt className="admin-danger-dialog__impact-label">{item.label}</dt>
                                    <dd
                                        className={`admin-danger-dialog__impact-value is-${item.tone ?? 'neutral'}`}
                                    >
                                        {item.value}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                )}

                {safetyNotice && (
                    <div className="admin-danger-dialog__safety-notice" role="note">
                        <IconShieldCheck
                            size={16}
                            stroke={1.85}
                            className="admin-danger-dialog__safety-icon"
                            aria-hidden="true"
                        />
                        <div className="admin-danger-dialog__safety-body">{safetyNotice}</div>
                    </div>
                )}

                {requiresPhrase && (
                    <div className="admin-danger-dialog__phrase-field">
                        <label htmlFor={phraseInputId} className="admin-danger-dialog__phrase-label">
                            Type <code className="admin-danger-dialog__phrase-code">{normalizedPhrase}</code> to confirm
                        </label>
                        <input
                            id={phraseInputId}
                            type="text"
                            className="admin-danger-dialog__phrase-input"
                            value={typedPhrase}
                            onChange={(event) => setTypedPhrase(event.target.value)}
                            placeholder={normalizedPhrase}
                            disabled={busy}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                        />
                    </div>
                )}
            </div>
        </NativeDialog>
    );
};

/**
 * AlertMessages Component
 *
 * Displays dismissible Warm-Matte error and success alerts.
 * Supports both onClear* and onDismiss* callbacks for full caller compatibility.
 */

import { IconBan, IconCheck, IconX } from '@tabler/icons-react';
import './admin-warm-matte.css';

export interface AlertMessagesProps {
    error: string | null;
    successMessage: string | null;
    onClearError?: () => void;
    onClearSuccess?: () => void;
    onDismissError?: () => void;
    onDismissSuccess?: () => void;
}

export function AlertMessages({
    error,
    successMessage,
    onClearError,
    onClearSuccess,
    onDismissError,
    onDismissSuccess,
}: AlertMessagesProps) {
    if (!error && !successMessage) {
        return null;
    }

    const handleClearError = onClearError ?? onDismissError;
    const handleClearSuccess = onClearSuccess ?? onDismissSuccess;

    return (
        <div className="admin-wm-root admin-wm-stack" style={{ marginBottom: '1rem' }}>
            {error && (
                <div className="admin-wm-alert admin-wm-alert--error" role="alert">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0 }}>
                        <IconBan size={18} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                        <div style={{ minWidth: 0 }}>
                            <div className="admin-wm-alert-title">Error</div>
                            <div>{error}</div>
                        </div>
                    </div>
                    {handleClearError && (
                        <button
                            type="button"
                            className="admin-wm-icon-btn admin-wm-icon-btn--danger"
                            onClick={handleClearError}
                            aria-label="Dismiss error"
                        >
                            <IconX size={16} aria-hidden="true" />
                        </button>
                    )}
                </div>
            )}
            {successMessage && (
                <div className="admin-wm-alert admin-wm-alert--success" role="status">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0 }}>
                        <IconCheck size={18} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                        <div style={{ minWidth: 0 }}>
                            <div className="admin-wm-alert-title">Success</div>
                            <div>{successMessage}</div>
                        </div>
                    </div>
                    {handleClearSuccess && (
                        <button
                            type="button"
                            className="admin-wm-icon-btn admin-wm-icon-btn--accent"
                            onClick={handleClearSuccess}
                            aria-label="Dismiss success"
                        >
                            <IconX size={16} aria-hidden="true" />
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

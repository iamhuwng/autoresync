/**
 * VoidTaskButton — PRD-0030 Task 5.7
 * Button to void/unvoid a writing task.
 * Voiding requires a reason (min 10 chars) + confirmation.
 * Synced with Teacher View Warm-Matte tokens; zero Mantine, zero emojis.
 */

import { useState } from 'react';
import { IconArrowBackUp, IconBan } from '@tabler/icons-react';

interface VoidTaskButtonProps {
    taskNumber: 1 | 2;
    isVoided: boolean;
    voidReason?: string;
    onVoid: (reason: string) => void;
    onUnvoid: () => void;
}

export default function VoidTaskButton({
    taskNumber,
    isVoided,
    voidReason,
    onVoid,
    onUnvoid,
}: VoidTaskButtonProps) {
    const [expanded, setExpanded] = useState(false);
    const [reason, setReason] = useState('');

    const handleConfirmVoid = () => {
        if (reason.trim().length < 10) return;
        onVoid(reason.trim());
        setExpanded(false);
        setReason('');
    };

    if (isVoided) {
        return (
            <div className="wgp-void-card wgp-void-card--voided">
                <div className="wgp-void-header">
                    <div>
                        <span className="wgp-void-title">
                            <IconBan size={14} stroke={1.9} aria-hidden="true" />
                            <span>Task {taskNumber} Voided</span>
                        </span>
                        {voidReason && (
                            <div className="wgp-void-reason-text">
                                Reason: {voidReason}
                            </div>
                        )}
                    </div>
                    <button
                        type="button"
                        className="wgp-void-undo-btn"
                        onClick={onUnvoid}
                    >
                        <IconArrowBackUp size={13} stroke={2} aria-hidden="true" />
                        <span>Undo Void</span>
                    </button>
                </div>
            </div>
        );
    }

    if (!expanded) {
        return (
            <button
                type="button"
                className="wgp-void-trigger"
                onClick={() => setExpanded(true)}
            >
                <IconBan size={14} stroke={1.9} aria-hidden="true" />
                <span>Void Task {taskNumber}</span>
            </button>
        );
    }

    return (
        <div className="wgp-void-card">
            <div className="wgp-void-title">
                <IconBan size={14} stroke={1.9} aria-hidden="true" />
                <span>Void Task {taskNumber}</span>
            </div>
            <textarea
                className="wgp-void-textarea"
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="Reason for voiding (min 10 characters)..."
                rows={2}
            />
            <div className="wgp-void-footer">
                <span className="wgp-void-counter">
                    {reason.trim().length}/10 characters minimum
                </span>
                <div className="wgp-void-actions">
                    <button
                        type="button"
                        className="wgp-void-cancel-btn"
                        onClick={() => { setExpanded(false); setReason(''); }}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="wgp-void-confirm-btn"
                        onClick={handleConfirmVoid}
                        disabled={reason.trim().length < 10}
                    >
                        Confirm Void
                    </button>
                </div>
            </div>
        </div>
    );
}

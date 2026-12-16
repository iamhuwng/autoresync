/**
 * VoidTaskButton — Per-task void trigger inside .wgp-utility-links + shared NativeDialog.
 * Quiet utility link at rest (red ink on hover/focus only), opening a native <dialog>
 * showing task title, ~80-char essay excerpt, min-10-char reason textarea, and explicit
 * "Void Task N" confirmation. Participates automatically in Contract 2 Priority 1.
 * Zero Mantine, zero emojis.
 */

import { useEffect, useState } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';

export interface VoidTaskButtonProps {
    taskNumber: 1 | 2;
    isVoided: boolean;
    voidReason?: string;
    essayExcerpt?: string;
    onVoid: (reason: string) => void;
    onUnvoid: () => void;
}

function formatEssayExcerpt(rawText?: string): string {
    const normalized = (rawText || '').replace(/\s+/g, ' ').trim();
    if (!normalized) {
        return 'No essay text submitted for this task.';
    }
    if (normalized.length <= 80) {
        return normalized;
    }
    return `${normalized.slice(0, 79).trimEnd()}…`;
}

export default function VoidTaskButton({
    taskNumber,
    isVoided,
    essayExcerpt,
    onVoid,
    onUnvoid,
}: VoidTaskButtonProps) {
    const [dialogOpen, setDialogOpen] = useState(false);
    const [reason, setReason] = useState('');

    useEffect(() => {
        setDialogOpen(false);
        setReason('');
    }, [taskNumber]);

    const handleClose = () => {
        setDialogOpen(false);
        setReason('');
    };

    const handleConfirmVoid = () => {
        const trimmed = reason.trim();
        if (trimmed.length < 10) return;
        onVoid(trimmed);
        handleClose();
    };

    if (isVoided) {
        return (
            <button
                type="button"
                className="wgp-utility-link wgp-utility-link--danger"
                onClick={onUnvoid}
            >
                Undo void (Task {taskNumber})
            </button>
        );
    }

    const excerpt = formatEssayExcerpt(essayExcerpt);

    return (
        <>
            <button
                type="button"
                className="wgp-utility-link wgp-utility-link--danger"
                onClick={() => setDialogOpen(true)}
            >
                Void Task {taskNumber}…
            </button>

            <NativeDialog
                opened={dialogOpen}
                onClose={handleClose}
                title={`Void Task ${taskNumber}`}
                size="sm"
                className="teacher-modal-dialog wgp-dialog"
            >
                <div className="wgp-dialog-body">
                    <p className="wgp-modal-copy">
                        Voiding excludes Task {taskNumber} from criterion scoring and marks it as voided on the published report.
                    </p>
                    <blockquote className="wgp-void-excerpt" aria-label={`Task ${taskNumber} essay excerpt`}>
                        &ldquo;{excerpt}&rdquo;
                    </blockquote>
                    <textarea
                        className="wgp-modal-textarea"
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder={`Reason for voiding Task ${taskNumber} (min 10 characters)...`}
                        aria-label={`Reason for voiding Task ${taskNumber}`}
                        rows={3}
                        autoFocus
                    />
                    <div className="wgp-void-footer">
                        <span className="wgp-void-counter">
                            {reason.trim().length}/10 characters minimum
                        </span>
                        <div className="wgp-modal-actions">
                            <button
                                type="button"
                                className="wgp-secondary-btn"
                                onClick={handleClose}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="wgp-danger-btn"
                                onClick={handleConfirmVoid}
                                disabled={reason.trim().length < 10}
                            >
                                Void Task {taskNumber}
                            </button>
                        </div>
                    </div>
                </div>
            </NativeDialog>
        </>
    );
}

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import { TeacherDialogToastHost } from '../teacher-ui/TeacherDialogToastHost';
import type { MaterialBookMetadata } from '../../types/materialCatalog.types';
import { oppositeBookMode } from '../../services/materialCatalog/bookSuccessor.service';
import './CreateBookModal.css';

interface CreateBookSuccessorModalProps {
    readonly opened: boolean;
    readonly predecessor: MaterialBookMetadata | null;
    readonly onClose: () => void;
    readonly onCreate: (input: {
        readonly reason: string;
        readonly targetMode: 'materials' | 'pdf';
    }) => Promise<void> | void;
}

const modeLabel = (mode: 'materials' | 'pdf'): string =>
    mode === 'materials' ? 'Materials' : 'PDF source';

const CreateBookSuccessorModal = ({
    opened,
    predecessor,
    onClose,
    onCreate,
}: CreateBookSuccessorModalProps) => {
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();
    const fromMode = predecessor?.bookMode ?? 'materials';
    const targetMode = useMemo(() => oppositeBookMode(fromMode), [fromMode]);
    const hasReason = Boolean(reason.trim());

    useEffect(() => {
        if (!opened) {
            setReason('');
            setError('');
            setSaving(false);
        }
    }, [opened]);

    const isOpen = opened && Boolean(predecessor);

    const close = useCallback(() => {
        if (!saving) {
            setReason('');
            setError('');
            onClose();
        }
    }, [onClose, saving]);

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!isOpen || !dialog) return undefined;

        if (!dialog.open) {
            if (typeof dialog.showModal === 'function') {
                dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
        }

        return () => {
            if (!dialog.open) return;
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        };
    }, [isOpen]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!isOpen || !dialog) return undefined;

        const handleCancel = (event: Event) => {
            if (saving) {
                event.preventDefault();
            }
        };

        const handleNativeClose = () => {
            if (!dialog.isConnected || dialog.open) return;
            dialog.returnValue = '';
            close();
        };

        dialog.addEventListener('cancel', handleCancel);
        dialog.addEventListener('close', handleNativeClose);

        const supportsClosedBy =
            typeof HTMLDialogElement !== 'undefined' &&
            'closedBy' in HTMLDialogElement.prototype;

        let pressedOutside = false;
        const isOutside = (event: PointerEvent) => {
            const rect = dialog.getBoundingClientRect();
            return (
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom
            );
        };
        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isOutside(event);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && !saving && !hasReason && isOutside(event)) {
                if (typeof dialog.close === 'function') {
                    dialog.close();
                } else {
                    dialog.removeAttribute('open');
                    close();
                }
            }
            pressedOutside = false;
        };

        if (!supportsClosedBy) {
            dialog.addEventListener('pointerdown', handlePointerDown);
            dialog.addEventListener('pointerup', handlePointerUp);
        }

        return () => {
            dialog.removeEventListener('cancel', handleCancel);
            dialog.removeEventListener('close', handleNativeClose);
            if (!supportsClosedBy) {
                dialog.removeEventListener('pointerdown', handlePointerDown);
                dialog.removeEventListener('pointerup', handlePointerUp);
            }
        };
    }, [close, hasReason, isOpen, saving]);

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const normalizedReason = reason.trim();
        if (!normalizedReason) {
            setError('Explain why this Book needs a different mode.');
            return;
        }

        setSaving(true);
        setError('');
        try {
            await onCreate({ reason: normalizedReason, targetMode });
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Could not create the successor Book.');
        } finally {
            setSaving(false);
        }
    };

    if (!isOpen || !predecessor) return null;

    const dialogTitle = `Create ${modeLabel(targetMode)} successor`;
    const dialogAttrs = {
        closedby: saving ? 'none' : hasReason ? 'closerequest' : 'any',
    } as Record<string, string>;

    return (
        <dialog
            ref={dialogRef}
            className="tm-modal tm-modal--md"
            aria-labelledby={titleId}
            {...dialogAttrs}
        >
            <TeacherDialogToastHost active={isOpen} />
            <header className="tm-header">
                <div className="tm-header__lead">
                    <div className="tm-header__titles">
                        <h1 id={titleId} className="tm-title">
                            {dialogTitle}
                        </h1>
                    </div>
                </div>
                <button
                    type="button"
                    className="tm-close-btn"
                    aria-label={`Close ${dialogTitle}`}
                    onClick={close}
                    disabled={saving}
                >
                    <IconX size={18} aria-hidden="true" />
                </button>
            </header>
            <div className="tm-body">
                <form className="tm-stack" onSubmit={submit}>
                    <div className="tm-change-summary">
                        <div className="tm-change-summary__row">
                            <span className="tm-muted">
                                <strong>{predecessor.title}</strong> stays unchanged.
                            </span>
                            <span className="tm-pill">{modeLabel(fromMode)}</span>
                        </div>
                        <div className="tm-change-summary__row">
                            <span className="tm-muted">
                                New private draft opens in <strong>{modeLabel(targetMode)}</strong> mode.
                            </span>
                            <span className="tm-pill tm-pill--sage">{modeLabel(targetMode)}</span>
                        </div>
                    </div>

                    <p className="tm-callout tm-callout--warm" role="status">
                        Existing Book contents are not converted or copied across modes.
                    </p>

                    <label className="tm-field">
                        <span className="tm-label">Reason</span>
                        <textarea
                            className="tm-textarea"
                            value={reason}
                            onChange={(event) => {
                                setReason(event.target.value);
                                setError('');
                            }}
                            maxLength={500}
                            required
                        />
                    </label>

                    {error && (
                        <p className="tm-callout tm-callout--error" role="alert">
                            {error}
                        </p>
                    )}

                    <div className="tm-footer tm-footer--inline">
                        <div className="tm-footer__actions">
                            <button
                                className="tm-btn"
                                type="button"
                                onClick={close}
                                disabled={saving}
                            >
                                Cancel
                            </button>
                            <button
                                className="tm-btn tm-btn--primary"
                                type="submit"
                                disabled={saving}
                            >
                                {saving ? 'Creating...' : `Create ${modeLabel(targetMode)} successor`}
                            </button>
                        </div>
                    </div>
                </form>
            </div>
        </dialog>
    );
};

export default CreateBookSuccessorModal;

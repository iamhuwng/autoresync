import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
    IconAlertTriangle,
    IconCheck,
    IconCloud,
    IconHeadphones,
    IconX,
} from '@tabler/icons-react';
import { Button, toast } from '@/components/modern';
import { useDialogToastTarget } from '@/components/modern/ToastNotification';
import { supportsTestAudio, type AudioTestType } from '@/config/testTypeCapabilities';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigation } from '@/hooks/useNavigation';
import {
    createExternalAudioClient, externalAudioAuthoringOptedIn, externalAudioFeedback, externalAudioHealth,
    resolveExternalAudioOrigin, type DraftAudioTarget, type DraftRecording, type ExternalAudioConnection,
    type ExternalAudioSelection, type ExternalAudioSummary,
} from '@/services/externalAudioClient';
import type { DraftSectionAudio } from '@/types/assessmentAudio.types';
import { ExternalAudioPicker, fileDate } from './ExternalAudioPicker';
import { accountDisplayName, accountScopeLabel } from './ExternalAudioStorage';
import {
    closeDialogWithTransition,
    isPointerOutsideDialog,
    supportsDialogClosedBy,
    supportsTopLayerExit,
} from './externalAudioDialogMotion';

interface Props {
    testType: AudioTestType;
    draftId: string | null;
    sectionId: string | null;
    value?: DraftSectionAudio;
    hasUpload?: boolean;
    layout?: 'default' | 'inline';
    hideInlinePlayer?: boolean;
    openTriggerToken?: number;
    saveLabel?: string;
    onEnsureDraft?: () => Promise<string | null>;
    onChange: (reference: DraftSectionAudio | undefined) => void;
    track: (action: string) => void;
}

export function DraftAudioChooser(props: Props) {
    if (!externalAudioAuthoringOptedIn() || !supportsTestAudio(props.testType, 'section')) return null;
    return <AuthorizedDraftAudioChooser {...props} />;
}

function AuthorizedDraftAudioChooser({ testType, draftId, sectionId, onEnsureDraft, openTriggerToken, ...props }: Props) {
    const { user, profile } = useAuth();
    const origin = user && resolveExternalAudioOrigin(profile);
    const consumedTokenRef = useRef<number>(0);
    const [sectionOpenRequest, setSectionOpenRequest] = useState<{ sectionId: string; token: number } | null>(null);

    useEffect(() => {
        if (!sectionId) {
            setSectionOpenRequest(null);
            return;
        }
        if (openTriggerToken === undefined || openTriggerToken <= 0) return;
        if (openTriggerToken === consumedTokenRef.current) {
            setSectionOpenRequest((prev) => (prev && prev.sectionId !== sectionId ? null : prev));
            return;
        }
        consumedTokenRef.current = openTriggerToken;
        setSectionOpenRequest({ sectionId, token: openTriggerToken });
    }, [openTriggerToken, sectionId]);

    if (!origin || !sectionId || (!draftId && !onEnsureDraft)) return null;
    const activeOpenToken =
        openTriggerToken === undefined
            ? undefined
            : sectionOpenRequest?.sectionId === sectionId
                ? sectionOpenRequest.token
                : 0;

    return <DraftAudioControls key={JSON.stringify([user.uid, sectionId])}
        {...props} openTriggerToken={activeOpenToken} origin={origin} target={{ testType, draftId: draftId ?? '', sectionId }}
        onEnsureDraft={onEnsureDraft} getIdToken={() => user.getIdToken()} />;
}

function DraftAudioControls({ origin, getIdToken, target, onEnsureDraft, value, hasUpload, layout = 'default', hideInlinePlayer = false, openTriggerToken, saveLabel = 'Save draft', onChange, track }: Omit<Props, 'testType' | 'draftId' | 'sectionId'> & {
    origin: string;
    target: DraftAudioTarget;
    getIdToken: () => Promise<string>;
}) {
    const heading = useId();
    const accountSelectId = useId();
    const dialog = useRef<HTMLDialogElement>(null);
    const triggerRef = useRef<HTMLElement | null>(null);
    const toastTarget = useRef<HTMLDivElement>(null);
    const operation = useRef<AbortController | null>(null);
    const latest = useRef({ getIdToken, onChange });
    latest.current = { getIdToken, onChange };
    const getToken = useCallback(() => latest.current.getIdToken(), []);
    const client = useMemo(() => createExternalAudioClient(origin, getToken), [origin, getToken]);
    const { navigateTo } = useNavigation('teacher');
    const [summary, setSummary] = useState<ExternalAudioSummary | null>(null);
    const [selection, setSelection] = useState<ExternalAudioSelection | null>(null);
    const [preview, setPreview] = useState<{ url: string; expiresAt: number } | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [busyAction, setBusyAction] = useState<'idle' | 'loading' | 'switching' | 'attaching' | 'previewing'>('idle');
    const busy = busyAction !== 'idle';
    const [chooserOpen, setChooserOpen] = useState(false);
    useDialogToastTarget(toastTarget, chooserOpen);
    const [recording, setRecording] = useState<(DraftRecording & { assetId: string }) | null>(null);
    const assetId = value?.assetId;
    const { testType, draftId, sectionId } = target;

    useEffect(() => {
        if (hideInlinePlayer || !assetId || !draftId) {
            setPreview(null);
            setPreviewError(null);
            setPreviewLoading(false);
            return;
        }
        const controller = new AbortController();
        const scope = { testType, draftId, sectionId };

        client.draftRecording(scope, assetId, controller.signal).then((result) => {
            if (!controller.signal.aborted) setRecording({ ...result, assetId });
        }, () => {
            // Attachment metadata is optional for playback and replacement.
        });

        setPreview(null);
        setPreviewError(null);
        setPreviewLoading(true);
        client.previewDraft(scope, assetId, controller.signal).then((result) => {
            if (!controller.signal.aborted) {
                setPreview(result);
                setPreviewLoading(false);
            }
        }, (failure) => {
            if (!controller.signal.aborted) {
                setPreviewLoading(false);
                setPreviewError(externalAudioFeedback(failure));
            }
        });

        return () => controller.abort();
    }, [assetId, client, draftId, hideInlinePlayer, sectionId, testType]);

    const [error, setError] = useState<string | null>(null);
    useEffect(() => () => operation.current?.abort(), []);
    const expiresAt = preview?.expiresAt;
    useEffect(() => {
        if (!expiresAt) return;
        const timer = setTimeout(() => {
            setPreview(null);
            setPreviewError('Preview expired.');
        }, Math.max(0, Math.min(120_000, expiresAt - Date.now())));
        return () => clearTimeout(timer);
    }, [expiresAt]);

    // Route native close requests through top-layer exit transition fallback
    // where needed, aborting any in-flight operation so users are never trapped.
    useEffect(() => {
        const el = dialog.current;
        if (!el) return;

        const handleCancel = (event: Event) => {
            operation.current?.abort();
            operation.current = null;
            setBusyAction('idle');
            if (!supportsTopLayerExit() && typeof el.getAnimations === 'function') {
                event.preventDefault();
                closeDialogWithTransition(el);
            }
        };

        el.addEventListener('cancel', handleCancel);

        const hasNativeClosedBy = supportsDialogClosedBy();
        let pressedOutside = false;

        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isPointerOutsideDialog(event, el);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && isPointerOutsideDialog(event, el)) {
                operation.current?.abort();
                operation.current = null;
                setBusyAction('idle');
                closeDialogWithTransition(el);
            }
            pressedOutside = false;
        };

        if (!hasNativeClosedBy) {
            el.addEventListener('pointerdown', handlePointerDown);
            el.addEventListener('pointerup', handlePointerUp);
        }

        return () => {
            el.removeEventListener('cancel', handleCancel);
            if (!hasNativeClosedBy) {
                el.removeEventListener('pointerdown', handlePointerDown);
                el.removeEventListener('pointerup', handlePointerUp);
            }
        };
    }, []);

    function requestClose() {
        operation.current?.abort();
        operation.current = null;
        setBusyAction('idle');
        closeDialogWithTransition(dialog.current);
    }

    function close() {
        if (dialog.current) {
            dialog.current.returnValue = '';
            dialog.current.removeAttribute('data-closing');
        }
        track('externalAudioClosePicker');
        operation.current?.abort();
        operation.current = null;
        setBusyAction('idle');
        setError(null);
        setSummary(null);
        setSelection(null);
        setChooserOpen(false);
        queueMicrotask(() => {
            if (triggerRef.current?.isConnected) {
                triggerRef.current.focus();
            }
        });
    }

    async function run(
        action: 'loading' | 'switching' | 'attaching' | 'previewing',
        task: (signal: AbortSignal) => Promise<void>,
    ) {
        operation.current?.abort();
        const controller = new AbortController();
        operation.current = controller;
        const { signal } = controller;
        setBusyAction(action);
        setError(null);
        try {
            await task(signal);
        } catch (failure) {
            if (!signal.aborted) {
                const message = externalAudioFeedback(failure);
                setError(message);
                toast.error(message);
            }
        } finally {
            if (operation.current === controller) {
                operation.current = null;
                setBusyAction('idle');
            }
        }
    }

    async function loadConnections(signal: AbortSignal) {
        const result = await client.connections(signal);
        if (!signal.aborted) setSummary(result);
    }

    function open(trigger: HTMLElement | null) {
        triggerRef.current = trigger;
        track('externalAudioOpenPicker');
        if (dialog.current) {
            dialog.current.removeAttribute('data-closing');
            if (!dialog.current.open) {
                dialog.current.showModal();
            }
        }
        setChooserOpen(true);
        void run('loading', loadConnections);
    }

    const openRef = useRef(open);
    openRef.current = open;
    const lastOpenTokenRef = useRef<number>(0);

    useEffect(() => {
        if (openTriggerToken === undefined || openTriggerToken <= 0) return;
        if (openTriggerToken === lastOpenTokenRef.current) return;
        lastOpenTokenRef.current = openTriggerToken;
        const activeEl = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        openRef.current(activeEl);
    }, [openTriggerToken]);

    function openProfileStorage() {
        track('externalAudioOpenProfileFromAuthoring');
        triggerRef.current = null;
        dialog.current?.close();
        toast.info('Opening External audio storage in Profile.');
        navigateTo('PROFILE', {}, {
            reason: 'external_audio_setup',
            state: { section: 'external-audio' },
        });
    }

    function selectAuthoringAccount(targetAccount: ExternalAudioConnection) {
        if (!summary || targetAccount.id === summary.activeConnectionId) return;
        track('externalAudioSelectAccount');
        setSelection(null);
        void run('switching', async (signal) => {
            const updated = await client.select({
                connectionId: targetAccount.id,
                generation: summary.generation,
            }, signal);
            if (signal.aborted) return;
            setSummary(updated);
            toast.success(`Switched authoring account to ${accountDisplayName(targetAccount)}. Existing tests stay on their original accounts.`);
        });
    }

    function applySelection() {
        if (!selection || busyAction === 'attaching') return;
        track('externalAudioAttachDraft');
        void run('attaching', async (signal) => {
            const resolvedDraftId = onEnsureDraft ? await onEnsureDraft() : target.draftId;
            if (signal.aborted) return;
            if (!resolvedDraftId) {
                setError('Could not prepare this section. Try choosing the recording again.');
                return;
            }
            const attached = await client.attachDraft({ ...target, draftId: resolvedDraftId }, selection, signal);
            if (signal.aborted) return;
            setRecording({
                assetId: attached.assetId,
                filename: selection.objectKey.split('/').at(-1) ?? selection.objectKey,
                lastModifiedAt: selection.lastModifiedAt,
            });
            closeDialogWithTransition(dialog.current);
            latest.current.onChange(attached);
            toast.success(`Audio attached. Use ${saveLabel} to keep this choice.`);
        });
    }

    function reloadPreview() {
        if (!value || !target.draftId) return;
        track('externalAudioPreviewDraft');
        setPreview(null);
        setPreviewError(null);
        setPreviewLoading(true);
        void run('previewing', async (signal) => {
            try {
                const result = await client.previewDraft(target, value.assetId, signal);
                if (!signal.aborted) setPreview(result);
            } finally {
                if (!signal.aborted) setPreviewLoading(false);
            }
        });
    }

    const connection = summary?.connections.find(({ id, state }) => id === summary.activeConnectionId && state === 'active');
    const retainedAccounts = summary?.connections.filter(({ state }) => state === 'archived') ?? [];
    const selectableAccounts = summary?.connections.filter(({ state }) => state === 'active' || state === 'archived') ?? [];
    const isNoActiveAccount = Boolean(summary && !connection);
    const isHealthyBrowser = Boolean(connection && connection.health === 'healthy' && summary);

    const filename = recording?.assetId === assetId && recording ? recording.filename : null;
    const isDialogOnly = hideInlinePlayer && openTriggerToken !== undefined;
    const dialogTitle = isNoActiveAccount
        ? (retainedAccounts.length > 0 ? 'Select audio storage' : 'Connect audio storage')
        : 'Choose audio';

    const closedByAttrs = {
        closedby: 'any',
    } as Record<string, unknown>;

    return <div className={layout === 'inline' ? 'external-audio-inline' : 'external-audio-stack'}>
        {isDialogOnly ? null : layout === 'inline' ? (
            <>
                {!hideInlinePlayer && value && filename && (
                    <span className="external-audio-inline-name" title={filename}>{filename}</span>
                )}
                {!hideInlinePlayer && value && previewLoading && (
                    <span className="external-audio-hint" role="status">Loading…</span>
                )}
                {!hideInlinePlayer && value && preview && (
                    <audio
                        className="external-audio-inline-player"
                        controls
                        preload="metadata"
                        aria-label="Draft audio preview"
                        src={preview.url}
                        onError={() => {
                            setPreview(null);
                            setPreviewError('Could not play this audio preview.');
                        }}
                    />
                )}
                {!hideInlinePlayer && value && previewError && !preview && (
                    <button
                        type="button"
                        className="external-audio-inline-btn external-audio-inline-btn--secondary"
                        disabled={busy || previewLoading}
                        onClick={reloadPreview}
                    >
                        Reload
                    </button>
                )}
                <button
                    type="button"
                    className={`external-audio-inline-btn ${value || hasUpload ? 'external-audio-inline-btn--secondary' : 'external-audio-inline-btn--primary'}`}
                    disabled={busy && !chooserOpen}
                    onClick={(event) => open(event.currentTarget)}
                >
                    {value || hasUpload ? 'Replace' : 'Choose audio'}
                </button>
                {value && (
                    <button
                        type="button"
                        className="external-audio-inline-btn external-audio-inline-btn--danger"
                        disabled={busy}
                        onClick={() => {
                            track('externalAudioRemoveDraft');
                            setPreview(null);
                            setPreviewError(null);
                            onChange(undefined);
                            toast.success(`Audio removed. Use ${saveLabel} to keep this change.`);
                        }}
                    >
                        Remove
                    </button>
                )}
                {error && !chooserOpen && <span className="external-audio-error" role="alert">{error}</span>}
            </>
        ) : (
            <>
                {!hideInlinePlayer && value && <p>
                    <strong>{filename ?? 'External recording linked'}</strong>
                    {recording?.assetId === assetId && recording?.lastModifiedAt !== undefined &&
                        <span className="external-audio-hint"> · {fileDate(recording.lastModifiedAt)}</span>}
                </p>}
                {!hideInlinePlayer && value && previewLoading && <p className="external-audio-hint" role="status">Loading audio preview…</p>}
                {!hideInlinePlayer && value && preview && <audio controls preload="metadata" aria-label="Draft audio preview" src={preview.url}
                    onError={() => {
                        setPreview(null);
                        setPreviewError('Could not play this audio preview.');
                    }} />}
                {!hideInlinePlayer && value && previewError && !preview && (
                    <div className="external-audio-row">
                        <p className="external-audio-error" role="alert">{previewError}</p>
                        <Button type="button" size="sm" variant="outline" disabled={busy || previewLoading} onClick={reloadPreview}>
                            Reload preview
                        </Button>
                    </div>
                )}
                <div className="external-audio-controls">
                    <Button type="button" size="sm" variant={value || hasUpload ? 'outline' : 'primary'} disabled={busy && !chooserOpen} onClick={(event: React.MouseEvent<HTMLElement>) => open(event.currentTarget)}>
                        {value || hasUpload ? 'Replace audio' : 'Choose external audio'}
                    </Button>
                    {value && (
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
                            track('externalAudioRemoveDraft');
                            setPreview(null);
                            setPreviewError(null);
                            onChange(undefined);
                            toast.success(`Audio removed. Use ${saveLabel} to keep this change.`);
                        }}>Remove</Button>
                    )}
                </div>
                {error && !chooserOpen && <p className="external-audio-error" role="alert">{error}</p>}
            </>
        )}
        <dialog
            className={`external-audio-dialog external-audio-chooser${isHealthyBrowser ? ' ea-chooser--browser' : ' ea-chooser--compact'}`}
            ref={dialog}
            aria-labelledby={heading}
            onClose={close}
            {...closedByAttrs}
        >
            <header className="external-audio-chooser-header">
                <div className="ea-chooser-header-lead">
                    <span className="ea-chooser-icon-badge" aria-hidden="true">
                        {isNoActiveAccount
                            ? <IconCloud size={16} stroke={1.8} />
                            : <IconHeadphones size={16} stroke={1.8} />}
                    </span>
                    <div className="ea-chooser-header-titles">
                        <h1 id={heading} className="ea-chooser-title">{dialogTitle}</h1>
                        {connection && selectableAccounts.length === 1 && (
                            <div className="ea-chooser-source-line">
                                <span className="ea-chooser-source-name">{accountDisplayName(connection)}</span>
                                <span className="ea-chooser-source-sep" aria-hidden="true">·</span>
                                <span className="ea-chooser-source-scope">{accountScopeLabel(connection)}</span>
                                <span className={`ea-status-pill ${connection.health === 'healthy' ? 'ea-status-pill--ready' : 'ea-status-pill--danger'}`}>
                                    {connection.health === 'healthy' ? 'Connected' : 'Needs attention'}
                                </span>
                            </div>
                        )}
                    </div>
                </div>

                <div className="ea-chooser-header-right">
                    {connection && selectableAccounts.length > 1 && (
                        <div className="ea-account-switcher">
                            <label htmlFor={accountSelectId} className="ea-sr-only">
                                Authoring account
                            </label>
                            <IconCloud size={14} stroke={1.8} className="ea-account-switcher-icon" aria-hidden="true" />
                            <select
                                id={accountSelectId}
                                className="ea-account-select"
                                value={connection.id}
                                disabled={busy}
                                onChange={(event) => {
                                    const next = selectableAccounts.find((item) => item.id === event.target.value);
                                    if (next) selectAuthoringAccount(next);
                                }}
                            >
                                {selectableAccounts.map((item) => (
                                    <option key={item.id} value={item.id}>
                                        {accountDisplayName(item)} ({accountScopeLabel(item)})
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                    <button
                        type="button"
                        className="ea-close-btn"
                        aria-label="Close"
                        onClick={requestClose}
                    >
                        <IconX size={18} stroke={1.8} aria-hidden="true" />
                    </button>
                </div>
            </header>

            <div className="ea-dialog-toast-host" ref={toastTarget} />

            <div className={`external-audio-chooser-body${isHealthyBrowser ? ' ea-chooser-body--flush' : ''}`}>
                {busyAction === 'loading' && !summary && (
                    <div className="ea-initial-state">
                        <progress className="ea-progress" aria-label="Loading audio storage" />
                        <p className="external-audio-hint">Loading audio storage…</p>
                    </div>
                )}

                {error && (
                    <div className="ea-chooser-banner">
                        <div className="ea-inline-alert ea-inline-alert--danger" role="alert">
                            <IconAlertTriangle size={16} stroke={1.9} className="ea-inline-alert-icon" aria-hidden="true" />
                            <span className="ea-inline-alert-text">{error}</span>
                            {!busy && !summary && (
                                <button
                                    type="button"
                                    className="ea-btn ea-btn--sm"
                                    onClick={() => {
                                        track('externalAudioRefresh');
                                        void run('loading', loadConnections);
                                    }}
                                >
                                    Retry
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {isNoActiveAccount && (
                    <div className="ea-setup-panel" data-testid="no-active-b2-modal">
                        {retainedAccounts.length > 0 ? (
                            <ul className="ea-account-ledger" role="list" aria-label="Retained accounts">
                                {retainedAccounts.map((account) => (
                                    <li key={account.id} className="ea-account-ledger-row">
                                        <div className="external-audio-identity">
                                            <strong className="external-audio-account-title">{accountDisplayName(account)}</strong>
                                            <span className="external-audio-scope">{accountScopeLabel(account)}</span>
                                        </div>
                                        <button
                                            type="button"
                                            className="ea-btn ea-btn--sm ea-btn--primary"
                                            disabled={busy}
                                            onClick={() => selectAuthoringAccount(account)}
                                        >
                                            Use for authoring
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div className="ea-connect-card">
                                <span className="ea-empty-tile" aria-hidden="true">
                                    <IconCloud size={22} stroke={1.6} />
                                </span>
                                <p className="ea-connect-lead">
                                    Connect a private Backblaze B2 bucket in Profile to choose audio for this test.
                                </p>
                                <ol className="ea-connect-steps">
                                    <li>
                                        <span className="ea-step-num" aria-hidden="true">1</span>
                                        <span>Open <strong>Profile → External audio storage</strong>.</span>
                                    </li>
                                    <li>
                                        <span className="ea-step-num" aria-hidden="true">2</span>
                                        <span>Add a read-only Backblaze B2 bucket key.</span>
                                    </li>
                                    <li>
                                        <span className="ea-step-num" aria-hidden="true">3</span>
                                        <span>Return here to select your audio.</span>
                                    </li>
                                </ol>
                            </div>
                        )}
                    </div>
                )}

                {connection && connection.health !== 'healthy' && (
                    <div className="ea-setup-panel">
                        <div className="ea-inline-alert ea-inline-alert--danger" role="alert">
                            <IconAlertTriangle size={17} stroke={1.9} className="ea-inline-alert-icon" aria-hidden="true" />
                            <span className="ea-inline-alert-text">{externalAudioHealth(connection.health)}</span>
                            <button
                                type="button"
                                className="ea-btn ea-btn--sm"
                                onClick={openProfileStorage}
                            >
                                Open Profile storage settings
                            </button>
                        </div>
                    </div>
                )}

                {isHealthyBrowser && connection && summary && (
                    <ExternalAudioPicker
                        key={JSON.stringify([connection.id, summary.generation])}
                        client={client}
                        connection={connection}
                        onInspect={(file) => setSelection(file ? {
                            ...file, storageProvider: 'b2', connectionId: connection.id, generation: summary.generation,
                        } : null)}
                        track={track}
                    />
                )}
            </div>

            {isNoActiveAccount ? (
                <footer className="external-audio-chooser-footer">
                    <div className="ea-footer-actions">
                        <button type="button" className="ea-btn" onClick={requestClose}>
                            Cancel
                        </button>
                        <button type="button" className="ea-btn ea-btn--primary" disabled={busy} onClick={openProfileStorage}>
                            Open Profile storage settings
                        </button>
                    </div>
                </footer>
            ) : isHealthyBrowser ? (
                <footer className="external-audio-chooser-footer">
                    <div className="ea-footer-status">
                        {selection && (
                            <span className="ea-footer-ready">
                                <IconCheck size={14} stroke={2.3} aria-hidden="true" />
                                <span className="ea-footer-ready-name">
                                    {selection.objectKey.split('/').at(-1) ?? selection.objectKey}
                                </span>
                            </span>
                        )}
                    </div>
                    <div className="ea-footer-actions">
                        <button type="button" className="ea-btn" onClick={requestClose}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="ea-btn ea-btn--primary"
                            disabled={!selection || busy}
                            onClick={applySelection}
                        >
                            {busyAction === 'attaching'
                                ? 'Attaching…'
                                : busyAction === 'switching'
                                    ? 'Switching…'
                                    : value || hasUpload
                                        ? 'Replace audio'
                                        : 'Attach audio'}
                        </button>
                    </div>
                </footer>
            ) : null}
        </dialog>
    </div>;
}

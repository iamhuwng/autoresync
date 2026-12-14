import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconCheck, IconClock, IconX } from '@tabler/icons-react';
import type { WritingTask, WritingTestDraft, WritingTestMetadata } from '../../types/ielts-writing.types';
import WritingMetadataPanel from './WritingMetadataPanel';
import WritingTaskPanel, { type WritingTaskWithKey } from './WritingTaskPanel';
import WritingValidationSummary, { validateWritingTest } from './WritingValidationSummary';
import { publishWritingTest, saveWritingDraft } from '../../services/writingTestService';
import r2StorageService from '../../services/r2Storage';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { TeacherDialogToastHost } from '../teacher-ui/TeacherDialogToastHost';
import { TeacherConfirmDialog } from '../teacher-ui/TeacherConfirmDialog';
import { toast } from '../modern/ToastNotification';
import './WritingTestBuilder.css';
import '../teacher-ui/TeacherMaterialsModals.css';

type WritingEditorTab = 'questions' | 'context' | 'settings';

const DEFAULT_TASK1: WritingTaskWithKey = {
    taskNumber: 1,
    taskType: 'line-graph',
    promptText: '',
    wordMinimum: 150,
    recommendedTimeMinutes: 20,
    showModelAnswerToStudent: false,
};

const DEFAULT_TASK2: WritingTaskWithKey = {
    taskNumber: 2,
    taskType: 'opinion',
    promptText: '',
    wordMinimum: 250,
    recommendedTimeMinutes: 40,
    showModelAnswerToStudent: false,
};

const MIN_RAIL_WIDTH = 220;
const MAX_RAIL_WIDTH = 420;
const DEFAULT_RAIL_WIDTH = 290;

export interface WritingTestEditModalProps {
    draft: WritingTestDraft | null;
    isOpen: boolean;
    onClose: () => void;
    onSaved?: (draftId: string) => void;
    onPublished?: (testId?: string, draftId?: string) => void;
}

function buildTaskState(
    draft: WritingTestDraft,
    taskNumber: 1 | 2,
    fallback: WritingTaskWithKey,
): WritingTaskWithKey {
    const existingTask = draft.tasks.find((task) => task.taskNumber === taskNumber);
    return existingTask ? { ...fallback, ...existingTask } : { ...fallback };
}

function buildSignature(
    metadata: WritingTestMetadata,
    task1: WritingTaskWithKey,
    task2: WritingTaskWithKey,
    isPublic: boolean,
): string {
    return JSON.stringify({ metadata, task1, task2, isPublic });
}

const isPointerOutsideDialog = (event: PointerEvent, dialog: HTMLDialogElement): boolean => {
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left
        || event.clientX > rect.right
        || event.clientY < rect.top
        || event.clientY > rect.bottom
    );
};

export default function WritingTestEditModal({
    draft,
    isOpen,
    onClose,
    onSaved,
    onPublished,
}: WritingTestEditModalProps) {
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();

    const [metadata, setMetadata] = useState<WritingTestMetadata>({
        title: '',
        duration: 60,
        format: 'full-test',
    });
    const [task1, setTask1] = useState<WritingTaskWithKey>({ ...DEFAULT_TASK1 });
    const [task2, setTask2] = useState<WritingTaskWithKey>({ ...DEFAULT_TASK2 });
    const [saveStatus, setSaveStatus] = useState('');
    const [saving, setSaving] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const [initialSignature, setInitialSignature] = useState('');
    const [activeTab, setActiveTab] = useState<WritingEditorTab>('questions');
    const [selectedTaskNumber, setSelectedTaskNumber] = useState<1 | 2 | null>(1);
    const [isPublic, setIsPublic] = useState(false);

    // Inline title editing state
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [tempTitle, setTempTitle] = useState('');

    // Resizable split rail width
    const [railWidth, setRailWidth] = useState(DEFAULT_RAIL_WIDTH);
    const splitRef = useRef<HTMLDivElement | null>(null);

    // Native confirmation dialogs (zero window.confirm / window.alert)
    const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
    const [showWarningConfirm, setShowWarningConfirm] = useState(false);

    const isPublishedDraft = draft?.status === 'published' || Boolean(draft?.publishedTestId);
    const isModalOpen = isOpen && Boolean(draft);

    useEffect(() => {
        if (!isOpen || !draft) {
            return;
        }

        const nextMetadata: WritingTestMetadata = {
            ...draft.metadata,
            title: draft.metadata.title ?? '',
            duration: draft.metadata.duration ?? 60,
            format: draft.metadata.format ?? 'full-test',
        };
        const nextTask1 = buildTaskState(draft, 1, DEFAULT_TASK1);
        const nextTask2 = buildTaskState(draft, 2, DEFAULT_TASK2);

        setMetadata(nextMetadata);
        setTempTitle(nextMetadata.title || 'Untitled Writing Test');
        setIsEditingTitle(false);
        setTask1(nextTask1);
        setTask2(nextTask2);
        setSaveStatus('');
        setSaving(false);
        setPublishing(false);
        setIsPublic(Boolean(draft.isPublic));
        setActiveTab('questions');
        setSelectedTaskNumber(1);
        setShowDiscardConfirm(false);
        setShowWarningConfirm(false);
        setInitialSignature(buildSignature(nextMetadata, nextTask1, nextTask2, Boolean(draft.isPublic)));
    }, [draft, isOpen]);

    const allTasks = useMemo(() => [task1, task2], [task1, task2]);
    const activeTasks = useMemo(() => {
        if (metadata.format === 'task1-only') return [task1];
        if (metadata.format === 'task2-only') return [task2];
        return allTasks;
    }, [allTasks, metadata.format, task1, task2]);

    const resourceCount = useMemo(
        () => activeTasks.filter((task) => Boolean(task.promptImageUrl)).length,
        [activeTasks],
    );

    const validationState = useMemo(
        () => validateWritingTest(metadata, activeTasks),
        [activeTasks, metadata],
    );

    useEffect(() => {
        const availableTaskNumbers = activeTasks.map((task) => task.taskNumber);
        if (availableTaskNumbers.length === 0) {
            setSelectedTaskNumber(null);
            return;
        }
        if (selectedTaskNumber === null || !availableTaskNumbers.includes(selectedTaskNumber)) {
            setSelectedTaskNumber(availableTaskNumbers[0] ?? null);
        }
    }, [activeTasks, selectedTaskNumber]);

    const hasUnsavedChanges = useMemo(
        () => initialSignature.length > 0
            && initialSignature !== buildSignature(metadata, task1, task2, isPublic),
        [initialSignature, isPublic, metadata, task1, task2],
    );

    const buildDraftTasks = useCallback(
        (): WritingTask[] => activeTasks.map(({ _imageKey: _ignored, ...rest }) => rest),
        [activeTasks],
    );

    const refreshInitialSignature = useCallback(() => {
        setInitialSignature(buildSignature(metadata, task1, task2, isPublic));
    }, [isPublic, metadata, task1, task2]);

    const handleCloseRequest = useCallback(() => {
        if (saving || publishing) return;
        if (hasUnsavedChanges) {
            setShowDiscardConfirm(true);
            return;
        }
        onClose();
    }, [hasUnsavedChanges, onClose, publishing, saving]);

    // Manage native <dialog> showModal() / close() lifecycle
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog || !isModalOpen) return undefined;

        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }

        return () => {
            if (!dialog.open) return;
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        };
    }, [isModalOpen]);

    // Native cancel (Esc) + light-dismiss fallback for browsers without closedBy
    const closeRequestRef = useRef(handleCloseRequest);
    closeRequestRef.current = handleCloseRequest;
    const busyOrDirtyRef = useRef(false);
    busyOrDirtyRef.current = saving || publishing || hasUnsavedChanges || showDiscardConfirm || showWarningConfirm;

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog || !isModalOpen) return undefined;

        const handleCancel = (event: Event) => {
            event.preventDefault();
            closeRequestRef.current();
        };

        const handleNativeClose = () => {
            if (!dialog.isConnected || dialog.open) return;
            dialog.returnValue = '';
            onClose();
        };

        dialog.addEventListener('cancel', handleCancel);
        dialog.addEventListener('close', handleNativeClose);

        const supportsClosedBy = typeof HTMLDialogElement !== 'undefined'
            && 'closedBy' in HTMLDialogElement.prototype;

        let pressedOutside = false;
        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isPointerOutsideDialog(event, dialog);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && !busyOrDirtyRef.current && isPointerOutsideDialog(event, dialog)) {
                closeRequestRef.current();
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
    }, [isModalOpen, onClose]);

    const handleSaveDraft = useCallback(async () => {
        if (!draft) return;
        setSaving(true);
        setSaveStatus('Saving...');

        try {
            const result = await saveWritingDraft(draft.userId, {
                id: draft.id,
                metadata,
                tasks: buildDraftTasks(),
                isPublic,
            });

            if (!result.success || !result.draftId) {
                throw new Error(result.error || 'Failed to save writing draft');
            }

            trackAction('saveDraft', {
                draftId: result.draftId,
                source: 'writing_edit_modal',
            });
            setSaveStatus('Saved');
            refreshInitialSignature();
            toast.success(`Saved writing draft "${metadata.title || 'Untitled Writing Test'}".`);
            onSaved?.(result.draftId);
        } catch (error) {
            console.error('Failed to save writing draft:', error);
            setSaveStatus('Save failed');
            toast.error(error instanceof Error ? error.message : 'Failed to save writing draft.');
        } finally {
            setSaving(false);
        }
    }, [buildDraftTasks, draft, isPublic, metadata, onSaved, refreshInitialSignature, trackAction]);

    const executePublish = useCallback(async () => {
        if (!draft) return;
        setPublishing(true);
        setSaveStatus('Publishing...');

        try {
            const preparedTasks = activeTasks.map((task) => ({ ...task }));

            for (const task of preparedTasks) {
                if (task._imageKey && r2StorageService.isTempFile(task._imageKey)) {
                    const movedImage = await r2StorageService.moveToPermanent(task._imageKey);
                    task.promptImageUrl = movedImage.newUrl;
                    delete task._imageKey;
                }
            }

            const persistedTasks: WritingTask[] = preparedTasks.map(({ _imageKey: _ignored, ...rest }) => rest);
            const result = await publishWritingTest({
                id: draft.id,
                userId: draft.userId,
                testType: 'IELTS',
                skill: 'Writing',
                metadata,
                tasks: persistedTasks,
                isPublic,
                status: 'published',
                createdAt: draft.createdAt,
                updatedAt: new Date(),
            });

            if (!result.success) {
                throw new Error(result.error || 'Failed to publish writing test');
            }

            trackAction('publishTest', {
                draftId: result.draftId || draft.id,
                testId: result.testId || null,
                source: 'writing_edit_modal',
            });
            setSaveStatus('Published');
            refreshInitialSignature();
            toast.success(
                isPublishedDraft
                    ? `Saved changes to "${metadata.title || 'Untitled Writing Test'}".`
                    : `Published "${metadata.title || 'Untitled Writing Test'}".`,
            );
            onPublished?.(result.testId, result.draftId || draft.id);
            onClose();
        } catch (error) {
            console.error('Failed to publish writing test:', error);
            setSaveStatus('Publish failed');
            toast.error(error instanceof Error ? error.message : 'Failed to publish writing test.');
        } finally {
            setPublishing(false);
        }
    }, [activeTasks, draft, isPublic, isPublishedDraft, metadata, onClose, onPublished, refreshInitialSignature, trackAction]);

    const handlePublish = useCallback(async ({ confirmWarnings = true } = {}) => {
        if (!draft) return;

        if (validationState.errors.length > 0) {
            toast.error('Please fix all validation errors before publishing.');
            return;
        }

        if (confirmWarnings && validationState.warnings.length > 0) {
            setShowWarningConfirm(true);
            return;
        }

        await executePublish();
    }, [draft, executePublish, validationState.errors.length, validationState.warnings.length]);

    const handleSave = useCallback(() => {
        if (isPublishedDraft) {
            void handlePublish({ confirmWarnings: false });
            return;
        }
        void handleSaveDraft();
    }, [handlePublish, handleSaveDraft, isPublishedDraft]);

    const handleTitleCommit = () => {
        const trimmed = tempTitle.trim();
        if (trimmed) {
            setMetadata((current) => ({ ...current, title: trimmed }));
        } else {
            setTempTitle(metadata.title || draft?.metadata.title || 'Untitled Writing Test');
        }
        setIsEditingTitle(false);
    };

    const handleResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        const split = splitRef.current;
        if (!split) return;
        const startX = event.clientX;
        const startWidth = railWidth;

        const handleMove = (moveEvent: PointerEvent) => {
            const delta = moveEvent.clientX - startX;
            const next = Math.min(MAX_RAIL_WIDTH, Math.max(MIN_RAIL_WIDTH, startWidth + delta));
            setRailWidth(next);
        };
        const handleUp = () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
    };

    if (!isModalOpen || !draft) {
        return null;
    }

    const displayTitle = metadata.title || draft.metadata.title || 'Untitled Writing Test';
    const selectedTask = selectedTaskNumber === 1 ? task1 : selectedTaskNumber === 2 ? task2 : null;
    const isBusy = saving || publishing;
    const dialogAttrs = {
        closedby: isBusy || showDiscardConfirm || showWarningConfirm
            ? 'none'
            : hasUnsavedChanges
                ? 'closerequest'
                : 'any',
    } as Record<string, unknown>;

    return (
        <>
            <dialog
                ref={dialogRef}
                className="tm-modal tm-modal--editor"
                aria-labelledby={titleId}
                {...dialogAttrs}
            >
                <TeacherDialogToastHost active={isModalOpen && !showDiscardConfirm && !showWarningConfirm} />

                {/* Pinned Editor Header */}
                <header className="tm-header tm-header--editor">
                    <div className="tm-header__lead" style={{ flexWrap: 'wrap' }}>
                        <div className="tm-header__titles">
                            {isEditingTitle ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <input
                                        type="text"
                                        aria-label="Test title"
                                        className="tm-input"
                                        value={tempTitle}
                                        autoFocus
                                        onChange={(event) => setTempTitle(event.target.value)}
                                        onBlur={handleTitleCommit}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter') handleTitleCommit();
                                            if (event.key === 'Escape') {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                setTempTitle(displayTitle);
                                                setIsEditingTitle(false);
                                            }
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className="tm-icon-btn"
                                        aria-label="Save title"
                                        onClick={handleTitleCommit}
                                    >
                                        <IconCheck size={16} aria-hidden="true" />
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    className="tm-branch-node__trigger"
                                    onClick={() => {
                                        setTempTitle(displayTitle);
                                        setIsEditingTitle(true);
                                    }}
                                    title="Click to edit title"
                                >
                                    <h1 id={titleId} className="tm-title">
                                        {displayTitle}
                                    </h1>
                                </button>
                            )}
                        </div>

                        <label
                            className="tm-pill"
                            style={{ gap: 6, padding: '3px 9px' }}
                            title="Test duration in minutes"
                        >
                            <IconClock size={14} aria-hidden="true" />
                            <input
                                type="number"
                                aria-label="Duration (minutes)"
                                min={1}
                                value={metadata.duration}
                                onChange={(event) => {
                                    const parsed = parseInt(event.target.value, 10);
                                    setMetadata((current) => ({
                                        ...current,
                                        duration: Math.max(1, Number.isNaN(parsed) ? current.duration || 60 : parsed),
                                    }));
                                }}
                                style={{
                                    width: 48,
                                    border: 0,
                                    background: 'transparent',
                                    color: 'inherit',
                                    font: 'inherit',
                                    textAlign: 'center',
                                    padding: 0,
                                }}
                            />
                            <span>min</span>
                        </label>

                        <button
                            type="button"
                            className="tm-close-btn tm-header__close-mobile"
                            aria-label="Close Edit Writing Test"
                            disabled={isBusy}
                            onClick={handleCloseRequest}
                        >
                            <IconX size={18} aria-hidden="true" />
                        </button>
                    </div>

                    <div className="tm-header__right tm-header__right--editor">
                        <div className="tm-seg tm-seg--editor" role="tablist" aria-label="Writing editor sections">
                            <button
                                type="button"
                                className={`tm-seg__item${activeTab === 'questions' ? ' is-active' : ''}`}
                                aria-pressed={activeTab === 'questions'}
                                onClick={() => setActiveTab('questions')}
                            >
                                Questions
                                <span className="tm-pill tm-pill--sage">{activeTasks.length}</span>
                            </button>
                            <button
                                type="button"
                                className={`tm-seg__item${activeTab === 'context' ? ' is-active' : ''}`}
                                aria-pressed={activeTab === 'context'}
                                onClick={() => setActiveTab('context')}
                            >
                                Context &amp; Resources
                                <span className="tm-pill">{resourceCount}</span>
                            </button>
                            <button
                                type="button"
                                className={`tm-seg__item${activeTab === 'settings' ? ' is-active' : ''}`}
                                aria-pressed={activeTab === 'settings'}
                                onClick={() => setActiveTab('settings')}
                            >
                                Settings
                            </button>
                        </div>

                        <button
                            type="button"
                            className="tm-close-btn tm-header__close-desktop"
                            aria-label="Close Edit Writing Test"
                            disabled={isBusy}
                            onClick={handleCloseRequest}
                        >
                            <IconX size={18} aria-hidden="true" />
                        </button>
                    </div>
                </header>

                {/* Editor Body */}
                <div className="tm-body tm-body--flush">
                    {activeTab === 'questions' && (
                        <div
                            ref={splitRef}
                            className="tm-editor-split"
                            style={{ '--tm-rail-width': `${railWidth}px` } as React.CSSProperties}
                        >
                            <aside className="tm-editor-rail" aria-label="Writing Tasks">
                                <div>
                                    <div className="tm-label">Writing Tasks</div>
                                    <p className="tm-muted">
                                        {isPublishedDraft ? 'Published material' : 'Draft'}
                                        {saveStatus ? ` · ${saveStatus}` : ''}
                                    </p>
                                </div>

                                {allTasks.map((task) => {
                                    const isActive = activeTasks.some((t) => t.taskNumber === task.taskNumber);
                                    const isSelected = isActive && selectedTaskNumber === task.taskNumber;
                                    return (
                                        <button
                                            key={task.taskNumber}
                                            type="button"
                                            className={`tm-task-btn${isSelected ? ' is-selected' : ''}`}
                                            onClick={() => setSelectedTaskNumber(task.taskNumber)}
                                            disabled={!isActive}
                                            aria-disabled={!isActive}
                                        >
                                            <div className="tm-branch-node__head">
                                                <span className="tm-branch-node__title">Task {task.taskNumber}</span>
                                                <span className={`tm-pill${isActive ? ' tm-pill--sage' : ''}`}>
                                                    {isActive ? task.taskType : 'Not included'}
                                                </span>
                                            </div>
                                            <p className="tm-muted" style={{ marginTop: 6 }}>
                                                {task.promptText?.trim()
                                                    ? task.promptText.slice(0, 120)
                                                    : 'Prompt not added yet.'}
                                            </p>
                                            <p className="tm-muted" style={{ marginTop: 6, fontSize: '0.75rem' }}>
                                                {task.wordMinimum} words minimum
                                                {task.promptImageUrl ? ' · includes image' : ''}
                                            </p>
                                        </button>
                                    );
                                })}
                            </aside>

                            <div
                                className="tm-resize-bar"
                                role="separator"
                                aria-orientation="vertical"
                                aria-label="Resize task rail"
                                tabIndex={0}
                                onPointerDown={handleResizePointerDown}
                                onKeyDown={(event) => {
                                    if (event.key === 'ArrowLeft') {
                                        event.preventDefault();
                                        setRailWidth((w) => Math.max(MIN_RAIL_WIDTH, w - 20));
                                    } else if (event.key === 'ArrowRight') {
                                        event.preventDefault();
                                        setRailWidth((w) => Math.min(MAX_RAIL_WIDTH, w + 20));
                                    }
                                }}
                            />

                            <div className="tm-editor-pane">
                                <div className="tm-stack">
                                    {selectedTask && selectedTaskNumber ? (
                                        <WritingTaskPanel
                                            taskNumber={selectedTaskNumber}
                                            task={selectedTask}
                                            onChange={(updatedTask) => {
                                                if (updatedTask.taskNumber === 1) {
                                                    setTask1(updatedTask);
                                                    return;
                                                }
                                                setTask2(updatedTask);
                                            }}
                                        />
                                    ) : (
                                        <div className="tm-inset">
                                            <div className="tm-label">Select a task to edit</div>
                                            <p className="tm-muted">The task editor will appear here.</p>
                                        </div>
                                    )}

                                    {/* Tool-Call style live validation strip */}
                                    <div
                                        className={`tm-tool-status${
                                            validationState.errors.length > 0
                                                ? ' tm-tool-status--error'
                                                : validationState.warnings.length > 0
                                                    ? ' tm-tool-status--warn'
                                                    : ''
                                        }`}
                                        role="status"
                                    >
                                        <span>
                                            {validationState.errors.length > 0
                                                ? `${validationState.errors.length} validation error${validationState.errors.length === 1 ? '' : 's'} — ${validationState.errors[0]}`
                                                : validationState.warnings.length > 0
                                                    ? `${validationState.warnings.length} warning${validationState.warnings.length === 1 ? '' : 's'} — ${validationState.warnings[0]}`
                                                    : 'Ready to publish'}
                                        </span>
                                        {validationState.errors.length > 0 || validationState.warnings.length > 0 ? (
                                            <button
                                                type="button"
                                                className="tm-btn tm-btn--xs"
                                                onClick={() => setActiveTab('context')}
                                            >
                                                Review
                                            </button>
                                        ) : null}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'context' && (
                        <div className="tm-body">
                            <div className="wtb-content" style={{ maxWidth: 960, padding: 0 }}>
                                <WritingMetadataPanel value={metadata} onChange={setMetadata} />
                                <WritingValidationSummary validationState={validationState} />
                            </div>
                        </div>
                    )}

                    {activeTab === 'settings' && (
                        <div className="tm-body">
                            <div className="tm-stack" style={{ maxWidth: 560 }}>
                                <div className={`tm-switch-card${isPublic ? ' is-on' : ''}`}>
                                    <label className="tm-switch-card__row">
                                        <span>
                                            <span className="tm-label" style={{ display: 'block' }}>
                                                Public Test
                                            </span>
                                            <span className="tm-muted">
                                                Allow other teachers to see and use this writing test
                                            </span>
                                        </span>
                                        <input
                                            type="checkbox"
                                            className="tm-switch-card__input"
                                            checked={isPublic}
                                            onChange={(event) => {
                                                const nextIsPublic = event.target.checked;
                                                setIsPublic(nextIsPublic);
                                                trackAction('toggleVisibility', {
                                                    source: 'writing_edit_modal',
                                                    isPublic: nextIsPublic,
                                                    draftId: draft.id,
                                                });
                                            }}
                                        />
                                    </label>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Pinned Footer */}
                <footer className="tm-footer">
                    <span className="tm-muted">
                        {isPublishedDraft ? 'Published material' : 'Draft'}
                        {saveStatus ? ` · ${saveStatus}` : ''}
                    </span>
                    <div className="tm-footer__actions">
                        <button
                            type="button"
                            className="tm-btn"
                            disabled={isBusy}
                            onClick={handleCloseRequest}
                        >
                            Cancel
                        </button>
                        {!isPublishedDraft && (
                            <button
                                type="button"
                                className="tm-btn"
                                disabled={isBusy || validationState.errors.length > 0}
                                onClick={() => {
                                    void handlePublish();
                                }}
                            >
                                {publishing ? 'Publishing...' : 'Publish Test'}
                            </button>
                        )}
                        <button
                            type="button"
                            className="tm-btn tm-btn--primary"
                            disabled={isBusy}
                            onClick={handleSave}
                        >
                            {isBusy
                                ? (publishing ? 'Publishing...' : 'Saving...')
                                : (isPublishedDraft ? 'Save Changes' : 'Save Draft')}
                        </button>
                    </div>
                </footer>
            </dialog>

            <TeacherConfirmDialog
                open={showDiscardConfirm}
                title="Discard unsaved changes?"
                message="Discard unsaved writing test changes?"
                confirmLabel="Discard"
                cancelLabel="Keep Editing"
                tone="danger"
                onCancel={() => setShowDiscardConfirm(false)}
                onConfirm={() => {
                    setShowDiscardConfirm(false);
                    onClose();
                }}
            />

            <TeacherConfirmDialog
                open={showWarningConfirm}
                title="Publish with warnings?"
                message={`There are ${validationState.warnings.length} warning(s): ${validationState.warnings.join(' · ')}. Continue publishing?`}
                confirmLabel="Publish Anyway"
                cancelLabel="Review Warnings"
                busy={publishing}
                onCancel={() => setShowWarningConfirm(false)}
                onConfirm={() => {
                    setShowWarningConfirm(false);
                    void executePublish();
                }}
            />
        </>
    );
}

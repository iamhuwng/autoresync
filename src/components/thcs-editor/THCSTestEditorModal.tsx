/**
 * THCSTestEditorModal — Native Soft Iris Split Desk editing modal for published THCS-THPT tests.
 *
 * Built directly on top of the Phase 1 THCS Studio components (THCSQuestionsStep,
 * THCSAnswerKeyStep, THCSSetupStep, THCSPreviewOverlay) with zero Mantine or EditTestFrame
 * dependencies. Enforces RTDB write locks (protected audio / frozen versions) and ownership
 * rules honestly, with a one-click handoff to THCS Studio when sourceDraftId is available.
 */
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import THCSQuestionsStep from './THCSQuestionsStep';
import THCSAnswerKeyStep from './THCSAnswerKeyStep';
import THCSSetupStep from './THCSSetupStep';
import { THCSPreviewOverlay } from './THCSPreviewOverlay';
import { useThcsValidation, type ThcsValidationIssueTarget } from '../../hooks/thcs/useThcsValidation';
import {
    getThcsAnswerKeyStats,
    getThcsSectionEffectivePoints,
    isThcsQuestionAnswered,
    normalizeThcsSectionsForPersistence,
    recalculateThcsQuestionNumbers,
} from '../../utils/thcsQuestionReadiness';
import type { THCSTest, THCSSection, THCSTestMetadata, BlankAnswer } from '../../types/thcs-test.types';
import { updateThcsTestInFirebase } from '../../services/thcsTestStorage';
import { propagateTestMetadataToHomework } from '../../services/homeworkManager';
import { useAuth } from '../../hooks/useAuth';
import { useNavigation } from '../../hooks/useNavigation';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { toast, useDialogToastTarget } from '../modern/ToastNotification';
import './THCSStudio.css';

// ─── Props ──────────────────────────────────────────────────────
export interface THCSTestEditorModalProps {
    test: THCSTest;
    show: boolean;
    handleClose: () => void;
}

type ModalTabId = 'build' | 'answer-key' | 'settings';

const MODAL_TABS: readonly { id: ModalTabId; label: string }[] = [
    { id: 'build', label: 'Build Test' },
    { id: 'answer-key', label: 'Answer Key' },
    { id: 'settings', label: 'Settings & Metadata' },
];

// ─── Helpers ────────────────────────────────────────────────────
const cloneSections = (sections: THCSSection[]): THCSSection[] =>
    JSON.parse(JSON.stringify(sections));

const formatMetaDate = (value?: number | string | null): string => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString();
};

const createInitialMetadata = (meta?: THCSTestMetadata): THCSTestMetadata => ({
    title: '',
    duration: 45,
    gradeLevel: 9,
    examType: '',
    ...(meta || {}),
});

// ─── Component ──────────────────────────────────────────────────
const THCSTestEditorModal: React.FC<THCSTestEditorModalProps> = ({ test, show, handleClose }) => {
    const { user, isAdmin } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);

    const dialogRef = useRef<HTMLDialogElement>(null);
    const discardDialogRef = useRef<HTMLDialogElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);
    const baselineSnapshotRef = useRef<string>('');
    const baselineMissingKeyIdsRef = useRef<Set<string>>(new Set());
    const lastPreviewCloseAtRef = useRef<number>(0);
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

    // Ensure shared toasts render inside this top-layer <dialog> while open
    useDialogToastTarget(dialogRef, show);

    // ── Ownership & RTDB write lock state ────────────────────────
    const isOwnerOrAdmin = useMemo(() => {
        if (!test) return false;
        if (isAdmin) return true;
        const ownerId = test.ownerId ?? test.createdBy;
        if (!ownerId) return true;
        return ownerId === user?.uid;
    }, [test, user?.uid, isAdmin]);

    const externalAudioVersionId = (test as unknown as { externalAudioVersionId?: string } | null)?.externalAudioVersionId;
    const isFrozenVersion = Boolean(
        (test as unknown as { authoringVersioning?: { frozen?: boolean } } | null)?.authoringVersioning?.frozen,
    );
    const isAudioProtected = Boolean(externalAudioVersionId);
    const isProtectedLock = isAudioProtected || isFrozenVersion;
    const isReadOnly = !isOwnerOrAdmin || isProtectedLock;
    const sourceDraftId = (test as unknown as { sourceDraftId?: string } | null)?.sourceDraftId;

    // ── Local edit state ─────────────────────────────────────────
    const [editedSections, setEditedSections] = useState<THCSSection[]>(() =>
        test ? recalculateThcsQuestionNumbers(cloneSections(test.sections || [])) : [],
    );
    const [editedMetadata, setEditedMetadata] = useState<THCSTestMetadata>(() =>
        createInitialMetadata(test?.metadata),
    );
    const [editedIsPublic, setEditedIsPublic] = useState(() => Boolean(test?.isPublic));
    const [activeTab, setActiveTab] = useState<ModalTabId>('build');
    const [isSaving, setIsSaving] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [showPreview, setShowPreview] = useState(false);
    const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
    const [jumpTarget, setJumpTarget] = useState<{ sectionId?: string; questionId?: string } | null>(null);
    const [answerKeyMissingOnly, setAnswerKeyMissingOnly] = useState(false);

    // ── Initialize state when modal opens for a test ─────────────
    useEffect(() => {
        if (!test || !show) return;
        const normalizedSections = recalculateThcsQuestionNumbers(cloneSections(test.sections || []));
        const initialMetadata = createInitialMetadata(test.metadata);
        const initialPublic = Boolean(test.isPublic);

        setEditedSections(normalizedSections);
        setEditedMetadata(initialMetadata);
        setEditedIsPublic(initialPublic);
        setActiveTab('build');
        setShowPreview(false);
        setShowDiscardConfirm(false);
        setJumpTarget(null);
        setAnswerKeyMissingOnly(false);

        baselineSnapshotRef.current = JSON.stringify({
            sections: normalizedSections,
            metadata: initialMetadata,
            isPublic: initialPublic,
        });
        baselineMissingKeyIdsRef.current = new Set(
            normalizedSections.flatMap((sec) =>
                sec.questions
                    .filter((q) => q.type !== 'raw-text-fallback' && !isThcsQuestionAnswered(q))
                    .map((q) => q.id),
            ),
        );
    }, [test, show]);

    // ── Sync native <dialog> open/close + focus restoration ──────
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (show && test) {
            previousFocusRef.current =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (!dialog.open) {
                if (typeof dialog.showModal === 'function') {
                    dialog.showModal();
                } else {
                    dialog.setAttribute('open', '');
                }
            }
        } else if (dialog.open) {
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        }

        return () => {
            if (dialog.open) {
                if (typeof dialog.close === 'function') {
                    dialog.close();
                } else {
                    dialog.removeAttribute('open');
                }
            }
            const prev = previousFocusRef.current;
            if (prev && prev.isConnected) {
                prev.focus();
            }
        };
    }, [show, test]);

    // ── Sync nested discard confirmation <dialog> ────────────────
    useEffect(() => {
        const discardDialog = discardDialogRef.current;
        if (!discardDialog) return;
        if (showDiscardConfirm) {
            if (!discardDialog.open) {
                if (typeof discardDialog.showModal === 'function') {
                    discardDialog.showModal();
                } else {
                    discardDialog.setAttribute('open', '');
                }
            }
        } else if (discardDialog.open) {
            if (typeof discardDialog.close === 'function') {
                discardDialog.close();
            } else {
                discardDialog.removeAttribute('open');
            }
        }
    }, [showDiscardConfirm]);

    // ── Derived stats & validation ───────────────────────────────
    const totalQuestions = useMemo(
        () => editedSections.reduce((sum, s) => sum + s.questions.length, 0),
        [editedSections],
    );

    const totalPoints = useMemo(
        () => editedSections.reduce((sum, s) => sum + getThcsSectionEffectivePoints(s), 0),
        [editedSections],
    );

    const answerStats = useMemo(() => getThcsAnswerKeyStats(editedSections), [editedSections]);

    const validation = useThcsValidation({
        metadata: editedMetadata,
        sections: editedSections,
    });

    const hasAudioContent = useMemo(
        () => isAudioProtected || editedSections.some((s) => Boolean(s.externalAudio)),
        [isAudioProtected, editedSections],
    );

    const audioSectionNames = useMemo(
        () =>
            editedSections
                .filter((s) => Boolean(s.externalAudio))
                .map((s, idx) => s.name || `Part ${idx + 1}`),
        [editedSections],
    );

    const hasRealChanges = useMemo(() => {
        if (!show || !test || isReadOnly) return false;
        const current = JSON.stringify({
            sections: editedSections,
            metadata: editedMetadata,
            isPublic: editedIsPublic,
        });
        return baselineSnapshotRef.current !== '' && current !== baselineSnapshotRef.current;
    }, [show, test, isReadOnly, editedSections, editedMetadata, editedIsPublic]);

    // Structural + newly-introduced answer-key save blockers (never brick legacy tests for pre-existing gaps)
    const structuralBlocker = useMemo(() => {
        if (!editedMetadata.title?.trim()) {
            return { message: 'Test title is required.', target: { step: 0 as const } };
        }
        if (editedSections.length === 0) {
            return { message: 'Test must have at least one section.', target: { step: 1 as const } };
        }
        const emptySection = editedSections.find((s) => s.questions.length === 0);
        if (emptySection) {
            return {
                message: `Section "${emptySection.name || 'Untitled'}" has no questions.`,
                target: { step: 1 as const, sectionId: emptySection.id },
            };
        }
        let newlyMissingKeys = 0;
        for (const sec of editedSections) {
            for (const q of sec.questions) {
                if (q.type === 'raw-text-fallback') continue;
                if (!isThcsQuestionAnswered(q) && !baselineMissingKeyIdsRef.current.has(q.id)) {
                    newlyMissingKeys += 1;
                }
            }
        }
        if (newlyMissingKeys > 0) {
            return {
                message: `${newlyMissingKeys} question${newlyMissingKeys === 1 ? '' : 's'} missing answer key${newlyMissingKeys === 1 ? '' : 's'}.`,
                target: { step: 2 as const, filterMissing: true },
            };
        }
        return null;
    }, [editedMetadata.title, editedSections]);

    // ── Section operations (always recalculate sequential numbers) ──
    const handleSectionUpdate = useCallback((index: number, updated: THCSSection) => {
        setEditedSections((prev) => {
            const next = [...prev];
            next[index] = updated;
            return recalculateThcsQuestionNumbers(next);
        });
    }, []);

    const handleSectionDelete = useCallback((index: number) => {
        setEditedSections((prev) =>
            recalculateThcsQuestionNumbers(prev.filter((_, i) => i !== index)),
        );
    }, []);

    const handleSectionMove = useCallback((index: number, direction: -1 | 1) => {
        setEditedSections((prev) => {
            const targetIdx = index + direction;
            if (targetIdx < 0 || targetIdx >= prev.length) return prev;
            const next = [...prev];
            const temp = next[index]!;
            next[index] = next[targetIdx]!;
            next[targetIdx] = temp;
            return recalculateThcsQuestionNumbers(next);
        });
    }, []);

    const handleAddSection = useCallback(() => {
        setEditedSections((prev) => {
            const newSection: THCSSection = {
                id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : `sec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                name: `Part ${String.fromCharCode(65 + (prev.length % 26))}`,
                order: prev.length,
                totalPoints: 0,
                pointMode: 'auto',
                instructionText: '',
                isCustomInstruction: false,
                questions: [],
                passage: null as unknown as THCSSection['passage'],
                layout: 'single-column',
            };
            return recalculateThcsQuestionNumbers([...prev, newSection]);
        });
    }, []);

    const handleReorderSections = useCallback((newSections: THCSSection[]) => {
        setEditedSections(recalculateThcsQuestionNumbers(newSections));
    }, []);

    // ── Answer Key mutations ─────────────────────────────────────
    const handleUpdateAnswer = useCallback(
        (sectionIndex: number, questionIndex: number, answer: 'A' | 'B' | 'C' | 'D') => {
            if (isReadOnly) return;
            setEditedSections((prev) =>
                prev.map((sec, si) => {
                    if (si !== sectionIndex) return sec;
                    return {
                        ...sec,
                        questions: sec.questions.map((q, qi) =>
                            qi === questionIndex ? { ...q, correctAnswer: answer } : q,
                        ),
                    };
                }),
            );
        },
        [isReadOnly],
    );

    const handleUpdateFillInAnswers = useCallback(
        (sectionIndex: number, questionIndex: number, blankIndex: number, answers: string[]) => {
            if (isReadOnly) return;
            setEditedSections((prev) =>
                prev.map((sec, si) => {
                    if (si !== sectionIndex) return sec;
                    return {
                        ...sec,
                        questions: sec.questions.map((q, qi) => {
                            if (qi !== questionIndex) return q;
                            const existing: BlankAnswer[] = [...(q.blankAnswers || [])];
                            while (existing.length <= blankIndex) {
                                existing.push({ acceptedAnswers: [] });
                            }
                            existing[blankIndex] = {
                                ...(existing[blankIndex] || { acceptedAnswers: [] }),
                                acceptedAnswers: answers,
                            };
                            return { ...q, blankAnswers: existing };
                        }),
                    };
                }),
            );
        },
        [isReadOnly],
    );

    const handleUpdateModelAnswers = useCallback(
        (sectionIndex: number, questionIndex: number, answers: string[]) => {
            if (isReadOnly) return;
            setEditedSections((prev) =>
                prev.map((sec, si) => {
                    if (si !== sectionIndex) return sec;
                    return {
                        ...sec,
                        questions: sec.questions.map((q, qi) =>
                            qi === questionIndex ? { ...q, modelAnswers: answers } : q,
                        ),
                    };
                }),
            );
        },
        [isReadOnly],
    );

    const handleUpdateClozeMapping = useCallback(
        (sectionIndex: number, questionIndex: number, blankNum: number, word: string) => {
            if (isReadOnly) return;
            setEditedSections((prev) =>
                prev.map((sec, si) => {
                    if (si !== sectionIndex) return sec;
                    return {
                        ...sec,
                        questions: sec.questions.map((q, qi) => {
                            if (qi !== questionIndex) return q;
                            return {
                                ...q,
                                blankMapping: { ...(q.blankMapping || {}), [blankNum]: word },
                            };
                        }),
                    };
                }),
            );
        },
        [isReadOnly],
    );

    // ── Metadata update ──────────────────────────────────────────
    const handleMetadataChange = useCallback(
        <K extends keyof THCSTestMetadata>(field: K, value: THCSTestMetadata[K]) => {
            if (isReadOnly) return;
            setEditedMetadata((prev) => ({ ...prev, [field]: value }));
        },
        [isReadOnly],
    );

    // ── Jump helper for validation status click ──────────────────
    const handleJumpToIssue = useCallback((target: ThcsValidationIssueTarget) => {
        if (target.step === 0) {
            setActiveTab('settings');
        } else if (target.step === 2) {
            setAnswerKeyMissingOnly(Boolean(target.filterMissing));
            setActiveTab('answer-key');
        } else {
            setActiveTab('build');
            if (target.sectionId) {
                setJumpTarget({ sectionId: target.sectionId, questionId: target.questionId });
            }
        }
    }, []);

    // ── Open in THCS Studio (for locked audio/frozen tests) ──────
    const handleOpenInStudio = useCallback(() => {
        if (!sourceDraftId) return;
        trackAction('thcsModalOpenInStudio', { testId: test?.id, draftId: sourceDraftId });
        handleClose();
        navigateTo(
            'TEACHER_THCS_EDIT',
            { draftId: sourceDraftId },
            { reason: 'thcs_locked_test_studio_handoff' },
        );
    }, [sourceDraftId, test?.id, trackAction, handleClose, navigateTo]);

    // ── Save ─────────────────────────────────────────────────────
    const handleSave = useCallback(async () => {
        if (isReadOnly || !test?.id || isSaving || isUploading) return;

        if (structuralBlocker) {
            toast.warning(structuralBlocker.message);
            handleJumpToIssue(structuralBlocker.target);
            return;
        }

        setIsSaving(true);
        try {
            const normalizedSections = normalizeThcsSectionsForPersistence(editedSections);
            const updatePayload = {
                metadata: editedMetadata,
                sections: normalizedSections,
                questionCount: normalizedSections.reduce((sum, s) => sum + s.questions.length, 0),
                totalPoints: Math.round(
                    normalizedSections.reduce((sum, s) => sum + getThcsSectionEffectivePoints(s), 0) * 100,
                ) / 100,
                isPublic: editedIsPublic,
            };

            const result = await updateThcsTestInFirebase(test.id, updatePayload);

            if (result.success) {
                trackAction('thcsModalSaveChanges', { testId: test.id });

                // Best-effort sync to linked Studio draft so reopening in Studio won't overwrite modal edits
                if (sourceDraftId) {
                    import('../../services/thcsDraftService')
                        .then(({ updateThcsDraft }) => updateThcsDraft(sourceDraftId, updatePayload))
                        .catch((syncErr) => {
                            console.warn('[THCSTestEditorModal] Linked draft sync skipped:', syncErr);
                        });
                }

                toast.success('Saved test changes.');

                if (editedMetadata.title !== test.metadata?.title) {
                    propagateTestMetadataToHomework(test.id, { materialTitle: editedMetadata.title });
                }

                handleClose();
            } else {
                toast.error(`Failed to save: ${result.error || 'Unknown error'}`);
            }
        } catch (err) {
            console.error('[THCSTestEditorModal] Save error:', err);
            toast.error('Failed to save test changes. Please try again.');
        } finally {
            setIsSaving(false);
        }
    }, [
        isReadOnly,
        test?.id,
        test?.metadata?.title,
        sourceDraftId,
        isSaving,
        isUploading,
        structuralBlocker,
        handleJumpToIssue,
        editedSections,
        editedMetadata,
        editedIsPublic,
        trackAction,
        handleClose,
    ]);

    // ── Close / Cancel with native discard confirmation ──────────
    const requestClose = useCallback(() => {
        if (isSaving) return;
        if (hasRealChanges) {
            setShowDiscardConfirm(true);
            return;
        }
        handleClose();
    }, [isSaving, hasRealChanges, handleClose]);

    const handleConfirmDiscard = useCallback(() => {
        trackAction('thcsModalDiscardChanges', { testId: test?.id });
        setShowDiscardConfirm(false);
        handleClose();
    }, [trackAction, test?.id, handleClose]);

    // ── Keyboard navigation on modal underline tabs ──────────────
    const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
        let nextIdx: number | null = null;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % MODAL_TABS.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + MODAL_TABS.length) % MODAL_TABS.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = MODAL_TABS.length - 1;
        if (nextIdx !== null) {
            e.preventDefault();
            setActiveTab(MODAL_TABS[nextIdx]!.id);
            tabRefs.current[nextIdx]?.focus();
        }
    };

    if (!show || !test) return null;

    const recordMetaNode = (
        <div
            style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem 1.25rem',
                fontSize: '0.75rem',
                color: 'var(--thcs-ink-muted)',
                fontVariantNumeric: 'tabular-nums',
            }}
        >
            <span>
                Test ID: <code style={{ fontSize: '0.74rem', color: 'var(--thcs-ink-sec)' }}>{test.id}</code>
            </span>
            <span>Created: {formatMetaDate(test.createdAt)}</span>
            {test.updatedAt && <span>Updated: {formatMetaDate(test.updatedAt)}</span>}
            {sourceDraftId && (
                <span>
                    Source draft: <code style={{ fontSize: '0.74rem', color: 'var(--thcs-ink-sec)' }}>{sourceDraftId}</code>
                </span>
            )}
        </div>
    );

    return (
        <dialog
            ref={dialogRef}
            className="thcs-sd-dialog thcs-sd-dialog--xl"
            aria-label={editedMetadata.title ? `Edit ${editedMetadata.title}` : 'Edit THCS Test'}
            onCancel={(e) => {
                e.preventDefault();
                if (showPreview) {
                    lastPreviewCloseAtRef.current = Date.now();
                    setShowPreview(false);
                    return;
                }
                if (Date.now() - lastPreviewCloseAtRef.current < 400) {
                    return;
                }
                if (showDiscardConfirm) {
                    setShowDiscardConfirm(false);
                    return;
                }
                requestClose();
            }}
            onClick={(e) => {
                if (e.target === dialogRef.current && !showPreview && !showDiscardConfirm) {
                    requestClose();
                }
            }}
        >
            {/* ── Header ───────────────────────────────────────── */}
            <header className="thcs-sd-dialog__header">
                <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                    <input
                        type="text"
                        className="thcs-line-input thcs-line-input--title"
                        aria-label="Test title"
                        placeholder="Untitled THCS Test"
                        maxLength={200}
                        value={editedMetadata.title}
                        onChange={(e) => handleMetadataChange('title', e.target.value)}
                        disabled={isReadOnly || isSaving}
                        style={{ paddingBlock: '0.12rem 0.28rem' }}
                    />
                    <div className="thcs-sd-dialog__subtitle">
                        <span className="thcs-dot thcs-dot--sky" aria-hidden="true" />
                        <span>THCS-THPT</span>
                        <span aria-hidden="true">·</span>
                        <span>Grade {editedMetadata.gradeLevel || 9}</span>
                        <span aria-hidden="true">·</span>
                        <span>{editedMetadata.duration || 45}m</span>
                        <span aria-hidden="true">·</span>
                        <span>
                            {totalQuestions} question{totalQuestions !== 1 ? 's' : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{totalPoints} pts</span>
                        {isReadOnly && (
                            <>
                                <span aria-hidden="true">·</span>
                                <span style={{ color: 'var(--thcs-warn)', fontWeight: 600 }}>Read-only</span>
                            </>
                        )}
                        {!isReadOnly && hasRealChanges && (
                            <>
                                <span aria-hidden="true">·</span>
                                <span style={{ color: 'var(--thcs-indigo-slate)', fontWeight: 600 }}>
                                    Unsaved changes
                                </span>
                            </>
                        )}
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--secondary"
                        onClick={() => setShowPreview(true)}
                        disabled={totalQuestions === 0}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                            <circle cx="12" cy="12" r="3" />
                        </svg>
                        Preview
                    </button>
                    <button
                        type="button"
                        className="thcs-icon-btn"
                        aria-label="Close modal"
                        onClick={requestClose}
                        disabled={isSaving}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>
            </header>

            {/* ── Honest Read-Only / Protected Lock Banner ─────── */}
            {isProtectedLock && (
                <div className="thcs-banner thcs-banner--warn" role="status">
                    <span>
                        {isAudioProtected
                            ? `This published test includes protected audio recordings${audioSectionNames.length > 0 ? ` (${audioSectionNames.join(', ')})` : ''} and cannot be edited directly here. Open it in THCS Studio to revise and republish.`
                            : 'This published test version is frozen and cannot be edited directly here. Open it in THCS Studio to create a new revision.'}
                    </span>
                    {isOwnerOrAdmin && sourceDraftId && (
                        <button
                            type="button"
                            className="thcs-btn thcs-btn--secondary"
                            onClick={handleOpenInStudio}
                        >
                            Open in THCS Studio
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <line x1="5" y1="12" x2="19" y2="12" />
                                <polyline points="12 5 19 12 12 19" />
                            </svg>
                        </button>
                    )}
                </div>
            )}

            {!isProtectedLock && !isOwnerOrAdmin && (
                <div className="thcs-banner thcs-banner--warn" role="status">
                    <span>
                        Read-only — you do not own this test. Only the test owner or an administrator can save changes.
                    </span>
                </div>
            )}

            {/* ── Honest 3 Editorial Underline Tabs ────────────── */}
            <nav className="thcs-tabs" role="tablist" aria-label="Test editor sections">
                {MODAL_TABS.map((tab, idx) => {
                    const isSelected = activeTab === tab.id;
                    let countLabel: string | null = null;
                    if (tab.id === 'build') {
                        countLabel = String(editedSections.length);
                    } else if (tab.id === 'answer-key') {
                        countLabel = `${answerStats.answeredCount}/${answerStats.totalQuestions}`;
                    }

                    return (
                        <button
                            key={tab.id}
                            ref={(el) => {
                                tabRefs.current[idx] = el;
                            }}
                            type="button"
                            role="tab"
                            id={`thcs-modal-tab-${tab.id}`}
                            aria-selected={isSelected}
                            aria-controls={`thcs-modal-panel-${tab.id}`}
                            tabIndex={isSelected ? 0 : -1}
                            className={`thcs-tab${isSelected ? ' is-active' : ''}`}
                            onClick={() => setActiveTab(tab.id)}
                            onKeyDown={(e) => handleTabKeyDown(e, idx)}
                        >
                            <span>{tab.label}</span>
                            {countLabel !== null && <span className="thcs-tab__count">{countLabel}</span>}
                        </button>
                    );
                })}
            </nav>

            {/* ── Active Workspace Panel ───────────────────────── */}
            <div
                className="thcs-sd-dialog__body thcs-sd-dialog__body--flush"
                role="tabpanel"
                id={`thcs-modal-panel-${activeTab}`}
                aria-labelledby={`thcs-modal-tab-${activeTab}`}
            >
                {activeTab === 'build' && (
                    <THCSQuestionsStep
                        sections={editedSections}
                        draftId={null}
                        readOnly={isReadOnly || isSaving}
                        targetSectionId={jumpTarget?.sectionId ?? null}
                        targetQuestionId={jumpTarget?.questionId ?? null}
                        onTargetConsumed={() => setJumpTarget(null)}
                        onUploadingChange={setIsUploading}
                        onSectionUpdate={handleSectionUpdate}
                        onSectionDelete={handleSectionDelete}
                        onSectionMove={handleSectionMove}
                        onAddSection={handleAddSection}
                        onReorder={handleReorderSections}
                        onTrackAction={trackAction}
                    />
                )}

                {activeTab === 'answer-key' && (
                    <THCSAnswerKeyStep
                        sections={editedSections}
                        readOnly={isReadOnly || isSaving}
                        initialMissingOnly={answerKeyMissingOnly}
                        onUpdateAnswer={handleUpdateAnswer}
                        onUpdateFillInAnswers={handleUpdateFillInAnswers}
                        onUpdateModelAnswers={handleUpdateModelAnswers}
                        onUpdateClozeMapping={handleUpdateClozeMapping}
                    />
                )}

                {activeTab === 'settings' && (
                    <THCSSetupStep
                        metadata={editedMetadata}
                        isPublic={editedIsPublic}
                        isEditMode={true}
                        readOnly={isReadOnly || isSaving}
                        hideTitle={true}
                        layout="split"
                        recordMeta={recordMetaNode}
                        onMetadataChange={handleMetadataChange}
                        onIsPublicChange={(val) => {
                            if (!isReadOnly && !isSaving) setEditedIsPublic(val);
                        }}
                    />
                )}
            </div>

            {/* ── Quiet Sticky Footer ──────────────────────────── */}
            <footer className="thcs-sd-dialog__footer">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0, flexWrap: 'wrap' }}>
                    {isReadOnly ? (
                        <span style={{ fontSize: '0.78rem', color: 'var(--thcs-ink-muted)' }}>
                            {isAudioProtected
                                ? 'Protected audio test · Read-only'
                                : isFrozenVersion
                                    ? 'Frozen test version · Read-only'
                                    : 'Read-only view'}
                        </span>
                    ) : isUploading ? (
                        <span className="thcs-save-status">
                            <span className="thcs-dot thcs-dot--indigo" aria-hidden="true" />
                            Uploading image…
                        </span>
                    ) : structuralBlocker ? (
                        <button
                            type="button"
                            className="thcs-btn thcs-btn--ghost"
                            style={{ color: 'var(--thcs-danger)', paddingInline: '0.35rem' }}
                            onClick={() => handleJumpToIssue(structuralBlocker.target)}
                        >
                            <span className="thcs-dot thcs-dot--danger" aria-hidden="true" />
                            {structuralBlocker.message}
                        </button>
                    ) : validation.errors.length > 0 ? (
                        <button
                            type="button"
                            className="thcs-btn thcs-btn--ghost"
                            style={{ color: 'var(--thcs-warn)', paddingInline: '0.35rem' }}
                            onClick={() => {
                                if (validation.firstIssueTarget) {
                                    handleJumpToIssue(validation.firstIssueTarget);
                                }
                            }}
                        >
                            <span className="thcs-dot thcs-dot--warn" aria-hidden="true" />
                            {validation.errors.length} check{validation.errors.length !== 1 ? 's' : ''} need attention
                        </button>
                    ) : (
                        <span className="thcs-save-status">
                            <span className="thcs-dot thcs-dot--ok" aria-hidden="true" />
                            All checks passing
                        </span>
                    )}

                    {!isReadOnly && totalQuestions > 0 && (
                        <div className="thcs-health-chips" aria-label="Test readiness summary">
                            <button
                                type="button"
                                className={`thcs-health-chip${answerStats.missingCount > 0 ? ' is-warn' : ''}`}
                                onClick={() => handleJumpToIssue({ step: 2, filterMissing: answerStats.missingCount > 0 })}
                            >
                                Keys {answerStats.answeredCount}/{answerStats.totalQuestions}
                            </button>
                            {activeTab !== 'build' && (
                                <button
                                    type="button"
                                    className={`thcs-health-chip${Math.abs(totalPoints - 10) > 0.01 ? ' is-warn' : ''}`}
                                    onClick={() => handleJumpToIssue({ step: 1 })}
                                >
                                    {Math.round(totalPoints * 100) / 100}/10 pts
                                </button>
                            )}
                        </div>
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--secondary"
                        onClick={requestClose}
                        disabled={isSaving}
                    >
                        {isReadOnly ? 'Close' : 'Cancel'}
                    </button>

                    {!isReadOnly && (
                        <button
                            type="button"
                            className="thcs-btn thcs-btn--primary"
                            onClick={handleSave}
                            disabled={isSaving || isUploading || Boolean(structuralBlocker)}
                        >
                            {isSaving ? 'Saving…' : 'Save Changes'}
                        </button>
                    )}
                </div>
            </footer>

            {/* ── Student Preview Overlay (rendered inside dialog top layer) ── */}
            {showPreview && (
                <THCSPreviewOverlay
                    sections={editedSections}
                    metadata={editedMetadata}
                    onClose={() => {
                        lastPreviewCloseAtRef.current = Date.now();
                        setShowPreview(false);
                    }}
                    audioLimitationNote={
                        hasAudioContent
                            ? 'Audio recordings are verified inside THCS Studio; visual questions and timing remain interactive here.'
                            : undefined
                    }
                />
            )}

            {/* ── Nested Native Discard Changes Confirmation Dialog ── */}
            <dialog
                ref={discardDialogRef}
                className="thcs-sd-dialog thcs-sd-dialog--sm"
                aria-labelledby="thcs-discard-title"
                onCancel={(e) => {
                    e.preventDefault();
                    setShowDiscardConfirm(false);
                }}
                onClick={(e) => {
                    if (e.target === discardDialogRef.current) {
                        setShowDiscardConfirm(false);
                    }
                }}
            >
                <div className="thcs-sd-dialog__header">
                    <div>
                        <h3 id="thcs-discard-title" className="thcs-sd-dialog__title">
                            Discard unsaved changes?
                        </h3>
                        <p className="thcs-sd-dialog__subtitle">
                            Your edits to this test have not been saved yet.
                        </p>
                    </div>
                </div>
                <div className="thcs-sd-dialog__body">
                    <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--thcs-ink-sec)', lineHeight: 1.5 }}>
                        Closing now will discard your local edits and keep the last saved version of{' '}
                        <strong>{test.metadata?.title || 'this test'}</strong>.
                    </p>
                </div>
                <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--secondary"
                        onClick={() => setShowDiscardConfirm(false)}
                    >
                        Keep Editing
                    </button>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--danger"
                        onClick={handleConfirmDiscard}
                    >
                        Discard Changes
                    </button>
                </div>
            </dialog>
        </dialog>
    );
};

export default THCSTestEditorModal;

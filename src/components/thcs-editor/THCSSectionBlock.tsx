/**
 * THCSSectionBlock — Soft Iris Group Pills Overview + Focused Single-Question Editor
 *
 * Clicking a question group shows compact, sortable pills for every question in that group.
 * Clicking a pill opens the focused single-question editor with compact floating left/right
 * arrows (28px desktop, Alt+←/Alt+→) to step directly between previous and next questions.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
    DndContext,
    closestCenter,
    PointerSensor,
    KeyboardSensor,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
    SortableContext,
    rectSortingStrategy,
    useSortable,
    arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { THCSSection, THCSQuestion, MCQIntent, THCSQuestionType, THCSAudioPlayback } from '../../types/thcs-test.types';
import {
    ALL_INSTRUCTION_TEMPLATES,
    DEFAULT_THCS_AUDIO_PLAYBACK,
    THCS_AUDIO_DELAY_LIMIT_SECONDS,
    THCS_AUDIO_REPLAY_LIMIT,
} from '../../types/thcs-test.types';
import { DraftAudioChooser } from '../external-audio/DraftAudioChooser';
import { EXTERNAL_AUDIO_REPLACEMENT_REQUIRED } from '../../types/assessmentAudio.types';
import THCSQuestionBlock from './THCSQuestionBlock';
import { THCSBulkPasteModal } from './THCSBulkPasteModal';
import { toast } from '../modern/ToastNotification';
import {
    getThcsQuestionAnswerSummary,
    getThcsSectionEffectivePoints,
    isThcsMcqQuestion,
} from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';
import './THCSSectionBlock.css';

const READING_INTENTS: THCSQuestionType[] = [
    'reading-cloze-mcq',
    'reading-comprehension',
    'reading-announcement',
    'reading-cloze-wordbank',
];

function SortableQuestionPill({
    question,
    globalNumber,
    isLastEdited,
    isSelected,
    disabled,
    onSelect,
}: {
    question: THCSQuestion;
    globalNumber: number;
    isLastEdited: boolean;
    isSelected: boolean;
    disabled: boolean;
    onSelect: (event: React.MouseEvent) => void;
}) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: question.id,
        disabled,
    });
    const summary = getThcsQuestionAnswerSummary(question);

    const style: React.CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
    };

    const previewPrompt =
        question.questionText ||
        question.sentenceTemplate ||
        question.originalSentence ||
        question.passageTemplate ||
        '';

    return (
        <button
            ref={setNodeRef}
            type="button"
            style={style}
            className={`thcs-q-pill${!summary.answered ? ' is-missing' : ''}${isLastEdited ? ' is-last-edited' : ''}${isSelected ? ' is-selected' : ''}`}
            aria-label={`Edit question ${globalNumber}: ${summary.label}`}
            title={`Q${globalNumber} (${question.type})${previewPrompt ? `: ${previewPrompt.slice(0, 90)}` : ''} · Shift+click to select`}
            onClick={onSelect}
            {...attributes}
            {...listeners}
        >
            {!summary.answered && <span className="thcs-dot thcs-dot--warn" aria-hidden="true" />}
            <span className="thcs-q-pill__num">Q{globalNumber}</span>
            <span className="thcs-q-pill__slot">{summary.answered ? summary.label : '—'}</span>
        </button>
    );
}

/** Renders a reading passage with live clickable blank chips for Cloze/Comprehension questions */
function DockedPassageBody({
    content,
    structuredQuestions,
    globalQuestionOffset,
    activeQuestionId,
    onJumpQuestion,
}: {
    content: string;
    structuredQuestions: Array<{ question: THCSQuestion; index: number }>;
    globalQuestionOffset: number;
    activeQuestionId: string;
    onJumpQuestion: (questionId: string) => void;
}) {
    const blankRegex = /___\((\d+)\)___|\((\d+)\)\s*_{2,}|_{3,}\s*\((\d+)\)/g;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let matchCount = 0;

    while ((match = blankRegex.exec(content)) !== null) {
        if (match.index > lastIndex) {
            parts.push(content.slice(lastIndex, match.index));
        }
        const rawNum = parseInt(match[1] || match[2] || match[3] || '0', 10);
        // Match either global question number or 1-based local index within section
        const matchedEntry =
            structuredQuestions.find(({ index }) => globalQuestionOffset + index + 1 === rawNum) ||
            structuredQuestions[rawNum - 1] ||
            structuredQuestions[matchCount];

        if (matchedEntry) {
            const { question, index } = matchedEntry;
            const qNum = globalQuestionOffset + index + 1;
            const isActive = question.id === activeQuestionId;
            const summary = getThcsQuestionAnswerSummary(question);
            let chosenWord = summary.label;
            if (summary.answered && isThcsMcqQuestion(question)) {
                const optIdx = ['A', 'B', 'C', 'D'].indexOf(question.correctAnswer);
                const optText = optIdx >= 0 ? question.options?.[optIdx]?.trim() : '';
                chosenWord = optText ? `${question.correctAnswer} · ${optText.slice(0, 22)}` : question.correctAnswer;
            }
            parts.push(
                <button
                    key={`blank-${match.index}-${qNum}`}
                    type="button"
                    className={`thcs-docked-passage__blank${isActive ? ' is-active' : ''}${!summary.answered ? ' is-missing' : ''}`}
                    title={`Jump to Q${qNum}`}
                    onClick={() => onJumpQuestion(question.id)}
                >
                    <span>({qNum})</span>
                    <span>{summary.answered ? chosenWord : 'Missing'}</span>
                </button>,
            );
        } else {
            parts.push(match[0]);
        }
        matchCount += 1;
        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
        parts.push(content.slice(lastIndex));
    }

    return <div className="thcs-exam-serif" style={{ whiteSpace: 'pre-wrap' }}>{parts}</div>;
}

export interface THCSSectionBlockProps {
    section: THCSSection;
    sectionIndex: number;
    totalSections: number;
    globalQuestionOffset: number;
    draftId: string | null;
    readOnly?: boolean;
    /** Optional externally requested question ID to open immediately (e.g. from Review readiness jump) */
    focusedQuestionId?: string | null;
    onFocusedQuestionChange?: (questionId: string | null) => void;
    /** Optional cross-section boundary navigation for seamless floating arrows */
    prevSectionName?: string;
    nextSectionName?: string;
    onGoToPrevSectionLast?: () => void;
    onGoToNextSectionFirst?: () => void;
    /** Optional list of sections & callback for batch Move-to-Section */
    allSections?: Array<{ id: string; name: string }>;
    onMoveQuestionsToSection?: (questionIds: string[], targetSectionId: string) => void;
    allowDraftAudio?: boolean;
    onEnsureAudioDraft?: (sectionId: string) => Promise<string | null>;
    onUploadingChange?: (uploading: boolean) => void;
    onUpdate: (section: THCSSection) => void;
    onDelete: () => void;
    onMoveUp: () => void;
    onMoveDown: () => void;
    onTrackAction?: (actionName: string, metadata?: Record<string, unknown>) => void;
}

const THCSSectionBlock: React.FC<THCSSectionBlockProps> = ({
    section,
    sectionIndex,
    totalSections,
    globalQuestionOffset,
    draftId,
    readOnly = false,
    focusedQuestionId,
    onFocusedQuestionChange,
    prevSectionName,
    nextSectionName,
    onGoToPrevSectionLast,
    onGoToNextSectionFirst,
    allSections,
    onMoveQuestionsToSection,
    allowDraftAudio,
    onEnsureAudioDraft,
    onUploadingChange,
    onUpdate,
    onDelete,
    onMoveUp,
    onMoveDown,
    onTrackAction,
}) => {
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const deleteDialogRef = useRef<HTMLDialogElement>(null);
    const [showBulkPaste, setShowBulkPaste] = useState(false);
    const [editingRawText, setEditingRawText] = useState(false);
    const [internalQuestionId, setInternalQuestionId] = useState<string | null>(focusedQuestionId ?? null);
    const [lastEditedQuestionId, setLastEditedQuestionId] = useState<string | null>(null);
    const [showPassageRefInFocus, setShowPassageRefInFocus] = useState(true);
    const [selectedPillIds, setSelectedPillIds] = useState<string[]>([]);
    const [showAllOverviewCards, setShowAllOverviewCards] = useState(false);
    type UndoPatch =
        | { kind: 'reinsert'; label: string; items: Array<{ index: number; question: THCSQuestion }> }
        | { kind: 'remove-ids'; label: string; ids: string[] };

    const [undoSnapshot, setUndoSnapshot] = useState<UndoPatch | null>(null);
    const sectionRef = useRef(section);
    sectionRef.current = section;

    // Reset focused question when switching to a different section (unless a specific question in this section was requested)
    useEffect(() => {
        if (focusedQuestionId && section.questions.some((q) => q.id === focusedQuestionId)) {
            setInternalQuestionId(focusedQuestionId);
            setLastEditedQuestionId(focusedQuestionId);
        } else {
            setInternalQuestionId(null);
            setLastEditedQuestionId(null);
        }
        setShowPassageRefInFocus(true);
        setSelectedPillIds([]);
        setShowAllOverviewCards(false);
    }, [section.id, focusedQuestionId]);

    const activeQuestionId = internalQuestionId;
    const setActiveQuestionId = (nextId: string | null) => {
        setInternalQuestionId(nextId);
        if (nextId) setLastEditedQuestionId(nextId);
        onFocusedQuestionChange?.(nextId);
    };

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(KeyboardSensor),
    );

    useEffect(() => {
        const dialog = deleteDialogRef.current;
        if (!dialog) return;
        if (showDeleteConfirm && !dialog.open) dialog.showModal();
        if (!showDeleteConfirm && dialog.open) dialog.close();
    }, [showDeleteConfirm]);

    const structuredQuestions = section.questions
        .map((question, index) => ({ question, index }))
        .filter(({ question }) => question.type !== 'raw-text-fallback');

    const activeStructuredIdx = activeQuestionId
        ? structuredQuestions.findIndex(({ question }) => question.id === activeQuestionId)
        : -1;
    const activeEntry = activeStructuredIdx >= 0 ? structuredQuestions[activeStructuredIdx] : null;

    // Keyboard Alt+← / Alt+→ navigation (crossing section boundaries) + A-D quick MCQ keying while focused
    useEffect(() => {
        if (activeStructuredIdx < 0) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            // Ignore shortcuts when Preview or any nested modal dialog is open above the editor
            if (document.querySelector('[data-thcs-preview="true"], dialog[open]:not(.thcs-sd-dialog--xl)')) {
                return;
            }
            const target = event.target as HTMLElement | null;
            const isEditable =
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable);

            if (event.altKey) {
                if (isEditable) return;
                if (event.key === 'ArrowLeft') {
                    if (activeStructuredIdx > 0) {
                        event.preventDefault();
                        const prev = structuredQuestions[activeStructuredIdx - 1];
                        if (prev) setActiveQuestionId(prev.question.id);
                    } else if (onGoToPrevSectionLast) {
                        event.preventDefault();
                        onGoToPrevSectionLast();
                    }
                } else if (event.key === 'ArrowRight') {
                    if (activeStructuredIdx < structuredQuestions.length - 1) {
                        event.preventDefault();
                        const next = structuredQuestions[activeStructuredIdx + 1];
                        if (next) setActiveQuestionId(next.question.id);
                    } else if (onGoToNextSectionFirst) {
                        event.preventDefault();
                        onGoToNextSectionFirst();
                    }
                }
                return;
            }

            if (readOnly || event.ctrlKey || event.metaKey || isEditable) return;

            const upper = event.key.toUpperCase();
            if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D') {
                const entry = structuredQuestions[activeStructuredIdx];
                if (entry && isThcsMcqQuestion(entry.question)) {
                    event.preventDefault();
                    handleUpdateQuestion(entry.index, {
                        ...entry.question,
                        correctAnswer: upper as 'A' | 'B' | 'C' | 'D',
                    });
                }
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [activeStructuredIdx, structuredQuestions, onGoToPrevSectionLast, onGoToNextSectionFirst, readOnly]);

    const isRawFallback =
        section.isRawTextFallback === true ||
        section.questions.some((q) => q.type === 'raw-text-fallback');

    const rawText =
        section.rawText ??
        section.questions
            .filter((q) => q.type === 'raw-text-fallback')
            .map((q) => q.questionText)
            .join('\n');

    const hasReadingIntents = section.questions.some((q) => READING_INTENTS.includes(q.type));
    const playback = section.audioPlayback ?? DEFAULT_THCS_AUDIO_PLAYBACK;

    const updatePlayback = (settings: Partial<THCSAudioPlayback>) => {
        if (readOnly) return;
        onTrackAction?.('thcsAudioSettingsChanged');
        onUpdate({ ...section, audioPlayback: { ...playback, ...settings } });
    };

    const resolvedPassageTitle = (() => {
        const flat = (section as any).passageTitle;
        const nested = section.passage?.title;
        if (flat && flat !== section.name && flat !== (section as any).defaultQuestionType) return flat;
        return nested || flat || '';
    })();

    const resolvedPassageContent = (() => {
        const flat = (section as any).passageContent as string | undefined;
        const nested = section.passage?.content;
        if (flat && nested) return flat.length >= nested.length ? flat : nested;
        return nested || flat || '';
    })();

    const handleAddQuestions = (count: number, openFirst = false) => {
        if (readOnly) return;
        const lastQ = section.questions[section.questions.length - 1];
        const defaultType: THCSQuestionType = lastQ && lastQ.type !== 'raw-text-fallback' ? lastQ.type : 'mcq-grammar';
        const defaultIntent: MCQIntent | undefined = lastQ && lastQ.type !== 'raw-text-fallback' ? lastQ.intent : 'mcq-grammar';
        const defaultManualPts =
            section.pointMode === 'manual'
                ? (typeof lastQ?.points === 'number' && lastQ.points > 0 ? lastQ.points : 0.25)
                : undefined;
        const newQuestions: THCSQuestion[] = [];
        for (let i = 0; i < count; i++) {
            newQuestions.push({
                id: crypto.randomUUID(),
                questionNumber: globalQuestionOffset + section.questions.length + i + 1,
                type: defaultType,
                intent: defaultIntent,
                questionText: '',
                options: ['', '', '', ''],
                correctAnswer: '' as any,
                ...(defaultManualPts !== undefined ? { points: defaultManualPts } : {}),
            });
        }
        const nextQuestions = [...section.questions, ...newQuestions];
        const nextSection: THCSSection = {
            ...section,
            questions: nextQuestions,
            ...(section.pointMode === 'manual'
                ? { totalPoints: getThcsSectionEffectivePoints({ ...section, questions: nextQuestions }) }
                : {}),
        };
        onUpdate(nextSection);
        if (openFirst && newQuestions[0]) {
            setActiveQuestionId(newQuestions[0].id);
        }
    };

    const handleUpdateQuestion = (index: number, updated: THCSQuestion) => {
        if (readOnly) return;
        const newQuestions = [...section.questions];
        newQuestions[index] = updated;

        const layoutUpdate: Partial<THCSSection> = {};
        if (index === 0 && !section.isCustomInstruction) {
            const template = ALL_INSTRUCTION_TEMPLATES[updated.type];
            if (template && template !== section.instructionText) {
                layoutUpdate.instructionText = template;
            }
        }
        if (index === 0 && !section.isCustomLayout) {
            const isReading = READING_INTENTS.includes(updated.type);
            const newLayout = isReading ? 'two-column' : 'single-column';
            if (newLayout !== section.layout) {
                layoutUpdate.layout = newLayout;
            }
        }
        const uniqueTypes = new Set(newQuestions.map((q) => q.type));
        if (uniqueTypes.size > 1 && !section.isCustomInstruction) {
            layoutUpdate.instructionText = 'Complete the following questions.';
        }
        if (section.pointMode === 'manual') {
            layoutUpdate.totalPoints = getThcsSectionEffectivePoints({ ...section, questions: newQuestions });
        }

        onUpdate({ ...section, questions: newQuestions, ...layoutUpdate });
    };

    // Safe async patch by stable question ID (prevents async image upload race)
    const handlePatchQuestionById = (
        questionId: string,
        patch: Partial<THCSQuestion> & { _imageKey?: string },
    ) => {
        if (readOnly) return;
        const latest = sectionRef.current;
        const targetIndex = latest.questions.findIndex((q) => q.id === questionId);
        if (targetIndex === -1) return;
        const nextQuestions = [...latest.questions];
        nextQuestions[targetIndex] = { ...nextQuestions[targetIndex]!, ...patch } as THCSQuestion;
        onUpdate({ ...latest, questions: nextQuestions });
    };

    const handleDeleteQuestion = (index: number) => {
        if (readOnly) return;
        const deletedQuestion = section.questions[index];
        if (!deletedQuestion) return;
        const newQuestions = section.questions.filter((_, i) => i !== index);
        const label = `Deleted Q${globalQuestionOffset + index + 1}`;
        setUndoSnapshot({
            kind: 'reinsert',
            label,
            items: [{ index, question: JSON.parse(JSON.stringify(deletedQuestion)) }],
        });
        onTrackAction?.('thcsDeleteQuestion', { sectionId: section.id, count: 1 });
        onUpdate({
            ...section,
            questions: newQuestions,
            ...(section.pointMode === 'manual'
                ? { totalPoints: getThcsSectionEffectivePoints({ ...section, questions: newQuestions }) }
                : {}),
        });
        toast.success(`${label}.`);
        if (deletedQuestion.id === activeQuestionId) {
            const remaining = newQuestions.filter((q) => q.type !== 'raw-text-fallback');
            if (remaining.length === 0) {
                setActiveQuestionId(null);
            } else {
                const nextPos = Math.min(activeStructuredIdx, remaining.length - 1);
                setActiveQuestionId(remaining[nextPos]?.id ?? null);
            }
        }
    };

    const handleBatchDuplicate = () => {
        if (readOnly || selectedPillIds.length === 0) return;
        const clones: THCSQuestion[] = [];
        section.questions.forEach((q) => {
            if (selectedPillIds.includes(q.id)) {
                clones.push({
                    ...JSON.parse(JSON.stringify(q)),
                    id: crypto.randomUUID(),
                });
            }
        });
        const nextQuestions = [...section.questions, ...clones].map((q, i) => ({
            ...q,
            questionNumber: globalQuestionOffset + i + 1,
        }));
        setUndoSnapshot({
            kind: 'remove-ids',
            label: `Duplicated ${clones.length} question(s)`,
            ids: clones.map((q) => q.id),
        });
        onTrackAction?.('thcsBatchDuplicateQuestions', { sectionId: section.id, count: clones.length });
        onUpdate({
            ...section,
            questions: nextQuestions,
            ...(section.pointMode === 'manual'
                ? { totalPoints: getThcsSectionEffectivePoints({ ...section, questions: nextQuestions }) }
                : {}),
        });
        setSelectedPillIds([]);
        toast.success(`Duplicated ${clones.length} question${clones.length === 1 ? '' : 's'}.`);
    };

    const handleBatchDelete = () => {
        if (readOnly || selectedPillIds.length === 0) return;
        const removedItems: Array<{ index: number; question: THCSQuestion }> = [];
        section.questions.forEach((q, idx) => {
            if (selectedPillIds.includes(q.id)) {
                removedItems.push({ index: idx, question: JSON.parse(JSON.stringify(q)) });
            }
        });
        if (removedItems.length === 0) return;
        const nextQuestions = section.questions
            .filter((q) => !selectedPillIds.includes(q.id))
            .map((q, i) => ({ ...q, questionNumber: globalQuestionOffset + i + 1 }));
        const label = `Deleted ${removedItems.length} question${removedItems.length === 1 ? '' : 's'}`;
        setUndoSnapshot({ kind: 'reinsert', label, items: removedItems });
        onTrackAction?.('thcsBatchDeleteQuestions', { sectionId: section.id, count: removedItems.length });
        onUpdate({
            ...section,
            questions: nextQuestions,
            ...(section.pointMode === 'manual'
                ? { totalPoints: getThcsSectionEffectivePoints({ ...section, questions: nextQuestions }) }
                : {}),
        });
        setSelectedPillIds([]);
        toast.success(`${label}.`);
    };

    const handleUndo = () => {
        if (!undoSnapshot || readOnly) return;
        const latest = sectionRef.current;
        let restoredQuestions = [...latest.questions];
        if (undoSnapshot.kind === 'reinsert') {
            // Re-insert deleted questions at their original indices without overwriting edits to surviving questions
            const sorted = [...undoSnapshot.items].sort((a, b) => a.index - b.index);
            for (const item of sorted) {
                if (restoredQuestions.some((q) => q.id === item.question.id)) continue;
                const pos = Math.min(Math.max(0, item.index), restoredQuestions.length);
                restoredQuestions.splice(pos, 0, item.question);
            }
        } else {
            const removeSet = new Set(undoSnapshot.ids);
            restoredQuestions = restoredQuestions.filter((q) => !removeSet.has(q.id));
        }
        const renumbered = restoredQuestions.map((q, i) => ({
            ...q,
            questionNumber: globalQuestionOffset + i + 1,
        }));
        onUpdate({
            ...latest,
            questions: renumbered,
            ...(latest.pointMode === 'manual'
                ? { totalPoints: getThcsSectionEffectivePoints({ ...latest, questions: renumbered }) }
                : {}),
        });
        setUndoSnapshot(null);
        toast.success('Undid last question change.');
    };

    const handleMoveQuestion = (index: number, direction: -1 | 1) => {
        if (readOnly) return;
        const newIndex = index + direction;
        if (newIndex < 0 || newIndex >= section.questions.length) return;
        const newQuestions = [...section.questions];
        [newQuestions[index], newQuestions[newIndex]] = [newQuestions[newIndex]!, newQuestions[index]!];
        const renumbered = newQuestions.map((q, i) => ({ ...q, questionNumber: globalQuestionOffset + i + 1 }));
        onUpdate({ ...section, questions: renumbered });
    };

    const handlePillDragEnd = (event: DragEndEvent) => {
        if (readOnly) return;
        const { active, over } = event;
        if (!over || active.id === over.id) return;
        const oldIdx = section.questions.findIndex((q) => q.id === active.id);
        const newIdx = section.questions.findIndex((q) => q.id === over.id);
        if (oldIdx === -1 || newIdx === -1) return;
        requestAnimationFrame(() => {
            const reordered = arrayMove(section.questions, oldIdx, newIdx).map((q, i) => ({
                ...q,
                questionNumber: globalQuestionOffset + i + 1,
            }));
            onUpdate({ ...section, questions: reordered });
        });
    };

    const handleResetInstruction = () => {
        if (readOnly) return;
        const firstQ = section.questions[0];
        const template = firstQ ? ALL_INSTRUCTION_TEMPLATES[firstQ.type] : '';
        onUpdate({ ...section, instructionText: template, isCustomInstruction: false });
    };

    const handleCreateCustomInstruction = () => {
        if (readOnly) return;
        onUpdate({ ...section, instructionText: '', isCustomInstruction: true });
    };

    const uniqueTypes = new Set(section.questions.filter((q) => q.type !== 'raw-text-fallback').map((q) => q.type));
    const answeredCount = structuredQuestions.filter(({ question }) => getThcsQuestionAnswerSummary(question).answered).length;

    // ── VIEW B: Focused Single-Question Editor with Compact Cross-Section Floating Arrows & Docked Passage ──
    if (activeEntry && !isRawFallback) {
        const { question, index } = activeEntry;
        const globalNumber = globalQuestionOffset + index + 1;
        const prevEntry = activeStructuredIdx > 0 ? structuredQuestions[activeStructuredIdx - 1] : null;
        const nextEntry = activeStructuredIdx < structuredQuestions.length - 1 ? structuredQuestions[activeStructuredIdx + 1] : null;
        const canGoPrev = Boolean(prevEntry || onGoToPrevSectionLast);
        const canGoNext = Boolean(nextEntry || onGoToNextSectionFirst);
        const isPrevBoundary = !prevEntry && Boolean(onGoToPrevSectionLast);
        const isNextBoundary = !nextEntry && Boolean(onGoToNextSectionFirst);
        const showDockedPassage = Boolean(hasReadingIntents && resolvedPassageContent && showPassageRefInFocus);

        const handlePrevClick = () => {
            if (prevEntry) setActiveQuestionId(prevEntry.question.id);
            else if (onGoToPrevSectionLast) onGoToPrevSectionLast();
        };

        const handleNextClick = () => {
            if (nextEntry) setActiveQuestionId(nextEntry.question.id);
            else if (onGoToNextSectionFirst) onGoToNextSectionFirst();
        };

        return (
            <div className="thcs-work-plane">
                <div className="thcs-focus-bar">
                    <button
                        type="button"
                        className="thcs-back-btn"
                        onClick={() => setActiveQuestionId(null)}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M19 12H5M12 19l-7-7 7-7" />
                        </svg>
                        <span>{section.name || 'Untitled section'} ({structuredQuestions.length})</span>
                    </button>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.85rem' }}>
                        {hasReadingIntents && resolvedPassageContent && (
                            <button
                                type="button"
                                className="thcs-text-link"
                                onClick={() => setShowPassageRefInFocus((prev) => !prev)}
                            >
                                {showPassageRefInFocus ? 'Hide passage' : 'Show passage'}
                            </button>
                        )}
                        <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                            Question {activeStructuredIdx + 1} of {structuredQuestions.length}
                        </span>
                    </div>
                </div>

                {/* Compact mini-pill jump strip */}
                <div className="thcs-mini-strip" role="navigation" aria-label="Questions in section">
                    {structuredQuestions.map(({ question: item, index: itemIdx }) => {
                        const isActive = item.id === question.id;
                        const { answered } = getThcsQuestionAnswerSummary(item);
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={`thcs-mini-pill${isActive ? ' is-active' : ''}${!answered ? ' is-missing' : ''}`}
                                aria-current={isActive ? 'true' : undefined}
                                onClick={() => setActiveQuestionId(item.id)}
                            >
                                Q{globalQuestionOffset + itemIdx + 1}
                            </button>
                        );
                    })}
                </div>

                {undoSnapshot && !readOnly && (
                    <div className="thcs-banner thcs-banner--ok" role="status">
                        <span>{undoSnapshot.label}.</span>
                        <button type="button" className="thcs-text-link" onClick={handleUndo}>
                            Undo
                        </button>
                    </div>
                )}

                <div className="thcs-focus-stage">
                    <button
                        type="button"
                        className={`thcs-float-arrow thcs-float-arrow--prev${isPrevBoundary ? ' is-boundary' : ''}`}
                        aria-label="Previous question"
                        title={
                            prevEntry
                                ? `Previous: Q${globalQuestionOffset + prevEntry.index + 1} (Alt+←)`
                                : isPrevBoundary
                                    ? `Previous section: ${prevSectionName || 'Previous'} (Alt+←)`
                                    : 'First question'
                        }
                        disabled={!canGoPrev}
                        onClick={handlePrevClick}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M15 18l-6-6 6-6" />
                        </svg>
                    </button>

                    <div className={showDockedPassage ? 'thcs-focus-split' : undefined} style={{ width: '100%' }}>
                        {showDockedPassage && (
                            <aside className="thcs-docked-passage" aria-label="Reading passage reference">
                                <span className="thcs-micro">Passage</span>
                                {resolvedPassageTitle && (
                                    <div style={{ fontWeight: 650, fontSize: '0.88rem', color: 'var(--thcs-ink)' }}>
                                        {resolvedPassageTitle}
                                    </div>
                                )}
                                <DockedPassageBody
                                    content={resolvedPassageContent}
                                    structuredQuestions={structuredQuestions}
                                    globalQuestionOffset={globalQuestionOffset}
                                    activeQuestionId={question.id}
                                    onJumpQuestion={(id) => setActiveQuestionId(id)}
                                />
                            </aside>
                        )}

                        <THCSQuestionBlock
                            question={question}
                            questionIndex={index}
                            globalNumber={globalNumber}
                            sectionPointMode={section.pointMode}
                            draftId={draftId}
                            readOnly={readOnly}
                            onUpdate={(updated) => handleUpdateQuestion(index, updated)}
                            onPatchById={handlePatchQuestionById}
                            onUploadingChange={onUploadingChange}
                            onDelete={() => handleDeleteQuestion(index)}
                            onMoveUp={() => handleMoveQuestion(index, -1)}
                            onMoveDown={() => handleMoveQuestion(index, 1)}
                            canMoveUp={index > 0}
                            canMoveDown={index < section.questions.length - 1}
                            onTrackAction={onTrackAction}
                        />
                    </div>

                    <button
                        type="button"
                        className={`thcs-float-arrow thcs-float-arrow--next${isNextBoundary ? ' is-boundary' : ''}`}
                        aria-label="Next question"
                        title={
                            nextEntry
                                ? `Next: Q${globalQuestionOffset + nextEntry.index + 1} (Alt+→)`
                                : isNextBoundary
                                    ? `Next section: ${nextSectionName || 'Next'} (Alt+→)`
                                    : 'Last question'
                        }
                        disabled={!canGoNext}
                        onClick={handleNextClick}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M9 18l6-6-6-6" />
                        </svg>
                    </button>
                </div>

                {/* Mobile thumb-reach Prev/Next bar */}
                <div className="thcs-mobile-thumb-nav">
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--secondary thcs-btn--sm"
                        disabled={!canGoPrev}
                        onClick={handlePrevClick}
                    >
                        ← {isPrevBoundary ? prevSectionName || 'Prev section' : 'Prev'}
                    </button>
                    <span style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        Q{globalNumber} ({activeStructuredIdx + 1}/{structuredQuestions.length})
                    </span>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--secondary thcs-btn--sm"
                        disabled={!canGoNext}
                        onClick={handleNextClick}
                    >
                        {isNextBoundary ? nextSectionName || 'Next section' : 'Next'} →
                    </button>
                </div>
            </div>
        );
    }

    // ── VIEW A: Group Overview (Section Settings + Question Pills Grid) ──
    return (
        <div className="thcs-work-plane">
            {/* Section Header */}
            <div className="thcs-sec-head">
                <input
                    className="thcs-line-input thcs-sec-head__name"
                    aria-label="Section name"
                    disabled={readOnly}
                    value={section.name}
                    onChange={(e) => onUpdate({ ...section, name: e.target.value })}
                />

                <div className="thcs-sec-head__tools">
                    <div className="thcs-inline-toggle" role="group" aria-label="Section layout">
                        {(['single-column', 'two-column'] as const).map((layout) => (
                            <label key={layout}>
                                <input
                                    type="radio"
                                    name={`section-layout-${section.id}`}
                                    checked={section.layout === layout}
                                    disabled={readOnly}
                                    onChange={() => onUpdate({ ...section, layout, isCustomLayout: true })}
                                />
                                <span>{layout === 'single-column' ? '1 Col' : '2 Col'}</span>
                            </label>
                        ))}
                    </div>

                    <label className="thcs-pts-inline">
                        <span>Points</span>
                        <input
                            className="thcs-line-input"
                            type="number"
                            aria-label="Points"
                            disabled={readOnly || section.pointMode === 'manual'}
                            title={section.pointMode === 'manual' ? 'Calculated from per-question manual points' : 'Total points for this section'}
                            value={getThcsSectionEffectivePoints(section)}
                            min={0}
                            step={0.25}
                            onChange={(e) => onUpdate({ ...section, totalPoints: Number(e.target.value) || 0 })}
                        />
                    </label>

                    <div className="thcs-inline-toggle" role="group" aria-label="Point mode">
                        {(['auto', 'manual'] as const).map((mode) => (
                            <label key={mode}>
                                <input
                                    type="radio"
                                    name={`section-points-${section.id}`}
                                    checked={section.pointMode === mode}
                                    disabled={readOnly}
                                    onChange={() => {
                                        if (mode === 'manual') {
                                            const perQ =
                                                section.questions.length > 0
                                                    ? Math.round(((Number(section.totalPoints) || 0) / section.questions.length) * 100) / 100
                                                    : 0.25;
                                            const seeded = section.questions.map((q) =>
                                                typeof q.points === 'number' ? q : { ...q, points: perQ },
                                            );
                                            const sum = getThcsSectionEffectivePoints({
                                                ...section,
                                                pointMode: 'manual',
                                                questions: seeded,
                                            });
                                            onUpdate({ ...section, pointMode: 'manual', questions: seeded, totalPoints: sum });
                                        } else {
                                            const sum = getThcsSectionEffectivePoints(section);
                                            onUpdate({ ...section, pointMode: 'auto', totalPoints: sum });
                                        }
                                    }}
                                />
                                <span>{mode === 'auto' ? 'Auto' : 'Manual'}</span>
                            </label>
                        ))}
                    </div>

                    {!readOnly && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.1rem' }}>
                            <button
                                type="button"
                                className="thcs-icon-btn"
                                title="Move section up"
                                aria-label="Move section up"
                                disabled={sectionIndex === 0}
                                onClick={onMoveUp}
                            >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 19V5M5 12l7-7 7 7" />
                                </svg>
                            </button>
                            <button
                                type="button"
                                className="thcs-icon-btn"
                                title="Move section down"
                                aria-label="Move section down"
                                disabled={sectionIndex === totalSections - 1}
                                onClick={onMoveDown}
                            >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 5v14M19 12l-7 7-7-7" />
                                </svg>
                            </button>
                            <button
                                type="button"
                                className="thcs-icon-btn thcs-icon-btn--danger"
                                title={totalSections <= 1 ? 'A test must have at least one section' : `Delete ${section.name}`}
                                aria-label={`Delete ${section.name}`}
                                disabled={totalSections <= 1}
                                onClick={() => setShowDeleteConfirm(true)}
                            >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                                    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
                                </svg>
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Mixed-type notice */}
            {uniqueTypes.size > 1 && !section.isCustomInstruction && (
                <div className="thcs-banner thcs-banner--warn" role="status">
                    <span>Needs review — check the section instruction for these mixed question types.</span>
                </div>
            )}

            {/* Collapsible Section Instruction */}
            <details className="thcs-details">
                <summary>
                    <span className="thcs-details__title">Instruction</span>
                    <span className="thcs-details__preview">
                        {section.instructionText || 'No instruction set'}
                    </span>
                </summary>
                <div className="thcs-details__body">
                    {!readOnly && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            {section.isCustomInstruction ? (
                                <button type="button" className="thcs-text-link" onClick={handleResetInstruction}>
                                    Reset to template
                                </button>
                            ) : (
                                <button type="button" className="thcs-text-link" onClick={handleCreateCustomInstruction}>
                                    Create custom instruction
                                </button>
                            )}
                        </div>
                    )}
                    <textarea
                        className="thcs-line-textarea"
                        aria-label="Section instruction"
                        placeholder="Section instruction text..."
                        disabled={readOnly}
                        value={section.instructionText}
                        onChange={(e) => onUpdate({ ...section, instructionText: e.target.value, isCustomInstruction: true })}
                        rows={2}
                    />
                </div>
            </details>

            {/* Collapsible Reading Passage (for reading intents) */}
            {hasReadingIntents && (
                <details className="thcs-details">
                    <summary>
                        <span className="thcs-details__title">Reading Passage</span>
                        <span className="thcs-details__preview">
                            {resolvedPassageTitle || (resolvedPassageContent ? `${resolvedPassageContent.trim().split(/\s+/).length} words` : 'Add passage text')}
                        </span>
                    </summary>
                    <div className="thcs-details__body">
                        <label className="thcs-field">
                            <span className="thcs-field__label">Passage Title</span>
                            <input
                                className="thcs-line-input"
                                placeholder="e.g., Reading Passage 1"
                                disabled={readOnly}
                                value={resolvedPassageTitle}
                                onChange={(e) => {
                                    const title = e.target.value;
                                    onUpdate({
                                        ...section,
                                        passageTitle: title,
                                        passage: {
                                            id: section.passage?.id || crypto.randomUUID(),
                                            content: resolvedPassageContent,
                                            title,
                                            wordCount: section.passage?.wordCount || 0,
                                            imageUrl: section.passage?.imageUrl,
                                        },
                                    } as any);
                                }}
                            />
                        </label>
                        <label className="thcs-field">
                            <span className="thcs-field__label">Passage Content</span>
                            <textarea
                                className="thcs-line-textarea"
                                placeholder="Paste the reading passage here..."
                                disabled={readOnly}
                                value={resolvedPassageContent}
                                onChange={(e) => {
                                    const content = e.target.value;
                                    const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
                                    onUpdate({
                                        ...section,
                                        passageContent: content,
                                        passageTitle: resolvedPassageTitle,
                                        passage: {
                                            id: section.passage?.id || crypto.randomUUID(),
                                            content,
                                            title: resolvedPassageTitle,
                                            wordCount,
                                            imageUrl: section.passage?.imageUrl,
                                        },
                                    } as any);
                                }}
                                rows={6}
                            />
                        </label>
                    </div>
                </details>
            )}

            {/* Collapsible Section Options (Shuffle + Audio) */}
            <details className="thcs-details">
                <summary>
                    <span className="thcs-details__title">Section Options</span>
                    <span className="thcs-details__preview">
                        {[
                            section.shuffle ? 'Shuffle questions' : 'Fixed order',
                            section.shuffle && section.shuffleOptions ? 'Shuffle A–D' : null,
                            section.externalAudio ? 'Audio attached' : null,
                        ].filter(Boolean).join(' · ')}
                    </span>
                </summary>
                <div className="thcs-details__body">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap', fontSize: '0.8125rem' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', cursor: readOnly ? 'default' : 'pointer' }}>
                            <input
                                className="thcs-check"
                                type="checkbox"
                                checked={section.shuffle ?? false}
                                disabled={readOnly}
                                onChange={(e) => onUpdate({ ...section, shuffle: e.target.checked })}
                            />
                            <span>Shuffle questions in this section</span>
                        </label>
                        <label
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.45rem',
                                opacity: section.shuffle ? 1 : 0.5,
                                cursor: readOnly || !section.shuffle ? 'not-allowed' : 'pointer',
                            }}
                        >
                            <input
                                className="thcs-check"
                                type="checkbox"
                                checked={section.shuffleOptions ?? false}
                                disabled={readOnly || !section.shuffle}
                                onChange={(e) => onUpdate({ ...section, shuffleOptions: e.target.checked })}
                            />
                            <span>Shuffle MCQ options (A–D)</span>
                        </label>
                    </div>

                    {allowDraftAudio && !readOnly && onTrackAction && (
                        <DraftAudioChooser
                            testType="thcs-thpt"
                            draftId={draftId}
                            sectionId={section.id}
                            value={section.externalAudio}
                            track={onTrackAction}
                            onEnsureDraft={onEnsureAudioDraft && (() => onEnsureAudioDraft(section.id))}
                            onChange={(externalAudio) => onUpdate({ ...section, externalAudio })}
                        />
                    )}
                    {section.externalAudioRequired && !section.externalAudio && (
                        <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--thcs-warn)' }}>
                            {EXTERNAL_AUDIO_REPLACEMENT_REQUIRED}
                        </p>
                    )}
                    {section.externalAudio && (
                        <fieldset className="external-audio external-audio-playback" disabled={readOnly}>
                            <legend>Section audio playback</legend>
                            <label>
                                Start delay (seconds)
                                <input
                                    type="number"
                                    min={0}
                                    max={THCS_AUDIO_DELAY_LIMIT_SECONDS}
                                    value={playback.delaySeconds}
                                    onChange={(event) =>
                                        updatePlayback({
                                            delaySeconds: Math.min(
                                                THCS_AUDIO_DELAY_LIMIT_SECONDS,
                                                Math.max(0, Math.trunc(event.currentTarget.valueAsNumber || 0)),
                                            ),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Allowed replays
                                <input
                                    type="number"
                                    min={0}
                                    max={THCS_AUDIO_REPLAY_LIMIT}
                                    value={playback.maxReplays}
                                    onChange={(event) =>
                                        updatePlayback({
                                            maxReplays: Math.min(
                                                THCS_AUDIO_REPLAY_LIMIT,
                                                Math.max(0, Math.trunc(event.currentTarget.valueAsNumber || 0)),
                                            ),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={playback.allowSeek}
                                    onChange={(event) => updatePlayback({ allowSeek: event.target.checked })}
                                />
                                Allow seeking
                            </label>
                        </fieldset>
                    )}
                </div>
            </details>

            {/* Raw-text-fallback preserved source editor OR Question Pills Canvas */}
            {isRawFallback ? (
                <div style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.84rem', color: section.importSourceNeedsReview !== false ? 'var(--thcs-warn)' : 'var(--thcs-ink)' }}>
                            {section.importSourceNeedsReview !== false
                                ? 'Needs review — check and complete the question structure'
                                : 'Source text'}
                        </strong>
                        {!readOnly && (
                            <button
                                type="button"
                                className="thcs-btn thcs-btn--sm"
                                onClick={() => {
                                    if (editingRawText) {
                                        onUpdate({ ...section, importSourceNeedsReview: false });
                                        onTrackAction?.('thcsImportSourceReviewed', { sectionId: section.id });
                                        toast.success('Source text reviewed.');
                                    } else {
                                        onTrackAction?.('thcsImportSourceEdit', { sectionId: section.id });
                                    }
                                    setEditingRawText(!editingRawText);
                                }}
                            >
                                {editingRawText ? 'Use edited text' : 'Edit text'}
                            </button>
                        )}
                    </div>
                    {section.importSourceNeedsReview && (
                        <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--thcs-warn)' }}>
                            Remove answers and duplicated content before using this text.
                        </p>
                    )}
                    {editingRawText && !readOnly ? (
                        <textarea
                            className="thcs-line-textarea"
                            aria-label="Section source text"
                            value={rawText}
                            onChange={(e) => {
                                const text = e.target.value;
                                onUpdate({
                                    ...section,
                                    rawText: text,
                                    importSourceNeedsReview: true,
                                    questions: section.questions.map((q) =>
                                        q.type === 'raw-text-fallback' ? { ...q, questionText: text } : q,
                                    ),
                                });
                            }}
                            rows={6}
                            placeholder="Raw text from the original document..."
                        />
                    ) : (
                        <div
                            style={{
                                padding: '0.85rem 1rem',
                                background: 'var(--thcs-iris)',
                                borderRadius: '6px',
                                border: '1px solid var(--thcs-hairline)',
                                whiteSpace: 'pre-wrap',
                                fontSize: '0.84rem',
                                lineHeight: 1.6,
                                color: 'var(--thcs-ink)',
                                maxHeight: 320,
                                overflowY: 'auto',
                            }}
                        >
                            {rawText || '(No source text stored)'}
                        </div>
                    )}
                </div>
            ) : (
                <div className="thcs-pills-canvas" role="region" aria-label={`${section.name} questions`}>
                    {undoSnapshot && !readOnly && (
                        <div className="thcs-banner thcs-banner--ok" role="status" style={{ borderRadius: 6 }}>
                            <span>{undoSnapshot.label}.</span>
                            <button type="button" className="thcs-text-link" onClick={handleUndo}>
                                Undo
                            </button>
                        </div>
                    )}

                    <div>
                        <div className="thcs-micro">Questions in this group</div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--thcs-ink-muted)', marginTop: '0.2rem', fontVariantNumeric: 'tabular-nums' }}>
                            {structuredQuestions.length === 0
                                ? 'No questions yet — add or paste questions below.'
                                : `${answeredCount} of ${structuredQuestions.length} answered · Click a pill to edit${readOnly ? '' : ', Shift+click to select, or drag to reorder'}.`}
                        </div>
                    </div>

                    {selectedPillIds.length > 0 && !readOnly && (
                        <div className="thcs-batch-bar" role="region" aria-label="Selected questions actions">
                            <strong style={{ color: 'var(--thcs-indigo-slate)' }}>
                                {selectedPillIds.length} selected
                            </strong>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                                <button type="button" className="thcs-btn thcs-btn--secondary thcs-btn--sm" onClick={handleBatchDuplicate}>
                                    Duplicate
                                </button>
                                {allSections && allSections.length > 1 && onMoveQuestionsToSection && (
                                    <select
                                        className="thcs-line-select"
                                        aria-label="Move selected questions to section"
                                        defaultValue=""
                                        style={{ width: 'auto', minWidth: 140, fontSize: '0.76rem', padding: '0.2rem 0.25rem' }}
                                        onChange={(e) => {
                                            const targetId = e.target.value;
                                            if (targetId) {
                                                onMoveQuestionsToSection(selectedPillIds, targetId);
                                                setSelectedPillIds([]);
                                                e.target.value = '';
                                            }
                                        }}
                                    >
                                        <option value="" disabled>Move to section…</option>
                                        {allSections
                                            .filter((s) => s.id !== section.id)
                                            .map((s) => (
                                                <option key={s.id} value={s.id}>
                                                    {s.name}
                                                </option>
                                            ))}
                                    </select>
                                )}
                                <button type="button" className="thcs-btn thcs-btn--danger thcs-btn--sm" onClick={handleBatchDelete}>
                                    Delete
                                </button>
                                <button type="button" className="thcs-muted-link" onClick={() => setSelectedPillIds([])}>
                                    Clear
                                </button>
                            </div>
                        </div>
                    )}

                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handlePillDragEnd}>
                        <SortableContext
                            items={structuredQuestions.map(({ question }) => question.id)}
                            strategy={rectSortingStrategy}
                        >
                            <div className="thcs-pill-grid">
                                {structuredQuestions.map(({ question, index }) => (
                                    <SortableQuestionPill
                                        key={question.id}
                                        question={question}
                                        globalNumber={globalQuestionOffset + index + 1}
                                        isLastEdited={question.id === lastEditedQuestionId}
                                        isSelected={selectedPillIds.includes(question.id)}
                                        disabled={readOnly}
                                        onSelect={(event) => {
                                            if (event.shiftKey && !readOnly) {
                                                event.preventDefault();
                                                setSelectedPillIds((prev) =>
                                                    prev.includes(question.id)
                                                        ? prev.filter((id) => id !== question.id)
                                                        : [...prev, question.id],
                                                );
                                                return;
                                            }
                                            setActiveQuestionId(question.id);
                                        }}
                                    />
                                ))}

                                {!readOnly && (
                                    <button
                                        type="button"
                                        className="thcs-q-pill thcs-q-pill--add"
                                        onClick={() => handleAddQuestions(1, true)}
                                    >
                                        + Add Question
                                    </button>
                                )}
                            </div>
                        </SortableContext>
                    </DndContext>

                    {/* Compact Proofreading Overview Cards below pills */}
                    {structuredQuestions.length > 0 && (
                        <div>
                            <div className="thcs-overview-cards">
                                {(showAllOverviewCards ? structuredQuestions : structuredQuestions.slice(0, 12)).map(
                                    ({ question, index }) => {
                                        const qNum = globalQuestionOffset + index + 1;
                                        const summary = getThcsQuestionAnswerSummary(question);
                                        const stem =
                                            question.questionText?.trim() ||
                                            question.sentenceTemplate?.trim() ||
                                            question.originalSentence?.trim() ||
                                            question.passageTemplate?.trim() ||
                                            '';
                                        const isMcq = isThcsMcqQuestion(question);

                                        return (
                                            <button
                                                key={`card-${question.id}`}
                                                type="button"
                                                className={`thcs-overview-card${!summary.answered ? ' is-missing' : ''}`}
                                                onClick={() => setActiveQuestionId(question.id)}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                                                    <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--thcs-indigo-slate)', fontVariantNumeric: 'tabular-nums' }}>
                                                        Question {qNum}
                                                    </span>
                                                    <span
                                                        style={{
                                                            fontSize: '0.72rem',
                                                            fontWeight: 650,
                                                            color: summary.answered ? 'var(--thcs-ok)' : 'var(--thcs-warn)',
                                                        }}
                                                    >
                                                        {summary.answered ? `Key: ${summary.label}` : 'Missing key'}
                                                    </span>
                                                </div>
                                                <div className="thcs-overview-card__stem">
                                                    {stem || (isMcq ? '(No prompt text — options only)' : '(Empty prompt)')}
                                                </div>
                                                {isMcq && question.options?.some((o) => o?.trim()) && (
                                                    <div className="thcs-overview-card__opts">
                                                        {(['A', 'B', 'C', 'D'] as const).map((letter, optIdx) => {
                                                            const text = question.options?.[optIdx]?.trim() || '—';
                                                            const isKey = question.correctAnswer === letter;
                                                            return (
                                                                <span
                                                                    key={letter}
                                                                    className={`thcs-overview-card__opt${isKey ? ' is-key' : ''}`}
                                                                >
                                                                    {letter}. {text}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </button>
                                        );
                                    },
                                )}
                            </div>
                            {structuredQuestions.length > 12 && (
                                <button
                                    type="button"
                                    className="thcs-text-link"
                                    style={{ marginTop: '0.6rem' }}
                                    onClick={() => setShowAllOverviewCards((prev) => !prev)}
                                >
                                    {showAllOverviewCards
                                        ? 'Show fewer cards'
                                        : `Show all ${structuredQuestions.length} question cards`}
                                </button>
                            )}
                        </div>
                    )}

                    <div className="thcs-pills-foot">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.9rem' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                <span className="thcs-dot thcs-dot--ok" aria-hidden="true" />
                                Answered
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                <span className="thcs-dot thcs-dot--warn" aria-hidden="true" />
                                Missing key
                            </span>
                        </div>

                        {!readOnly && (
                            <div className="thcs-pills-bulk">
                                {[5, 10, 20].map((n) => (
                                    <button
                                        key={n}
                                        type="button"
                                        className="thcs-muted-link"
                                        onClick={() => handleAddQuestions(n, false)}
                                    >
                                        + Add {n}
                                    </button>
                                ))}
                                <span style={{ color: 'var(--thcs-hairline)' }}>·</span>
                                <button
                                    type="button"
                                    className="thcs-text-link"
                                    onClick={() => setShowBulkPaste(true)}
                                >
                                    Paste Questions
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Native Delete Section Dialog */}
            <dialog
                ref={deleteDialogRef}
                className="thcs-sd-dialog thcs-sd-dialog--sm"
                aria-labelledby={`delete-section-${section.id}`}
                onClose={() => setShowDeleteConfirm(false)}
                onCancel={(event) => { event.preventDefault(); setShowDeleteConfirm(false); }}
                onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
            >
                <div className="thcs-sd-dialog__header">
                    <h2 id={`delete-section-${section.id}`} className="thcs-sd-dialog__title">Delete Section</h2>
                </div>
                <div className="thcs-sd-dialog__body">
                    <p style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5, color: 'var(--thcs-ink-sec)' }}>
                        Delete <strong style={{ color: 'var(--thcs-ink)' }}>{section.name}</strong> and all{' '}
                        {section.questions.length} question(s) inside?
                    </p>
                </div>
                <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                    <button type="button" className="thcs-btn thcs-btn--ghost" onClick={() => setShowDeleteConfirm(false)}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--danger"
                        onClick={() => {
                            onDelete();
                            setShowDeleteConfirm(false);
                        }}
                    >
                        Delete
                    </button>
                </div>
            </dialog>

            {/* Bulk Paste Questions Dialog */}
            <THCSBulkPasteModal
                opened={showBulkPaste}
                onClose={() => setShowBulkPaste(false)}
                sectionName={section.name}
                onImport={(parsed) => {
                    const newQuestions: THCSQuestion[] = parsed.map((pq, i) => ({
                        id: crypto.randomUUID(),
                        questionNumber: globalQuestionOffset + section.questions.length + i + 1,
                        type: pq.type,
                        questionText: pq.text,
                        options: (pq.options || ['', '', '', '']) as [string, string, string, string],
                        correctAnswer: (pq.correctAnswer || '') as any,
                        blankCount: pq.blankCount,
                        blankAnswers: pq.blankAnswers?.map((ans) => ({ acceptedAnswers: ans })),
                    }));
                    onUpdate({ ...section, questions: [...section.questions, ...newQuestions] });
                }}
            />
        </div>
    );
};

export default THCSSectionBlock;

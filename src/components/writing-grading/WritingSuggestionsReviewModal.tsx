import React, { useEffect, useMemo, useState } from 'react';
import {
    IconAlertTriangle,
    IconArrowBackUp,
    IconCheck,
    IconPencil,
    IconSparkles,
    IconX,
} from '@tabler/icons-react';
import { NativeDialog } from '../assignment/NativeDialog';
import { segmentEssayIntoSentences } from '../../utils/writingEssaySentences';
import type {
    GradingComment,
    GradingCorrection,
    WritingSuggestionCacheDoc,
    WritingSuggestionFocus,
    WritingSuggestionItem,
    WritingSuggestionKind,
    WritingSuggestionTaskResult,
    WritingSuggestionTaskRunState,
} from '../../types/ielts-writing.types';
import './WritingSuggestionsPanel.css';
import './WritingSuggestionsReviewModal.css';

type ReviewFilter = 'pending' | 'approved' | 'dismissed' | 'all';
type FocusFilter = 'all' | WritingSuggestionFocus;
type KindFilter = 'all' | WritingSuggestionKind;

export interface SuggestionApprovalOverride {
    replacementText?: string;
    suggestedCommentText?: string;
}

interface WritingSuggestionsReviewModalProps {
    open: boolean;
    cache: WritingSuggestionCacheDoc | null;
    taskNumber: 1 | 2;
    /** Raw student essay text used to render full sentence context with highlighted anchor */
    essayText?: string;
    /** Existing annotations used to surface overlap warnings before approving */
    existingComments?: GradingComment[];
    existingCorrections?: GradingCorrection[];
    loading: boolean;
    reloading: boolean;
    runState?: WritingSuggestionTaskRunState | null;
    canApprove: boolean;
    canGenerateMore: boolean;
    approvalBlocked: boolean;
    approvalBlockedReason?: string | null;
    onClose: () => void;
    onGenerate?: () => void;
    onReload: () => void;
    onGenerateMore: () => void;
    onApproveSuggestion: (suggestion: WritingSuggestionItem, override?: SuggestionApprovalOverride) => void;
    onDismissSuggestion: (suggestion: WritingSuggestionItem) => void;
    onRestoreSuggestion: (suggestion: WritingSuggestionItem) => void;
    /** Real Undo for an approved suggestion (removes created essay mark + reverts status to pending) */
    onUndoApprovedSuggestion?: (suggestion: WritingSuggestionItem) => void;
    onBatchApproveSuggestions?: (suggestions: WritingSuggestionItem[]) => void;
    onBatchDismissSuggestions?: (suggestions: WritingSuggestionItem[]) => void;
}

function createEmptyTaskResult(taskNumber: 1 | 2): WritingSuggestionTaskResult {
    return {
        taskNumber,
        grammar: { comments: [], corrections: [] },
        vocabularyExpression: { comments: [], corrections: [] },
    };
}

function getTaskSuggestions(taskResult: WritingSuggestionTaskResult): WritingSuggestionItem[] {
    return [
        ...taskResult.grammar.comments,
        ...taskResult.grammar.corrections,
        ...taskResult.vocabularyExpression.comments,
        ...taskResult.vocabularyExpression.corrections,
    ];
}

function getFocusLabel(focus: WritingSuggestionFocus) {
    return focus === 'grammar' ? 'Grammar' : 'Lexical';
}

function getKindLabel(kind: WritingSuggestionKind) {
    return kind === 'comment' ? 'Enhancement' : 'Correction';
}

function areSimilarTexts(a?: string, b?: string): boolean {
    if (!a || !b) return false;
    return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function renderSentenceWithAnchor(sentenceText: string | undefined, anchorText: string): React.ReactNode {
    if (!sentenceText) {
        return <span className="wsm-sentence-mark">&ldquo;{anchorText}&rdquo;</span>;
    }
    const idx = sentenceText.indexOf(anchorText);
    if (idx < 0) {
        return (
            <>
                {sentenceText}{' '}
                <span className="wsm-sentence-mark">&ldquo;{anchorText}&rdquo;</span>
            </>
        );
    }
    return (
        <>
            {sentenceText.slice(0, idx)}
            <mark className="wsm-sentence-mark">{sentenceText.slice(idx, idx + anchorText.length)}</mark>
            {sentenceText.slice(idx + anchorText.length)}
        </>
    );
}

export default function WritingSuggestionsReviewModal({
    open,
    cache,
    taskNumber,
    essayText = '',
    existingComments = [],
    existingCorrections = [],
    loading,
    reloading,
    runState = null,
    canApprove,
    canGenerateMore,
    approvalBlocked,
    approvalBlockedReason = null,
    onClose,
    onGenerate,
    onReload,
    onGenerateMore,
    onApproveSuggestion,
    onDismissSuggestion,
    onRestoreSuggestion,
    onUndoApprovedSuggestion,
    onBatchApproveSuggestions,
    onBatchDismissSuggestions,
}: WritingSuggestionsReviewModalProps) {
    const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('pending');
    const [focusFilter, setFocusFilter] = useState<FocusFilter>('all');
    const [kindFilter, setKindFilter] = useState<KindFilter>('all');
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [editDraftText, setEditDraftText] = useState('');
    /** Keys approved during this open modal session stay visible inline with "Approved · Undo" */
    const [sessionApprovedKeys, setSessionApprovedKeys] = useState<Set<string>>(() => new Set());

    const sentences = useMemo(() => segmentEssayIntoSentences(essayText), [essayText]);
    const sentenceByIndex = useMemo(() => {
        const map = new Map<number, string>();
        for (const s of sentences) {
            map.set(s.index, s.text);
        }
        return map;
    }, [sentences]);

    const hasTaskCache = Boolean(cache?.perTask?.[taskNumber]);
    const taskResult = cache?.perTask?.[taskNumber] || createEmptyTaskResult(taskNumber);
    const allSuggestions = useMemo(() => {
        return [...getTaskSuggestions(taskResult)].sort((left, right) => {
            if (left.sentenceIndex !== right.sentenceIndex) {
                return left.sentenceIndex - right.sentenceIndex;
            }
            if (left.from !== right.from) {
                return left.from - right.from;
            }
            return left.title.localeCompare(right.title);
        });
    }, [taskResult]);

    const counts = useMemo(() => {
        return allSuggestions.reduce((acc, suggestion) => {
            acc.all += 1;
            acc[suggestion.reviewStatus] += 1;
            if (suggestion.focus === 'grammar') acc.grammar += 1;
            else acc.lexical += 1;
            if (suggestion.kind === 'comment') acc.comment += 1;
            else acc.correction += 1;
            return acc;
        }, {
            all: 0,
            pending: 0,
            approved: 0,
            dismissed: 0,
            grammar: 0,
            lexical: 0,
            comment: 0,
            correction: 0,
        });
    }, [allSuggestions]);

    const filteredSuggestions = useMemo(() => {
        return allSuggestions.filter((suggestion) => {
            if (reviewFilter !== 'all') {
                const keepApprovedInline = reviewFilter === 'pending'
                    && suggestion.reviewStatus === 'approved'
                    && sessionApprovedKeys.has(suggestion.reviewKey);
                if (suggestion.reviewStatus !== reviewFilter && !keepApprovedInline) {
                    return false;
                }
            }
            if (focusFilter !== 'all' && suggestion.focus !== focusFilter) {
                return false;
            }
            if (kindFilter !== 'all' && suggestion.kind !== kindFilter) {
                return false;
            }
            return true;
        });
    }, [allSuggestions, focusFilter, kindFilter, reviewFilter, sessionApprovedKeys]);

    const visiblePendingItems = useMemo(
        () => filteredSuggestions.filter((item) => item.reviewStatus === 'pending'),
        [filteredSuggestions],
    );
    const visiblePendingCorrections = useMemo(
        () => visiblePendingItems.filter((item) => item.kind === 'correction'),
        [visiblePendingItems],
    );

    const groupedSuggestions = useMemo(() => {
        const groups = new Map<number, WritingSuggestionItem[]>();
        for (const suggestion of filteredSuggestions) {
            const existing = groups.get(suggestion.sentenceIndex);
            if (existing) {
                existing.push(suggestion);
            } else {
                groups.set(suggestion.sentenceIndex, [suggestion]);
            }
        }
        return [...groups.entries()]
            .sort((left, right) => left[0] - right[0])
            .map(([sentenceIndex, suggestions]) => ({
                sentenceIndex,
                sentenceText: sentenceByIndex.get(sentenceIndex),
                suggestions,
            }));
    }, [filteredSuggestions, sentenceByIndex]);

    useEffect(() => {
        if (!open) {
            return;
        }
        setReviewFilter('pending');
        setFocusFilter('all');
        setKindFilter('all');
        setEditingKey(null);
        setEditDraftText('');
        setSessionApprovedKeys(new Set());
    }, [open, taskNumber]);

    const hasExistingOverlap = (suggestion: WritingSuggestionItem): boolean => {
        if (suggestion.reviewStatus !== 'pending') return false;
        const anchorLower = suggestion.anchorText.trim().toLowerCase();
        if (!anchorLower) return false;
        const activeComments = existingComments.filter((c) => c.status === 'active');
        if (suggestion.kind === 'comment') {
            return activeComments.some((c) => c.anchorText.trim().toLowerCase() === anchorLower);
        }
        return existingCorrections.some((c) => c.anchorText.trim().toLowerCase() === anchorLower);
    };

    const handleApproveClick = (suggestion: WritingSuggestionItem, override?: SuggestionApprovalOverride) => {
        setSessionApprovedKeys((prev) => {
            const next = new Set(prev);
            next.add(suggestion.reviewKey);
            return next;
        });
        setEditingKey(null);
        setEditDraftText('');
        onApproveSuggestion(suggestion, override);
    };

    const handleUndoOrRestore = (suggestion: WritingSuggestionItem) => {
        setSessionApprovedKeys((prev) => {
            if (!prev.has(suggestion.reviewKey)) return prev;
            const next = new Set(prev);
            next.delete(suggestion.reviewKey);
            return next;
        });
        if (suggestion.reviewStatus === 'approved' && onUndoApprovedSuggestion) {
            onUndoApprovedSuggestion(suggestion);
        } else {
            onRestoreSuggestion(suggestion);
        }
    };

    const startEditing = (suggestion: WritingSuggestionItem) => {
        setEditingKey(suggestion.reviewKey);
        setEditDraftText(
            suggestion.kind === 'correction'
                ? (suggestion.replacementText || '')
                : (suggestion.suggestedCommentText || suggestion.reason || ''),
        );
    };

    const reloadLabel = reloading ? 'Regenerating…' : 'Force Regenerate';
    const isGenerating = loading || reloading || runState?.status === 'generating';
    const isFailed = !isGenerating && (runState?.status === 'failed' || (!hasTaskCache && cache?.status === 'failed'));
    const isUncached = !isGenerating && !isFailed && !hasTaskCache;

    return (
        <NativeDialog
            opened={open}
            onClose={onClose}
            title={`Task ${taskNumber} Suggestion Review`}
            ariaLabel={`Task ${taskNumber} suggestion review`}
            size="xl"
            className="teacher-modal-dialog wsm-dialog"
            headerSlot={(
                <div className="wsm-pinned-header">
                    <div className="wsm-header-actions">
                        <div className="wsm-header-actions-left">
                            {isUncached ? (
                                <button
                                    type="button"
                                    className="wsp-primary-btn"
                                    onClick={onGenerate ?? onReload}
                                    disabled={isGenerating}
                                >
                                    <IconSparkles size={14} stroke={1.9} aria-hidden="true" />
                                    <span>Generate Suggestions</span>
                                </button>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        className="wsp-secondary-btn"
                                        onClick={onReload}
                                        disabled={reloading || isGenerating}
                                    >
                                        {reloadLabel}
                                    </button>
                                    {canGenerateMore && (
                                        <button
                                            type="button"
                                            className="wsp-secondary-btn"
                                            onClick={onGenerateMore}
                                            disabled={reloading || isGenerating}
                                        >
                                            Generate More
                                        </button>
                                    )}
                                </>
                            )}
                        </div>

                        {!isGenerating && !isFailed && !isUncached && (
                            <div className="wsm-header-batch-actions">
                                {onBatchApproveSuggestions && visiblePendingCorrections.length > 0 && (
                                    <button
                                        type="button"
                                        className="wsp-primary-btn"
                                        disabled={approvalBlocked}
                                        onClick={() => {
                                            setSessionApprovedKeys((prev) => {
                                                const next = new Set(prev);
                                                visiblePendingCorrections.forEach((s) => next.add(s.reviewKey));
                                                return next;
                                            });
                                            onBatchApproveSuggestions(visiblePendingCorrections);
                                        }}
                                    >
                                        <IconCheck size={14} stroke={2} aria-hidden="true" />
                                        <span>Approve {visiblePendingCorrections.length} Correction{visiblePendingCorrections.length === 1 ? '' : 's'}</span>
                                    </button>
                                )}
                                {onBatchDismissSuggestions && visiblePendingItems.length > 1 && (
                                    <button
                                        type="button"
                                        className="wsp-ghost-btn"
                                        onClick={() => onBatchDismissSuggestions(visiblePendingItems)}
                                    >
                                        Dismiss {visiblePendingItems.length} Pending
                                    </button>
                                )}
                            </div>
                        )}
                    </div>

                    {!isGenerating && !isFailed && !isUncached && (
                        <div className="wsm-toolbar">
                            <div className="wsm-filter-group">
                                <span>Review Status</span>
                                <div className="wsm-chip-row" role="group" aria-label="Filter by review status">
                                    <button
                                        type="button"
                                        aria-pressed={reviewFilter === 'pending'}
                                        className={`wsm-chip ${reviewFilter === 'pending' ? 'active' : ''}`}
                                        onClick={() => setReviewFilter('pending')}
                                    >
                                        Pending {counts.pending}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={reviewFilter === 'approved'}
                                        className={`wsm-chip ${reviewFilter === 'approved' ? 'active' : ''}`}
                                        onClick={() => setReviewFilter('approved')}
                                    >
                                        Approved {counts.approved}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={reviewFilter === 'dismissed'}
                                        className={`wsm-chip ${reviewFilter === 'dismissed' ? 'active' : ''}`}
                                        onClick={() => setReviewFilter('dismissed')}
                                    >
                                        Dismissed {counts.dismissed}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={reviewFilter === 'all'}
                                        className={`wsm-chip ${reviewFilter === 'all' ? 'active' : ''}`}
                                        onClick={() => setReviewFilter('all')}
                                    >
                                        All {counts.all}
                                    </button>
                                </div>
                            </div>

                            <div className="wsm-filter-group">
                                <span>Focus Area</span>
                                <div className="wsm-chip-row" role="group" aria-label="Filter by focus area">
                                    <button
                                        type="button"
                                        aria-pressed={focusFilter === 'all'}
                                        className={`wsm-chip ${focusFilter === 'all' ? 'active' : ''}`}
                                        onClick={() => setFocusFilter('all')}
                                    >
                                        All
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={focusFilter === 'grammar'}
                                        className={`wsm-chip ${focusFilter === 'grammar' ? 'active' : ''}`}
                                        onClick={() => setFocusFilter('grammar')}
                                    >
                                        Grammar {counts.grammar}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={focusFilter === 'vocabulary-expression'}
                                        className={`wsm-chip ${focusFilter === 'vocabulary-expression' ? 'active' : ''}`}
                                        onClick={() => setFocusFilter('vocabulary-expression')}
                                    >
                                        Lexical {counts.lexical}
                                    </button>
                                </div>
                            </div>

                            <div className="wsm-filter-group">
                                <span>Edit Type</span>
                                <div className="wsm-chip-row" role="group" aria-label="Filter by edit type">
                                    <button
                                        type="button"
                                        aria-pressed={kindFilter === 'all'}
                                        className={`wsm-chip ${kindFilter === 'all' ? 'active' : ''}`}
                                        onClick={() => setKindFilter('all')}
                                    >
                                        All
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={kindFilter === 'comment'}
                                        className={`wsm-chip ${kindFilter === 'comment' ? 'active' : ''}`}
                                        onClick={() => setKindFilter('comment')}
                                    >
                                        Enhancement {counts.comment}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={kindFilter === 'correction'}
                                        className={`wsm-chip ${kindFilter === 'correction' ? 'active' : ''}`}
                                        onClick={() => setKindFilter('correction')}
                                    >
                                        Correction {counts.correction}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}
        >
            <div className="wsm-body">
                {isGenerating && (
                    <div className="wsm-state-card" role="status">
                        <p>Scanning Task {taskNumber} suggestions in this browser.</p>
                        <p>You can keep grading while suggestions finish generating.</p>
                    </div>
                )}

                {isUncached && (
                    <div className="wsm-state-card">
                        <p>No AI suggestions have been generated for Task {taskNumber} yet. Click <strong>Generate Suggestions</strong> above to run a scan.</p>
                    </div>
                )}

                {isFailed && (
                    <div className="wsm-state-card wsm-state-card-warning" role="alert">
                        <p>{runState?.error || cache?.error || 'Suggestions could not be generated.'}</p>
                    </div>
                )}

                {!isGenerating && !isFailed && !isUncached && (
                    <>
                        {runState?.status === 'incomplete' && (
                            <div className="wsm-state-card wsm-state-card-warning" role="status">
                                <p>Some suggestion categories could not be completed. The findings below were saved, and you can generate more later.</p>
                            </div>
                        )}

                        {approvalBlockedReason && (
                            <div className="wsm-state-card wsm-state-card-warning" role="status">
                                <p>{canApprove ? approvalBlockedReason : 'Open the grading session to approve suggestions into comments or corrections.'}</p>
                            </div>
                        )}

                        {groupedSuggestions.length === 0 ? (
                            <div className="wsm-state-card">
                                <p>No suggestions match the current filters.</p>
                            </div>
                        ) : (
                            <div className="wsm-list">
                                {groupedSuggestions.map((group) => (
                                    <section key={`sentence-${group.sentenceIndex}`} className="wsm-sentence-group">
                                        <div className="wsm-sentence-group-header">
                                            <span className="wsm-sentence-label">Sentence {group.sentenceIndex + 1}</span>
                                            <span className="wsm-sentence-count">
                                                {group.suggestions.length} item{group.suggestions.length === 1 ? '' : 's'}
                                            </span>
                                        </div>

                                        {group.suggestions.map((suggestion) => {
                                            const isEditing = editingKey === suggestion.reviewKey;
                                            const overlapsExisting = hasExistingOverlap(suggestion);
                                            const showDistinctComment = suggestion.kind === 'comment'
                                                && suggestion.suggestedCommentText
                                                && !areSimilarTexts(suggestion.reason, suggestion.suggestedCommentText);

                                            return (
                                                <article
                                                    key={suggestion.reviewKey}
                                                    className={`wsm-card ${suggestion.reviewStatus === 'approved' ? 'wsm-card--approved' : ''}`}
                                                >
                                                    <div className="wsm-card-header">
                                                        <div>
                                                            <strong>{suggestion.title}</strong>
                                                            <div className="wsm-meta-row">
                                                                <span className="wsm-meta-pill">{getFocusLabel(suggestion.focus)}</span>
                                                                <span className="wsm-meta-pill">{getKindLabel(suggestion.kind)}</span>
                                                                <span className={`wsm-meta-pill status-${suggestion.reviewStatus}`}>
                                                                    {suggestion.reviewStatus}
                                                                </span>
                                                                {overlapsExisting && (
                                                                    <span className="wsm-meta-pill wsm-meta-pill--warn">
                                                                        <IconAlertTriangle size={11} stroke={2} aria-hidden="true" />
                                                                        <span>Overlaps existing mark</span>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Full sentence context with inline highlighted anchor */}
                                                    <div className="wsm-anchor">
                                                        {renderSentenceWithAnchor(group.sentenceText, suggestion.anchorText)}
                                                    </div>

                                                    {/* Inline correction diff OR non-duplicated comment proposal */}
                                                    {suggestion.kind === 'correction' ? (
                                                        <>
                                                            <div className="wsm-diff-box">
                                                                <del className="wsm-diff-original">{suggestion.anchorText}</del>
                                                                <span className="wsm-diff-arrow" aria-hidden="true">&rarr;</span>
                                                                <ins className="wsm-diff-replacement">{suggestion.replacementText}</ins>
                                                            </div>
                                                            <p className="wsm-reason">{suggestion.reason}</p>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <p className="wsm-reason">{suggestion.reason}</p>
                                                            {showDistinctComment && (
                                                                <div className="wsm-proposal">{suggestion.suggestedCommentText}</div>
                                                            )}
                                                        </>
                                                    )}

                                                    {isEditing ? (
                                                        <div className="wsm-inline-edit">
                                                            {suggestion.kind === 'correction' ? (
                                                                <input
                                                                    type="text"
                                                                    className="wsm-inline-edit-input"
                                                                    value={editDraftText}
                                                                    onChange={(e) => setEditDraftText(e.target.value)}
                                                                    aria-label="Edit replacement text"
                                                                    autoFocus
                                                                />
                                                            ) : (
                                                                <textarea
                                                                    className="wsm-inline-edit-textarea"
                                                                    rows={3}
                                                                    value={editDraftText}
                                                                    onChange={(e) => setEditDraftText(e.target.value)}
                                                                    aria-label="Edit comment text"
                                                                    autoFocus
                                                                />
                                                            )}
                                                            <div className="wsm-actions">
                                                                <button
                                                                    type="button"
                                                                    className="wsp-primary-btn"
                                                                    disabled={approvalBlocked || !editDraftText.trim()}
                                                                    onClick={() => handleApproveClick(
                                                                        suggestion,
                                                                        suggestion.kind === 'correction'
                                                                            ? { replacementText: editDraftText.trim() }
                                                                            : { suggestedCommentText: editDraftText.trim() },
                                                                    )}
                                                                >
                                                                    <IconCheck size={14} stroke={2} aria-hidden="true" />
                                                                    <span>Save &amp; Approve</span>
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="wsp-secondary-btn"
                                                                    onClick={() => setEditingKey(null)}
                                                                >
                                                                    <IconX size={14} stroke={2} aria-hidden="true" />
                                                                    <span>Cancel</span>
                                                                </button>
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div className="wsm-actions">
                                                            {suggestion.reviewStatus === 'pending' ? (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        className="wsp-primary-btn"
                                                                        disabled={approvalBlocked}
                                                                        onClick={() => handleApproveClick(suggestion)}
                                                                    >
                                                                        <IconCheck size={14} stroke={2} aria-hidden="true" />
                                                                        <span>Approve</span>
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="wsp-secondary-btn"
                                                                        disabled={approvalBlocked}
                                                                        onClick={() => startEditing(suggestion)}
                                                                    >
                                                                        <IconPencil size={13} stroke={1.9} aria-hidden="true" />
                                                                        <span>Edit</span>
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="wsp-ghost-btn"
                                                                        onClick={() => onDismissSuggestion(suggestion)}
                                                                    >
                                                                        Dismiss
                                                                    </button>
                                                                </>
                                                            ) : suggestion.reviewStatus === 'approved' ? (
                                                                <div className="wsm-approved-inline">
                                                                    <span className="wsm-approved-badge">
                                                                        <IconCheck size={13} stroke={2.2} aria-hidden="true" />
                                                                        <span>Applied to essay</span>
                                                                    </span>
                                                                    <button
                                                                        type="button"
                                                                        className="wsp-secondary-btn"
                                                                        onClick={() => handleUndoOrRestore(suggestion)}
                                                                    >
                                                                        <IconArrowBackUp size={14} stroke={1.9} aria-hidden="true" />
                                                                        <span>{onUndoApprovedSuggestion ? 'Undo' : 'Restore to Pending'}</span>
                                                                    </button>
                                                                </div>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    className="wsp-secondary-btn"
                                                                    onClick={() => handleUndoOrRestore(suggestion)}
                                                                >
                                                                    Restore to Pending
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </article>
                                            );
                                        })}
                                    </section>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
        </NativeDialog>
    );
}

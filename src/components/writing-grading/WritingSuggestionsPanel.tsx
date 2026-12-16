import React from 'react';
import { IconRefresh, IconSparkles } from '@tabler/icons-react';
import { isWritingSuggestionRunLeaseActive } from '../../utils/writingSuggestionLease';
import type {
    WritingSuggestionCacheDoc,
    WritingSuggestionItem,
    WritingSuggestionTaskResult,
    WritingSuggestionTaskRunState,
} from '../../types/ielts-writing.types';
import './WritingSuggestionsPanel.css';

interface WritingSuggestionsPanelProps {
    cache: WritingSuggestionCacheDoc | null;
    taskNumber: 1 | 2;
    checkingCache?: boolean;
    loading: boolean;
    reloading: boolean;
    runState?: WritingSuggestionTaskRunState | null;
    canApprove: boolean;
    canGenerateMore: boolean;
    approvalBlockedReason?: string | null;
    /** Triggered for first-time on-demand generation when uncached */
    onGenerate?: () => void;
    onReload: () => void;
    onGenerateMore: () => void;
    onOpenReview: () => void;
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

function formatFriendlyPhase(phase?: string): string {
    switch (phase) {
        case 'combined-scan':
            return 'Scanning grammar and vocabulary';
        case 'split-retry':
            return 'Running detailed category scan';
        case 'split-grammar-correction':
            return 'Checking grammar corrections';
        case 'split-grammar-improvement':
            return 'Checking grammar guidance';
        case 'split-vocabulary-correction':
            return 'Checking lexical corrections';
        case 'split-vocabulary-improvement':
            return 'Checking lexical expression';
        default:
            return 'Analyzing essay';
    }
}

export default function WritingSuggestionsPanel({
    cache,
    taskNumber,
    checkingCache = false,
    loading,
    reloading,
    runState = null,
    canApprove,
    canGenerateMore,
    approvalBlockedReason = null,
    onGenerate,
    onReload,
    onGenerateMore,
    onOpenReview,
}: WritingSuggestionsPanelProps) {
    const hasTaskCache = Boolean(cache?.perTask?.[taskNumber]);
    const taskResult = cache?.perTask?.[taskNumber] || createEmptyTaskResult(taskNumber);
    const suggestions = getTaskSuggestions(taskResult);
    const counts = suggestions.reduce((acc, suggestion) => {
        acc.total += 1;
        acc[suggestion.reviewStatus] += 1;
        return acc;
    }, {
        total: 0,
        pending: 0,
        approved: 0,
        dismissed: 0,
    });

    const reloadButtonLabel = reloading ? 'Regenerating…' : 'Force Regenerate';
    const hasLiveRunLease = isWritingSuggestionRunLeaseActive(runState);
    const hasExpiredRunLease = runState?.status === 'generating' && !hasLiveRunLease && !loading && !reloading;
    const isGenerating = loading || reloading || hasLiveRunLease;
    const isFailed = runState?.status === 'failed' || (!hasTaskCache && cache?.status === 'failed');
    const isInterrupted = hasExpiredRunLease || runState?.status === 'interrupted' || (!hasTaskCache && cache?.status === 'interrupted');
    const isUncached = !checkingCache && !isGenerating && !isFailed && !isInterrupted && !hasTaskCache;

    if (checkingCache && !isGenerating) {
        return (
            <section className="wsp-card" aria-label={`Task ${taskNumber} suggestions`}>
                <div className="wsp-header">
                    <div className="wsp-eyebrow">
                        <IconSparkles size={13} stroke={2} aria-hidden="true" />
                        <span>AI Suggestions</span>
                    </div>
                    <p className="wsp-status-copy">Checking saved suggestions for Task {taskNumber}…</p>
                </div>
            </section>
        );
    }

    if (isGenerating) {
        const phaseLabel = formatFriendlyPhase(runState?.phase);
        const progressText = runState?.acceptedCount
            ? `${phaseLabel} · ${runState.acceptedCount} finding${runState.acceptedCount === 1 ? '' : 's'} ready so far.`
            : `${phaseLabel}…`;
        return (
            <section className="wsp-card" aria-label={`Task ${taskNumber} suggestions`}>
                <div className="wsp-header">
                    <div className="wsp-eyebrow">
                        <IconSparkles size={13} stroke={2} aria-hidden="true" />
                        <span>AI Suggestions</span>
                    </div>
                    <p className="wsp-status-copy">Scanning Task {taskNumber} suggestions in this browser.</p>
                    <p className="wsp-status-copy wsp-status-copy--secondary">
                        {progressText} You can keep reading or grading on this page while it finishes.
                    </p>
                </div>
                <div className="wsp-toolbar-actions">
                    <button type="button" className="wsp-secondary-btn" onClick={onReload} disabled>
                        {reloadButtonLabel}
                    </button>
                    <button type="button" className="wsp-primary-btn" onClick={onOpenReview} disabled>
                        Open Review
                    </button>
                </div>
            </section>
        );
    }

    if (isUncached) {
        return (
            <section className="wsp-card" aria-label={`Task ${taskNumber} suggestions`}>
                <div className="wsp-header">
                    <div className="wsp-eyebrow">
                        <IconSparkles size={13} stroke={2} aria-hidden="true" />
                        <span>AI Suggestions</span>
                    </div>
                    <p className="wsp-status-copy">
                        Generate grammar and lexical suggestions for Task {taskNumber} on demand.
                    </p>
                    <p className="wsp-status-copy wsp-status-copy--secondary">
                        Suggestions are cached once generated so you can review, edit, and approve them into the essay.
                    </p>
                </div>
                <div className="wsp-toolbar-actions">
                    <button
                        type="button"
                        className="wsp-primary-btn"
                        onClick={onGenerate ?? onReload}
                    >
                        <IconSparkles size={14} stroke={1.9} aria-hidden="true" />
                        <span>Generate Suggestions</span>
                    </button>
                </div>
            </section>
        );
    }

    if (isFailed || isInterrupted) {
        const message = runState?.error
            || cache?.error
            || (isInterrupted
                ? 'The previous suggestion run was interrupted before finishing.'
                : 'Suggestions could not be generated right now.');
        return (
            <section className="wsp-card" aria-label={`Task ${taskNumber} suggestions`}>
                <div className="wsp-header">
                    <div className="wsp-eyebrow">
                        <IconSparkles size={13} stroke={2} aria-hidden="true" />
                        <span>AI Suggestions</span>
                    </div>
                    <p className="wsp-status-copy">{message}</p>
                </div>
                <div className="wsp-toolbar-actions">
                    <button
                        type="button"
                        className="wsp-secondary-btn"
                        onClick={onReload}
                        disabled={reloading}
                    >
                        <IconRefresh size={14} stroke={1.9} aria-hidden="true" />
                        <span>{reloadButtonLabel}</span>
                    </button>
                    <button
                        type="button"
                        className="wsp-primary-btn"
                        onClick={onOpenReview}
                        disabled={counts.total === 0}
                    >
                        Open Review
                    </button>
                </div>
            </section>
        );
    }

    return (
        <section className="wsp-card" aria-label={`Task ${taskNumber} suggestions`}>
            <div className="wsp-header">
                <div className="wsp-eyebrow">
                    <IconSparkles size={13} stroke={2} aria-hidden="true" />
                    <span>AI Suggestions</span>
                </div>
                <p className="wsp-status-copy">
                    {counts.total > 0
                        ? `${counts.total} suggestion${counts.total === 1 ? '' : 's'} ready for Task ${taskNumber}.`
                        : `No grammar or lexical issues flagged for Task ${taskNumber}.`}
                </p>
                {runState?.status === 'incomplete' && (
                    <p className="wsp-status-copy wsp-status-copy--secondary">
                        Some categories could not be completed. Saved findings are ready to review, or you can generate more.
                    </p>
                )}
            </div>

            <div className="wsp-summary-grid">
                <div className="wsp-summary-tile">
                    <span>Pending</span>
                    <strong>{counts.pending}</strong>
                </div>
                <div className="wsp-summary-tile">
                    <span>Approved</span>
                    <strong>{counts.approved}</strong>
                </div>
                <div className="wsp-summary-tile">
                    <span>Dismissed</span>
                    <strong>{counts.dismissed}</strong>
                </div>
            </div>

            <div className="wsp-toolbar-actions">
                <button
                    type="button"
                    className="wsp-primary-btn"
                    onClick={onOpenReview}
                    disabled={counts.total === 0}
                >
                    Open Review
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
                <button
                    type="button"
                    className="wsp-secondary-btn"
                    onClick={onReload}
                    disabled={reloading}
                >
                    {reloadButtonLabel}
                </button>
            </div>

            {!canApprove && (
                <p className="wsp-note">Open the grading session to approve suggestions into comments or corrections.</p>
            )}

            {canApprove && approvalBlockedReason && (
                <p className="wsp-note">{approvalBlockedReason}</p>
            )}
        </section>
    );
}

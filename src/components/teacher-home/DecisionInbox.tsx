/**
 * DecisionInbox — Live self-folding teacher attention inbox for Teacher Home.
 * Interaction pattern adapted from TavrixUI `@tavrixui/decision-inbox`
 * (MIT License, https://github.com/cavaldos/TavrixUI), wired to live join-request
 * approvals/declines, Writing grading desk links, and homework inspection routes.
 */

import { useEffect, useRef, useState } from 'react';
import { IconCheck } from '@tabler/icons-react';
import type { DecisionInboxItem } from './teacherHomeModel';

export interface DecisionMutationResult {
    readonly ok: boolean;
    readonly confirmedText?: string;
}

export interface DecisionInboxProps {
    readonly items: readonly DecisionInboxItem[];
    readonly dismissedIds: ReadonlySet<string>;
    readonly isLoading: boolean;
    readonly errorSources: readonly string[];
    readonly onApproveJoinRequest: (
        item: Extract<DecisionInboxItem, { kind: 'join-request' }>,
    ) => Promise<DecisionMutationResult>;
    readonly onDeclineJoinRequest: (
        item: Extract<DecisionInboxItem, { kind: 'join-request' }>,
    ) => Promise<DecisionMutationResult>;
    readonly onOpenItem: (item: DecisionInboxItem) => void;
    readonly onDismissLater: (item: DecisionInboxItem) => void;
    readonly onRetryAttention: () => void;
}

const FOLD_DELAY_MS = 560;

export function DecisionInbox({
    items,
    dismissedIds,
    isLoading,
    errorSources,
    onApproveJoinRequest,
    onDeclineJoinRequest,
    onOpenItem,
    onDismissLater,
    onRetryAttention,
}: DecisionInboxProps) {
    const [busyId, setBusyId] = useState<string | null>(null);
    const [confirmedMessages, setConfirmedMessages] = useState<Record<string, string>>({});
    const [foldedIds, setFoldedIds] = useState<ReadonlySet<string>>(() => new Set());
    const timersRef = useRef<number[]>([]);

    useEffect(() => {
        return () => {
            timersRef.current.forEach((timerId) => window.clearTimeout(timerId));
            timersRef.current = [];
        };
    }, []);

    const scheduleFold = (itemId: string) => {
        const timerId = window.setTimeout(() => {
            setFoldedIds((prev) => {
                const next = new Set(prev);
                next.add(itemId);
                return next;
            });
        }, FOLD_DELAY_MS);
        timersRef.current.push(timerId);
    };

    const handleJoinDecision = async (
        item: Extract<DecisionInboxItem, { kind: 'join-request' }>,
        action: 'approve' | 'decline',
    ) => {
        if (busyId || confirmedMessages[item.id]) return;
        setBusyId(item.id);
        try {
            const result = action === 'approve'
                ? await onApproveJoinRequest(item)
                : await onDeclineJoinRequest(item);
            if (result.ok) {
                const text = result.confirmedText ?? (action === 'approve' ? 'Approved' : 'Request declined');
                setConfirmedMessages((prev) => ({ ...prev, [item.id]: text }));
                scheduleFold(item.id);
            }
        } finally {
            setBusyId(null);
        }
    };

    const handleLater = (item: DecisionInboxItem) => {
        if (busyId || confirmedMessages[item.id]) return;
        onDismissLater(item);
        setConfirmedMessages((prev) => ({ ...prev, [item.id]: 'Skipped for later' }));
        scheduleFold(item.id);
    };

    const activeRows = items.filter(
        (item) => !dismissedIds.has(item.id) || Boolean(confirmedMessages[item.id]),
    );
    const openCount = items.filter(
        (item) => !dismissedIds.has(item.id) && !confirmedMessages[item.id],
    ).length;

    const countLabel = openCount === 0
        ? (isLoading ? 'Checking…' : 'All clear ✓')
        : `${openCount} open`;

    return (
        <section className="tactile-decision-box" aria-label="Decision Inbox" aria-busy={isLoading}>
            <header className="tactile-di-head">
                <h2>Decision Inbox</h2>
                <span
                    className={`tactile-di-count${openCount === 0 && !isLoading ? ' is-clear' : ''}`}
                    aria-live="polite"
                >
                    {countLabel}
                </span>
            </header>

            {errorSources.length > 0 && (
                <div className="tactile-di-error">
                    <span role="alert">{errorSources.join(', ')} unavailable.</span>
                    <button type="button" className="tactile-btn" onClick={onRetryAttention}>
                        Retry attention
                    </button>
                </div>
            )}

            {activeRows.length > 0 && (
                <ul className="tactile-di-list" role="list">
                    {activeRows.map((item) => {
                        const confirmedText = confirmedMessages[item.id];
                        const isConfirmed = Boolean(confirmedText);
                        const isFolded = foldedIds.has(item.id);
                        const isBusy = busyId === item.id;

                        return (
                            <li
                                key={item.id}
                                className={[
                                    'tactile-di-row',
                                    isConfirmed ? 'is-confirmed' : '',
                                    isFolded ? 'is-folded' : '',
                                ]
                                    .filter(Boolean)
                                    .join(' ')}
                                aria-hidden={isFolded ? true : undefined}
                            >
                                <span
                                    className={`tactile-di-dot tactile-di-dot--${item.tone}`}
                                    aria-hidden="true"
                                />
                                <div className="tactile-di-main">
                                    <div className="tactile-di-title" title={item.title}>
                                        {item.title}
                                    </div>
                                    <div className="tactile-di-sub" title={item.subtitle}>
                                        {item.subtitle}
                                    </div>
                                </div>

                                {isConfirmed ? (
                                    <span className="tactile-di-done" role="status">
                                        <IconCheck size={13} stroke={2.2} aria-hidden="true" />
                                        <span>{confirmedText}</span>
                                    </span>
                                ) : (
                                    <div className="tactile-di-actions">
                                        {item.kind === 'join-request' && (
                                            <>
                                                <button
                                                    type="button"
                                                    className="tactile-btn tactile-btn--sage"
                                                    disabled={Boolean(busyId)}
                                                    aria-label={`Approve ${item.studentName} for ${item.className}`}
                                                    onClick={() => void handleJoinDecision(item, 'approve')}
                                                >
                                                    {isBusy ? 'Saving…' : 'Approve'}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="tactile-btn tactile-btn--ghost"
                                                    disabled={Boolean(busyId)}
                                                    aria-label={`Decline ${item.studentName} for ${item.className}`}
                                                    onClick={() => void handleJoinDecision(item, 'decline')}
                                                >
                                                    Decline
                                                </button>
                                            </>
                                        )}

                                        {item.kind === 'join-summary' && (
                                            <button
                                                type="button"
                                                className="tactile-btn tactile-btn--sage"
                                                aria-label={`Review ${item.title}`}
                                                onClick={() => onOpenItem(item)}
                                            >
                                                Review →
                                            </button>
                                        )}

                                        {item.kind === 'writing' && (
                                            <>
                                                <button
                                                    type="button"
                                                    className="tactile-btn tactile-btn--sage"
                                                    aria-label={`Grade ${item.title}`}
                                                    onClick={() => onOpenItem(item)}
                                                >
                                                    Grade →
                                                </button>
                                                <button
                                                    type="button"
                                                    className="tactile-btn tactile-btn--ghost"
                                                    aria-label={`Defer ${item.title}`}
                                                    onClick={() => handleLater(item)}
                                                >
                                                    Later
                                                </button>
                                            </>
                                        )}

                                        {item.kind === 'homework' && (
                                            <>
                                                <button
                                                    type="button"
                                                    className="tactile-btn"
                                                    aria-label={`Inspect ${item.homeworkTitle}`}
                                                    onClick={() => onOpenItem(item)}
                                                >
                                                    Inspect →
                                                </button>
                                                <button
                                                    type="button"
                                                    className="tactile-btn tactile-btn--ghost"
                                                    aria-label={`Defer ${item.homeworkTitle}`}
                                                    onClick={() => handleLater(item)}
                                                >
                                                    Later
                                                </button>
                                            </>
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            {isLoading && openCount === 0 && activeRows.length === 0 && (
                <div className="tactile-di-empty">
                    <p role="status">Loading attention…</p>
                </div>
            )}

            {!isLoading && errorSources.length === 0 && openCount === 0 && activeRows.every((r) => foldedIds.has(r.id)) && (
                <div className="tactile-di-empty">
                    <p className="tactile-di-empty-title">All caught up</p>
                    <p className="tactile-di-empty-sub">No pending requests, essays, or overdue assignments.</p>
                </div>
            )}
        </section>
    );
}

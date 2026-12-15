/**
 * FanningScheduleDeck — Tactile stacked schedule deck for Teacher Home.
 * Interaction pattern adapted from TavrixUI `@tavrixui/empty-calendar`
 * (MIT License, https://github.com/cavaldos/TavrixUI), repurposed onto
 * LuyenTap Warm-Matte tokens with live schedule occurrences and homework deadlines.
 */

import { IconArrowUp, IconPlus, IconRepeat } from '@tabler/icons-react';
import type { FanScheduleCard, FanScheduleCardAction } from './teacherHomeModel';

export interface FanningScheduleDeckProps {
    readonly cards: readonly FanScheduleCard[];
    readonly activeCardId: string | null;
    readonly scheduleStatus: 'loading' | 'ready' | 'error';
    readonly hasSchedulePayload: boolean;
    readonly onActivateCard: (card: FanScheduleCard) => void;
    readonly onRunAction: (action: FanScheduleCardAction) => void;
    readonly onAddEvent: () => void;
    readonly onRetrySchedule: () => void;
}

export function FanningScheduleDeck({
    cards,
    activeCardId,
    scheduleStatus,
    hasSchedulePayload,
    onActivateCard,
    onRunAction,
    onAddEvent,
    onRetrySchedule,
}: FanningScheduleDeckProps) {
    if (scheduleStatus === 'loading' && !hasSchedulePayload && cards.length === 0) {
        return (
            <section className="tactile-fan-state" aria-label="Upcoming schedule" aria-busy="true">
                <p className="tactile-fan-state-copy" role="status">
                    Loading scheduled events…
                </p>
            </section>
        );
    }

    if (scheduleStatus === 'error' && cards.length === 0) {
        return (
            <section className="tactile-fan-state tactile-fan-state--error" aria-label="Upcoming schedule">
                <p className="tactile-fan-state-copy" role="alert">
                    Your schedule could not be loaded.
                </p>
                <button type="button" className="tactile-btn" onClick={onRetrySchedule}>
                    Retry schedule
                </button>
            </section>
        );
    }

    if (cards.length === 0) {
        return (
            <section className="tactile-fan-state tactile-fan-state--empty" aria-label="Upcoming schedule">
                <div className="tactile-fan-empty-copy">
                    <span className="tactile-eyebrow">Schedule</span>
                    <p className="tactile-fan-empty-title">Nothing scheduled yet.</p>
                </div>
                <button
                    type="button"
                    className="tactile-btn tactile-btn--sage"
                    onClick={onAddEvent}
                >
                    <IconPlus size={13} stroke={2.1} aria-hidden="true" />
                    <span>Add event</span>
                </button>
            </section>
        );
    }

    const activeIndex = activeCardId ? cards.findIndex((card) => card.id === activeCardId) : 0;
    const resolvedFrontIndex = activeIndex >= 0 ? activeIndex : 0;
    const orderedCards = [
        cards[resolvedFrontIndex],
        ...cards.filter((_, index) => index !== resolvedFrontIndex),
    ];

    // Render back cards first in DOM order so visual layering matches z-index naturally.
    const renderOrder = [...orderedCards]
        .map((card, pos) => ({ card, pos }))
        .reverse();

    const nextCard = orderedCards.length > 1 ? orderedCards[1] : null;

    return (
        <section className="tactile-fan-section" aria-label="Upcoming schedule cards">
            <div
                className="tactile-fan-deck"
                data-count={orderedCards.length}
                aria-live="polite"
            >
                {renderOrder.map(({ card, pos }) => {
                    const isFront = pos === 0;
                    return (
                        <article
                            key={card.id}
                            className={`tactile-fan-card${card.isPast ? ' is-past' : ''}`}
                            data-pos={pos}
                            data-tone={card.tone}
                            data-card-id={card.id}
                        >
                            {!isFront && (
                                <button
                                    type="button"
                                    className="tactile-fan-bring-front"
                                    aria-label={`Show ${card.title}`}
                                    onClick={() => onActivateCard(card)}
                                />
                            )}
                            <div className="tactile-fan-top">
                                <span className={`tactile-eyebrow tactile-eyebrow--${card.tone}`}>
                                    {card.eyebrow}
                                </span>
                                <span className={`tactile-fan-meta tactile-fan-meta--${card.tone}`}>
                                    {card.isRecurring && (
                                        <IconRepeat size={12} stroke={1.9} aria-hidden="true" />
                                    )}
                                    <span>{card.metaLabel}</span>
                                </span>
                            </div>

                            <h3 className="tactile-fan-title" title={card.title}>
                                {card.title}
                            </h3>
                            <p className="tactile-fan-sub" title={card.subtitle}>
                                {card.subtitle}
                            </p>

                            <div className="tactile-fan-foot">
                                <div className="tactile-fan-foot-actions">
                                    <button
                                        type="button"
                                        className={
                                            card.primaryAction.kind === 'openClass'
                                                ? 'tactile-btn tactile-btn--sage'
                                                : 'tactile-btn'
                                        }
                                        tabIndex={isFront ? 0 : -1}
                                        aria-label={`${card.primaryAction.label} — ${card.title}`}
                                        onClick={() => onRunAction(card.primaryAction)}
                                    >
                                        {card.primaryAction.label}
                                    </button>
                                    {card.secondaryAction && (
                                        <button
                                            type="button"
                                            className="tactile-link-btn"
                                            tabIndex={isFront ? 0 : -1}
                                            aria-label={`${card.secondaryAction.label} — ${card.title}`}
                                            onClick={() => onRunAction(card.secondaryAction!)}
                                        >
                                            {card.secondaryAction.label}
                                        </button>
                                    )}
                                </div>
                                {isFront && nextCard && (
                                    <button
                                        type="button"
                                        className="tactile-link-btn tactile-fan-cycle-btn"
                                        aria-label={`Next schedule card: ${nextCard.title}`}
                                        onClick={() => onActivateCard(nextCard)}
                                    >
                                        <span>
                                            Next ({resolvedFrontIndex + 1}/{cards.length})
                                        </span>
                                        <IconArrowUp size={12} stroke={2} aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                        </article>
                    );
                })}
            </div>

            {scheduleStatus === 'error' && (
                <div className="tactile-fan-inline-error">
                    <span role="alert">Your schedule could not be loaded.</span>
                    <button type="button" className="tactile-link-btn" onClick={onRetrySchedule}>
                        Retry schedule
                    </button>
                </div>
            )}
        </section>
    );
}

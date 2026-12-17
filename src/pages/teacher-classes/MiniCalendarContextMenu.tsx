import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    IconArrowRight,
    IconCalendarOff,
    IconCalendarPlus,
    IconCalendarTime,
    IconPlus,
    IconRotateClockwise2,
    IconTrash,
} from '@tabler/icons-react';
import { formatTimeRange, formatVietnamDate } from '../../components/teacher-schedule/scheduleUtils';
import type { AttendanceLedgerSession } from '../../types/classAttendance.types';

export interface MiniCalendarContextTarget {
    readonly dateKey: string;
    readonly focusedOccurrenceId: string | null;
    readonly x: number;
    readonly y: number;
    readonly openedByKeyboard: boolean;
    readonly triggerEl: HTMLElement | null;
}

export interface SessionStatusPill {
    readonly label: string;
    readonly tone: string;
}

export interface MiniCalendarContextMenuProps {
    readonly target: MiniCalendarContextTarget | null;
    readonly sessions: AttendanceLedgerSession[];
    readonly selectedOccurrenceId: string | null;
    readonly exBusy: boolean;
    readonly getStatusPills: (session: AttendanceLedgerSession) => SessionStatusPill[];
    readonly onClose: (restoreFocus?: boolean) => void;
    readonly onReschedule: (session: AttendanceLedgerSession) => void;
    readonly onMarkDayOff: (session: AttendanceLedgerSession) => void;
    readonly onRestoreDayOff: (session: AttendanceLedgerSession) => void;
    readonly onScheduleMakeup: (session: AttendanceLedgerSession) => void;
    readonly onCancelAdhoc: (session: AttendanceLedgerSession) => void;
    readonly onAddSessionOnDate: (dateKey: string) => void;
    readonly onOpenInRollCall: (occurrenceId: string) => void;
}

const LONG_PRESS_MS = 380;
const MOVE_CANCEL_PX = 8;
const SUPPRESS_AFTER_HOLD_MS = 600;

function supportsCssAnchorPositioning(): boolean {
    return (
        typeof CSS !== 'undefined'
        && typeof CSS.supports === 'function'
        && CSS.supports('position-area', 'block-end')
    );
}

function supportsNativeFocusgroup(): boolean {
    return typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
}

function getEnabledMenuButtons(container: HTMLElement | null): HTMLButtonElement[] {
    if (!container) return [];
    return Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(
        (btn) => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
    );
}

export function useCalendarContextGestures(params: {
    readonly disabled: boolean;
    readonly onOpen: (target: MiniCalendarContextTarget) => void;
}) {
    const { disabled, onOpen } = params;
    const holdTimerRef = useRef<number | null>(null);
    const holdStartRef = useRef<{ x: number; y: number } | null>(null);
    const longPressOpenedAtRef = useRef<number>(0);

    const clearHoldTimer = useCallback(() => {
        if (holdTimerRef.current !== null) {
            window.clearTimeout(holdTimerRef.current);
            holdTimerRef.current = null;
        }
        holdStartRef.current = null;
    }, []);

    useEffect(() => clearHoldTimer, [clearHoldTimer]);

    const shouldSuppressClick = useCallback(
        () => Date.now() - longPressOpenedAtRef.current < SUPPRESS_AFTER_HOLD_MS,
        [],
    );

    const bindTarget = useCallback(
        (dateKey: string, focusedOccurrenceId: string | null = null) => {
            if (disabled) return {};

            return {
                onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
                    event.preventDefault();
                    clearHoldTimer();
                    if (Date.now() - longPressOpenedAtRef.current < SUPPRESS_AFTER_HOLD_MS) {
                        return;
                    }
                    const triggerEl = event.currentTarget;
                    const openedByKeyboard = event.clientX === 0 && event.clientY === 0;
                    let x = event.clientX;
                    let y = event.clientY;
                    if (openedByKeyboard) {
                        const rect = triggerEl.getBoundingClientRect();
                        x = Math.round(rect.left + rect.width / 2);
                        y = Math.round(rect.bottom);
                    }
                    onOpen({ dateKey, focusedOccurrenceId, x, y, openedByKeyboard, triggerEl });
                },
                onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
                    const isRightMouse = event.button === 2;
                    const isTouchHold =
                        (event.pointerType === 'touch' || event.pointerType === 'pen') && event.isPrimary;
                    if (!isRightMouse && !isTouchHold) return;

                    clearHoldTimer();
                    const triggerEl = event.currentTarget;
                    const startX = event.clientX;
                    const startY = event.clientY;
                    holdStartRef.current = { x: startX, y: startY };

                    holdTimerRef.current = window.setTimeout(() => {
                        holdTimerRef.current = null;
                        holdStartRef.current = null;
                        longPressOpenedAtRef.current = Date.now();
                        onOpen({
                            dateKey,
                            focusedOccurrenceId,
                            x: startX,
                            y: startY,
                            openedByKeyboard: false,
                            triggerEl,
                        });
                    }, LONG_PRESS_MS);
                },
                onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
                    const start = holdStartRef.current;
                    if (!start) return;
                    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_CANCEL_PX) {
                        clearHoldTimer();
                    }
                },
                onPointerUp: clearHoldTimer,
                onPointerCancel: clearHoldTimer,
            };
        },
        [clearHoldTimer, disabled, onOpen],
    );

    return { bindTarget, shouldSuppressClick, clearHoldTimer };
}

function useContextMenuPopoverLifecycle(params: {
    readonly target: MiniCalendarContextTarget | null;
    readonly sessions: AttendanceLedgerSession[];
    readonly anchorRef: React.RefObject<HTMLSpanElement | null>;
    readonly popoverRef: React.RefObject<HTMLDivElement | null>;
    readonly menuRef: React.RefObject<HTMLDivElement | null>;
    readonly onClose: (restoreFocus?: boolean) => void;
}) {
    const { target, sessions, anchorRef, popoverRef, menuRef, onClose } = params;
    const [fallbackPos, setFallbackPos] = useState<{ top: number; left: number } | null>(null);

    useLayoutEffect(() => {
        if (!target) {
            setFallbackPos(null);
            return undefined;
        }
        const pop = popoverRef.current as
            | (HTMLDivElement & { showPopover?: (opts?: { source?: HTMLElement }) => void; hidePopover?: () => void })
            | null;
        if (!pop) return undefined;

        try {
            if (typeof pop.showPopover === 'function') {
                if (anchorRef.current) {
                    try {
                        pop.showPopover({ source: anchorRef.current });
                    } catch {
                        pop.showPopover();
                    }
                } else {
                    pop.showPopover();
                }
            }
        } catch {
            // Guard for JSDOM or browsers where popover is already open/unsupported
        }

        const updateFallbackPos = () => {
            if (supportsCssAnchorPositioning()) {
                setFallbackPos(null);
                return;
            }
            const rect = pop.getBoundingClientRect();
            const vw = window.innerWidth || 1200;
            const vh = window.innerHeight || 800;
            const popW = rect.width || Math.min(256, vw - 24);
            const popH = rect.height || 210;
            const left = target.x + popW <= vw - 12 ? Math.max(12, target.x) : Math.max(12, target.x - popW);
            const top = target.y + popH <= vh - 12 ? Math.max(12, target.y) : Math.max(12, target.y - popH);
            setFallbackPos({
                top: Math.min(top, Math.max(12, vh - popH - 12)),
                left: Math.min(left, Math.max(12, vw - popW - 12)),
            });
        };

        updateFallbackPos();
        const useJsFallback = !supportsCssAnchorPositioning();
        if (useJsFallback) {
            window.addEventListener('resize', updateFallbackPos);
            window.addEventListener('scroll', updateFallbackPos, true);
        }

        const rafId = window.requestAnimationFrame(() => {
            getEnabledMenuButtons(menuRef.current)[0]?.focus({ preventScroll: true });
        });

        return () => {
            window.cancelAnimationFrame(rafId);
            if (useJsFallback) {
                window.removeEventListener('resize', updateFallbackPos);
                window.removeEventListener('scroll', updateFallbackPos, true);
            }
            try {
                if (typeof pop.hidePopover === 'function') {
                    pop.hidePopover();
                }
            } catch {
                // Ignore if already closed
            }
        };
    }, [anchorRef, menuRef, popoverRef, target]);

    // Unsupported-browser focusgroup fallback (role="menu"/"menuitem" + Arrow/Home/End) + Tab exit
    useEffect(() => {
        if (!target) return undefined;
        const group = menuRef.current;
        if (!group) return undefined;

        const nativeFocusgroup = supportsNativeFocusgroup();
        if (!nativeFocusgroup) {
            group.setAttribute('role', 'menu');
            group.querySelectorAll<HTMLButtonElement>('button:not([role])').forEach((btn) => {
                btn.setAttribute('role', 'menuitem');
            });
        }

        const handleGroupKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Tab') {
                onClose(false);
                return;
            }
            if (nativeFocusgroup) return;
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = getEnabledMenuButtons(group);
            if (items.length === 0) return;
            const current = items.indexOf(document.activeElement as HTMLButtonElement);
            let nextIndex = 0;
            if (event.key === 'End') {
                nextIndex = items.length - 1;
            } else if (event.key !== 'Home') {
                nextIndex = current < 0
                    ? (event.key === 'ArrowUp' ? items.length - 1 : 0)
                    : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
            }
            event.preventDefault();
            event.stopPropagation();
            items[nextIndex].focus({ preventScroll: true });
        };

        group.addEventListener('keydown', handleGroupKeyDown, true);
        return () => group.removeEventListener('keydown', handleGroupKeyDown, true);
    }, [menuRef, onClose, sessions, target]);

    // Capture-phase Escape, outside pointerdown, and window blur dismiss
    useEffect(() => {
        if (!target) return undefined;

        const handleKeyDownCapture = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onClose(true);
        };

        const handlePointerDownOutside = (event: PointerEvent) => {
            const node = event.target as Node | null;
            if (!node || popoverRef.current?.contains(node)) return;
            onClose(false);
        };

        const handleWindowBlur = () => onClose(false);

        window.addEventListener('keydown', handleKeyDownCapture, true);
        window.addEventListener('pointerdown', handlePointerDownOutside, true);
        window.addEventListener('blur', handleWindowBlur);
        return () => {
            window.removeEventListener('keydown', handleKeyDownCapture, true);
            window.removeEventListener('pointerdown', handlePointerDownOutside, true);
            window.removeEventListener('blur', handleWindowBlur);
        };
    }, [onClose, popoverRef, target]);

    return fallbackPos;
}

function SessionActionItems({
    session,
    selectedOccurrenceId,
    exBusy,
    onReschedule,
    onMarkDayOff,
    onRestoreDayOff,
    onScheduleMakeup,
    onCancelAdhoc,
    onOpenInRollCall,
}: {
    readonly session: AttendanceLedgerSession;
    readonly selectedOccurrenceId: string | null;
    readonly exBusy: boolean;
    readonly onReschedule: (session: AttendanceLedgerSession) => void;
    readonly onMarkDayOff: (session: AttendanceLedgerSession) => void;
    readonly onRestoreDayOff: (session: AttendanceLedgerSession) => void;
    readonly onScheduleMakeup: (session: AttendanceLedgerSession) => void;
    readonly onCancelAdhoc: (session: AttendanceLedgerSession) => void;
    readonly onOpenInRollCall: (occurrenceId: string) => void;
}) {
    const isOff = Boolean(session.canceled || session.exceptionKind === 'off');
    const isCurrent = session.occurrenceId === selectedOccurrenceId;

    if (isOff) {
        return (
            <>
                <button
                    type="button"
                    className="csa-week-popover__btn"
                    disabled={exBusy}
                    onClick={() => onRestoreDayOff(session)}
                >
                    <IconRotateClockwise2 size={15} stroke={1.85} aria-hidden="true" />
                    <span>Restore Day off</span>
                </button>
                <button
                    type="button"
                    className="csa-week-popover__btn"
                    disabled={exBusy}
                    onClick={() => onScheduleMakeup(session)}
                >
                    <IconCalendarPlus size={15} stroke={1.85} aria-hidden="true" />
                    <span>Schedule Make-up…</span>
                </button>
            </>
        );
    }

    return (
        <>
            <button
                type="button"
                className="csa-week-popover__btn"
                onClick={() => onReschedule(session)}
            >
                <IconCalendarTime size={15} stroke={1.85} aria-hidden="true" />
                <span>Reschedule…</span>
            </button>
            {session.occurrenceKind === 'regular' ? (
                <button
                    type="button"
                    className="csa-week-popover__btn"
                    onClick={() => onMarkDayOff(session)}
                >
                    <IconCalendarOff size={15} stroke={1.85} aria-hidden="true" />
                    <span>Mark Day off…</span>
                </button>
            ) : (
                <button
                    type="button"
                    className="csa-week-popover__btn is-danger"
                    onClick={() => onCancelAdhoc(session)}
                >
                    <IconTrash size={15} stroke={1.85} aria-hidden="true" />
                    <span>Cancel session…</span>
                </button>
            )}
            {!isCurrent && (
                <button
                    type="button"
                    className="csa-week-popover__btn is-accent"
                    onClick={() => onOpenInRollCall(session.occurrenceId)}
                >
                    <IconArrowRight size={15} stroke={1.9} aria-hidden="true" />
                    <span>Open in Roll-call</span>
                </button>
            )}
        </>
    );
}

export const MiniCalendarContextMenu: React.FC<MiniCalendarContextMenuProps> = ({
    target,
    sessions,
    selectedOccurrenceId,
    exBusy,
    getStatusPills,
    onClose,
    onReschedule,
    onMarkDayOff,
    onRestoreDayOff,
    onScheduleMakeup,
    onCancelAdhoc,
    onAddSessionOnDate,
    onOpenInRollCall,
}) => {
    const rawId = useId();
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/gu, '');
    const popoverId = `csa-cal-ctx-${safeId}`;
    const anchorName = `--csa-cal-ctx-${safeId}`;

    const anchorRef = useRef<HTMLSpanElement | null>(null);
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    const fallbackPos = useContextMenuPopoverLifecycle({
        target,
        sessions,
        anchorRef,
        popoverRef,
        menuRef,
        onClose,
    });

    const handleMenuPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        if (!window.matchMedia('(hover: hover)').matches) return;
        const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
        if (!btn || btn.disabled || !menuRef.current?.contains(btn)) return;
        if (document.activeElement !== btn) {
            btn.focus({ preventScroll: true });
        }
    }, []);

    const anchorStyle = useMemo<React.CSSProperties>(() => {
        if (!target) return {};
        return {
            left: `${target.x}px`,
            top: `${target.y}px`,
            anchorName,
        } as React.CSSProperties;
    }, [anchorName, target]);

    const popoverStyle = useMemo<React.CSSProperties>(() => {
        const base = { positionAnchor: anchorName } as React.CSSProperties;
        if (fallbackPos) {
            return { ...base, top: `${fallbackPos.top}px`, left: `${fallbackPos.left}px` };
        }
        return base;
    }, [anchorName, fallbackPos]);

    if (!target) return null;

    const formattedDate = formatVietnamDate(target.dateKey, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
    });
    const singleSession = sessions.length === 1 ? sessions[0] : null;
    const isMultiSession = sessions.length >= 2;
    const menuAriaLabel = `Schedule actions for ${formattedDate}`;

    return (
        <>
            <span
                ref={anchorRef}
                className="csa-ctx-anchor"
                style={anchorStyle}
                aria-hidden="true"
            />
            <div
                ref={popoverRef}
                id={popoverId}
                {...({ popover: 'manual' } as Record<string, string>)}
                className="csa-week-popover csa-cal-ctx-popover"
                style={popoverStyle}
                data-testid="csa-cal-context-menu"
                onContextMenu={(event) => event.preventDefault()}
            >
                <div className="csa-week-popover__plate">
                    <div className="csa-week-popover__head">
                        <div className="csa-week-popover__summary tc-tabular">
                            {singleSession ? (
                                <>
                                    {formattedDate} ·{' '}
                                    {formatTimeRange(
                                        singleSession.startMinute,
                                        singleSession.durationMinutes,
                                    )}
                                </>
                            ) : (
                                formattedDate
                            )}
                        </div>
                        <div className="csa-pill-row">
                            {singleSession ? (
                                getStatusPills(singleSession).map((pill) => (
                                    <span key={pill.label} className={`csa-tag ${pill.tone}`}>
                                        {pill.label}
                                    </span>
                                ))
                            ) : isMultiSession ? (
                                <span className="csa-tag is-regular">
                                    {sessions.length} sessions
                                </span>
                            ) : (
                                <span className="csa-tag is-neutral">No sessions</span>
                            )}
                        </div>
                        {singleSession?.exceptionReason && (
                            <span className="csa-week-popover__reason">
                                {singleSession.exceptionReason}
                            </span>
                        )}
                    </div>

                    <div
                        ref={menuRef}
                        {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
                        aria-label={menuAriaLabel}
                        className="csa-week-popover__actions csa-cal-ctx-menu"
                        onPointerMove={handleMenuPointerMove}
                    >
                        {singleSession && (
                            <>
                                <SessionActionItems
                                    session={singleSession}
                                    selectedOccurrenceId={selectedOccurrenceId}
                                    exBusy={exBusy}
                                    onReschedule={onReschedule}
                                    onMarkDayOff={onMarkDayOff}
                                    onRestoreDayOff={onRestoreDayOff}
                                    onScheduleMakeup={onScheduleMakeup}
                                    onCancelAdhoc={onCancelAdhoc}
                                    onOpenInRollCall={onOpenInRollCall}
                                />
                                <hr aria-hidden="true" className="csa-ctx-sep" />
                            </>
                        )}

                        {isMultiSession && (
                            <>
                                {sessions.map((session, idx) => {
                                    const timeLabel = formatTimeRange(
                                        session.startMinute,
                                        session.durationMinutes,
                                    );
                                    const pills = getStatusPills(session);
                                    return (
                                        <React.Fragment key={session.occurrenceId}>
                                            {idx > 0 && (
                                                <hr aria-hidden="true" className="csa-ctx-sep" />
                                            )}
                                            <div
                                                role="group"
                                                aria-label={`${timeLabel} ${pills[0]?.label ?? 'Session'}`}
                                                className="csa-ctx-group"
                                            >
                                                <div className="csa-ctx-group__head" aria-hidden="true">
                                                    <span className="tc-tabular">{timeLabel}</span>
                                                    {pills.map((pill) => (
                                                        <span
                                                            key={pill.label}
                                                            className={`csa-tag ${pill.tone}`}
                                                        >
                                                            {pill.label}
                                                        </span>
                                                    ))}
                                                </div>
                                                <SessionActionItems
                                                    session={session}
                                                    selectedOccurrenceId={selectedOccurrenceId}
                                                    exBusy={exBusy}
                                                    onReschedule={onReschedule}
                                                    onMarkDayOff={onMarkDayOff}
                                                    onRestoreDayOff={onRestoreDayOff}
                                                    onScheduleMakeup={onScheduleMakeup}
                                                    onCancelAdhoc={onCancelAdhoc}
                                                    onOpenInRollCall={onOpenInRollCall}
                                                />
                                            </div>
                                        </React.Fragment>
                                    );
                                })}
                                <hr aria-hidden="true" className="csa-ctx-sep" />
                            </>
                        )}

                        <button
                            type="button"
                            className="csa-week-popover__btn"
                            onClick={() => onAddSessionOnDate(target.dateKey)}
                        >
                            <IconPlus size={15} stroke={1.9} aria-hidden="true" />
                            <span>Add session on this date…</span>
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
};

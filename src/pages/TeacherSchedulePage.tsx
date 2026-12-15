import { useEffect, useMemo, useState } from 'react';
import {
    IconChevronLeft,
    IconChevronRight,
    IconLock,
    IconPlus,
    IconRepeat,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    TeacherStateBlock,
    WorkspaceLedgerLayout,
    type TeacherBreadcrumbItem,
} from '../components/teacher-ui';
import {
    addVietnamDays,
    fetchTeacherSchedule,
    type TeacherScheduleEvent,
    type TeacherScheduleOccurrence,
} from '../services/teacherSchedule.service';
import { ScheduleEventModal } from '../components/teacher-schedule/ScheduleEventModal';
import {
    WEEKDAY_OPTIONS,
    buildVietnamMonthGrid,
    formatMinute,
    formatMonthHeading,
    formatRecurrenceSummary,
    formatTimeRange,
    formatVietnamDate,
    formatWeekRangeHeading,
    getFirstOfVietnamMonth,
    getMondayOfVietnamWeek,
    getTargetLabel,
    getTodayVietnamKey,
    getVietnamWeekDays,
    isOccurrencePast,
    shiftVietnamMonth,
    type TeacherSchedulePayloadWithTargets,
} from '../components/teacher-schedule/scheduleUtils';
import '../styles/teacher-workspace.css';
import './TeacherSchedulePage.css';

const BREADCRUMBS: readonly TeacherBreadcrumbItem[] = [
    { label: 'Home', route: 'TEACHER_HOME' },
    { label: 'Schedule' },
];

type ScheduleView = 'week' | 'month';
type ModalState =
    | { readonly kind: 'closed' }
    | { readonly kind: 'create'; readonly date: string }
    | { readonly kind: 'edit'; readonly occurrence: TeacherScheduleOccurrence };

export default function TeacherSchedulePage() {
    const { user } = useAuth();
    return <TeacherScheduleContent key={user?.uid ?? 'signed-out'} />;
}

function TeacherScheduleContent() {
    const { user } = useAuth();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherSchedule);

    const nowMs = Date.now();
    const todayKey = getTodayVietnamKey(nowMs);

    const [payload, setPayload] = useState<TeacherSchedulePayloadWithTargets | null>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() => (user?.uid ? 'loading' : 'ready'));
    const [requestSeq, setRequestSeq] = useState(0);

    const [view, setView] = useState<ScheduleView>('week');
    const [weekStart, setWeekStart] = useState<string>(() => getMondayOfVietnamWeek(todayKey));
    const [monthAnchor, setMonthAnchor] = useState<string>(() => getFirstOfVietnamMonth(todayKey));
    const [selectedDay, setSelectedDay] = useState<string>(() => todayKey);
    const [modalState, setModalState] = useState<ModalState>({ kind: 'closed' });

    useEffect(() => {
        let current = true;
        if (!user?.uid) {
            setPayload(null);
            setStatus('ready');
            return () => {
                current = false;
            };
        }
        setStatus('loading');
        void fetchTeacherSchedule()
            .then((nextPayload) => {
                if (current) {
                    setPayload(nextPayload as TeacherSchedulePayloadWithTargets);
                    setStatus('ready');
                }
            })
            .catch(() => {
                if (current) {
                    setPayload(null);
                    setStatus('error');
                }
            });
        return () => {
            current = false;
        };
    }, [user?.uid, requestSeq]);

    const eventsById = useMemo(() => {
        const map = new Map<string, TeacherScheduleEvent>();
        for (const ev of payload?.events ?? []) {
            map.set(ev.eventId, ev);
        }
        return map;
    }, [payload?.events]);

    const occurrences = useMemo(
        () => (payload?.occurrences ?? []) as TeacherScheduleOccurrence[],
        [payload?.occurrences],
    );

    const occurrencesByDay = useMemo(() => {
        const map = new Map<string, TeacherScheduleOccurrence[]>();
        for (const item of occurrences) {
            const list = map.get(item.localDate) ?? [];
            list.push(item);
            map.set(item.localDate, list);
        }
        map.forEach((list) => list.sort((a, b) => a.startMinute - b.startMinute));
        return map;
    }, [occurrences]);

    const weekDays = useMemo(() => getVietnamWeekDays(weekStart), [weekStart]);
    const monthCells = useMemo(() => buildVietnamMonthGrid(monthAnchor, todayKey), [monthAnchor, todayKey]);

    const recurringSeries = useMemo(() => {
        const activeEvents = (payload?.events ?? []).filter(
            (ev) => !ev.canceled && ev.recurrence && ev.recurrence.frequency !== 'none',
        );
        return activeEvents
            .map((ev) => {
                const seriesOccurrences = occurrences
                    .filter((occ) => occ.eventId === ev.eventId)
                    .sort((a, b) => a.startAtMs - b.startAtMs);
                const upcoming = seriesOccurrences.filter((occ) => !isOccurrencePast(occ, nowMs));
                const past = seriesOccurrences.filter((occ) => isOccurrencePast(occ, nowMs));
                const targetOccurrence = upcoming[0] ?? past[past.length - 1] ?? null;
                return {
                    event: ev,
                    upcomingCount: upcoming.length,
                    pastCount: past.length,
                    targetOccurrence,
                };
            })
            .filter((entry) => entry.targetOccurrence !== null);
    }, [payload?.events, occurrences, nowMs]);

    const selectedDayOccurrences = occurrencesByDay.get(selectedDay) ?? [];

    const handleSwitchView = (nextView: ScheduleView) => {
        if (nextView === view) return;
        trackAction('changeScheduleView', { view: nextView });
        if (nextView === 'month') {
            const anchorSource = weekDays.includes(selectedDay) ? selectedDay : weekStart;
            setMonthAnchor(getFirstOfVietnamMonth(anchorSource));
        } else {
            setWeekStart(getMondayOfVietnamWeek(selectedDay));
        }
        setView(nextView);
    };

    const handleStepPeriod = (direction: -1 | 1) => {
        trackAction('navigateSchedulePeriod', { direction: direction < 0 ? 'previous' : 'next', view });
        if (view === 'week') {
            const nextWeekStart = addVietnamDays(weekStart, direction * 7);
            setWeekStart(nextWeekStart);
            setSelectedDay(nextWeekStart);
        } else {
            const nextMonthAnchor = shiftVietnamMonth(monthAnchor, direction);
            setMonthAnchor(nextMonthAnchor);
            setSelectedDay(nextMonthAnchor);
        }
    };

    const handleJumpToday = () => {
        trackAction('navigateSchedulePeriod', { direction: 'today', view });
        setWeekStart(getMondayOfVietnamWeek(todayKey));
        setMonthAnchor(getFirstOfVietnamMonth(todayKey));
        setSelectedDay(todayKey);
    };

    const openCreateModal = (date: string) => {
        trackAction('addScheduleEvent', { date, view });
        setSelectedDay(date);
        setModalState({ kind: 'create', date });
    };

    const openEditModal = (occurrence: TeacherScheduleOccurrence) => {
        trackAction('openScheduleEvent', {
            eventId: occurrence.eventId,
            occurrenceId: occurrence.occurrenceId,
            view,
        });
        setSelectedDay(occurrence.localDate);
        setModalState({ kind: 'edit', occurrence });
    };

    const activeEditEvent =
        modalState.kind === 'edit' ? (eventsById.get(modalState.occurrence.eventId) ?? null) : null;

    const periodHeading =
        view === 'week' ? formatWeekRangeHeading(weekStart) : formatMonthHeading(monthAnchor);

    const toolbar = (
        <div className="teacher-schedule-toolbar">
            <div className="teacher-schedule-toolbar__nav">
                <button
                    type="button"
                    className="teacher-schedule-btn"
                    onClick={handleJumpToday}
                >
                    Today
                </button>
                <div className="teacher-schedule-stepper" role="group" aria-label="Period navigation">
                    <button
                        type="button"
                        className="teacher-schedule-icon-btn"
                        aria-label={view === 'week' ? 'Previous week' : 'Previous month'}
                        onClick={() => handleStepPeriod(-1)}
                    >
                        <IconChevronLeft size={17} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className="teacher-schedule-icon-btn"
                        aria-label={view === 'week' ? 'Next week' : 'Next month'}
                        onClick={() => handleStepPeriod(1)}
                    >
                        <IconChevronRight size={17} aria-hidden="true" />
                    </button>
                </div>
                <h2 className="teacher-schedule-period-heading">{periodHeading}</h2>
                <span className="teacher-schedule-tz-pill">Vietnam (GMT+7)</span>
            </div>

            <div className="teacher-schedule-toolbar__actions">
                <div className="teacher-schedule-view-toggle" role="group" aria-label="Calendar view">
                    <button
                        type="button"
                        aria-pressed={view === 'week'}
                        onClick={() => handleSwitchView('week')}
                    >
                        Week
                    </button>
                    <button
                        type="button"
                        aria-pressed={view === 'month'}
                        onClick={() => handleSwitchView('month')}
                    >
                        Month
                    </button>
                </div>
                <button
                    type="button"
                    className="teacher-schedule-btn is-primary"
                    onClick={() => openCreateModal(selectedDay)}
                >
                    <IconPlus size={16} aria-hidden="true" />
                    <span>Add event</span>
                </button>
            </div>
        </div>
    );

    return (
        <WorkspaceLedgerLayout
            route="TEACHER_SCHEDULE"
            pageTitle="Teaching schedule"
            documentTitle="Schedule"
            dateLabel={formatVietnamDate(todayKey, { weekday: 'long', day: 'numeric', month: 'long' })}
            breadcrumbs={BREADCRUMBS}
            skipHref="#teacher-schedule-main"
            skipLabel="Skip to schedule"
            viewportClassName="teacher-schedule"
            mainId="teacher-schedule-main"
            mainClassName="teacher-schedule-main"
            toolbar={toolbar}
            onWorkspaceAction={trackAction}
        >
            <div className="teacher-schedule-body" aria-busy={status === 'loading'}>
                {status === 'loading' && !payload && (
                    <div className="teacher-schedule-state-wrap">
                        <TeacherStateBlock variant="loading" title="Loading your schedule…" />
                    </div>
                )}

                {status === 'error' && (
                    <div className="teacher-schedule-state-wrap">
                        <TeacherStateBlock
                            variant="error"
                            title="Your schedule could not be loaded."
                            actionLabel="Try again"
                            onAction={() => {
                                trackAction('retrySchedule');
                                setRequestSeq((n) => n + 1);
                            }}
                        />
                    </div>
                )}

                {status === 'ready' && view === 'week' && (
                    <div className="teacher-schedule-week-grid" role="region" aria-label={`Week of ${periodHeading}`}>
                        {weekDays.map((dayKey) => {
                            const dayItems = occurrencesByDay.get(dayKey) ?? [];
                            const isToday = dayKey === todayKey;
                            const isSelected = dayKey === selectedDay;
                            const fullDayLabel = formatVietnamDate(dayKey, {
                                weekday: 'long',
                                month: 'long',
                                day: 'numeric',
                            });

                            return (
                                <section
                                    key={dayKey}
                                    className={[
                                        'teacher-schedule-day',
                                        isToday ? 'is-today' : '',
                                        isSelected ? 'is-selected' : '',
                                    ].filter(Boolean).join(' ')}
                                >
                                    <header className="teacher-schedule-day__header">
                                        <button
                                            type="button"
                                            className="teacher-schedule-day__select"
                                            aria-pressed={isSelected}
                                            aria-current={isToday ? 'date' : undefined}
                                            aria-label={`Select ${fullDayLabel}`}
                                            onClick={() => {
                                                trackAction('selectScheduleDay', { date: dayKey, view: 'week' });
                                                setSelectedDay(dayKey);
                                            }}
                                        >
                                            <span className="teacher-schedule-day__weekday">
                                                {formatVietnamDate(dayKey, { weekday: 'short' })}
                                            </span>
                                            <strong className="teacher-schedule-day__num">
                                                {Number.parseInt(dayKey.slice(8, 10), 10)}
                                            </strong>
                                            {isToday && <span className="teacher-schedule-day__today">Today</span>}
                                        </button>
                                        <button
                                            type="button"
                                            className="teacher-schedule-day__add"
                                            aria-label={`Add event on ${fullDayLabel}`}
                                            onClick={() => openCreateModal(dayKey)}
                                        >
                                            <IconPlus size={14} aria-hidden="true" />
                                        </button>
                                    </header>
                                    <div className="teacher-schedule-day__items">
                                        {dayItems.length === 0 ? (
                                            <p className="teacher-schedule-day__empty">No events</p>
                                        ) : (
                                            dayItems.map((item) => {
                                                const parentEvent = eventsById.get(item.eventId);
                                                const recurring = Boolean(
                                                    parentEvent && parentEvent.recurrence.frequency !== 'none',
                                                );
                                                const past = isOccurrencePast(item, nowMs);
                                                return (
                                                    <button
                                                        type="button"
                                                        key={item.occurrenceId}
                                                        className={`teacher-schedule-event${past ? ' is-past' : ''}`}
                                                        onClick={() => openEditModal(item)}
                                                    >
                                                        <span className="teacher-schedule-event__top">
                                                            <strong>{formatTimeRange(item.startMinute, item.durationMinutes)}</strong>
                                                            {recurring && (
                                                                <IconRepeat
                                                                    size={13}
                                                                    aria-hidden="true"
                                                                    className="teacher-schedule-event__icon"
                                                                />
                                                            )}
                                                        </span>
                                                        <span className="teacher-schedule-event__title" title={item.title}>
                                                            {item.title}
                                                        </span>
                                                        <span className="teacher-schedule-event__bottom">
                                                            <small>{getTargetLabel(item.target)}</small>
                                                            {past && (
                                                                <span className="teacher-schedule-past-pill">
                                                                    <IconLock size={11} aria-hidden="true" /> Past
                                                                </span>
                                                            )}
                                                        </span>
                                                    </button>
                                                );
                                            })
                                        )}
                                    </div>
                                </section>
                            );
                        })}
                    </div>
                )}

                {status === 'ready' && view === 'month' && (
                    <div className="teacher-schedule-month-wrap">
                        <div className="teacher-schedule-month-weekdays" aria-hidden="true">
                            {WEEKDAY_OPTIONS.map((day) => (
                                <span key={day.value}>{day.short}</span>
                            ))}
                        </div>
                        <div
                            className="teacher-schedule-month-grid"
                            role="region"
                            aria-label={periodHeading}
                        >
                            {monthCells.map((cell) => {
                                const dayItems = occurrencesByDay.get(cell.dayKey) ?? [];
                                const isSelected = cell.dayKey === selectedDay;
                                const fullDayLabel = formatVietnamDate(cell.dayKey, {
                                    weekday: 'long',
                                    month: 'long',
                                    day: 'numeric',
                                });
                                const visibleChips = dayItems.slice(0, 3);
                                const overflowCount = Math.max(0, dayItems.length - visibleChips.length);

                                return (
                                    <div
                                        key={cell.dayKey}
                                        className={[
                                            'teacher-schedule-month-cell',
                                            !cell.isCurrentMonth ? 'is-outside-month' : '',
                                            cell.isToday ? 'is-today' : '',
                                            isSelected ? 'is-selected' : '',
                                        ].filter(Boolean).join(' ')}
                                    >
                                        <button
                                            type="button"
                                            className="teacher-schedule-month-cell__day-btn"
                                            aria-pressed={isSelected}
                                            aria-current={cell.isToday ? 'date' : undefined}
                                            aria-label={`${fullDayLabel}${dayItems.length > 0 ? `, ${dayItems.length} ${dayItems.length === 1 ? 'event' : 'events'}` : ''}`}
                                            onClick={() => {
                                                trackAction('selectScheduleDay', { date: cell.dayKey, view: 'month' });
                                                setSelectedDay(cell.dayKey);
                                            }}
                                        >
                                            <span>{cell.dayNumber}</span>
                                            {cell.isToday && <small>Today</small>}
                                        </button>
                                        <div className="teacher-schedule-month-cell__events">
                                            {visibleChips.map((item) => {
                                                const past = isOccurrencePast(item, nowMs);
                                                return (
                                                    <button
                                                        type="button"
                                                        key={item.occurrenceId}
                                                        className={`teacher-schedule-month-chip${past ? ' is-past' : ''}`}
                                                        title={`${formatTimeRange(item.startMinute, item.durationMinutes)} ${item.title} (${getTargetLabel(item.target)})`}
                                                        onClick={() => openEditModal(item)}
                                                    >
                                                        <strong>{formatMinute(item.startMinute)}</strong>
                                                        <span>{item.title}</span>
                                                    </button>
                                                );
                                            })}
                                            {overflowCount > 0 && (
                                                <button
                                                    type="button"
                                                    className="teacher-schedule-month-more"
                                                    onClick={() => {
                                                        trackAction('selectScheduleDay', { date: cell.dayKey, view: 'month' });
                                                        setSelectedDay(cell.dayKey);
                                                    }}
                                                >
                                                    +{overflowCount} more
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <section className="teacher-schedule-day-agenda" aria-label="Selected day agenda">
                            <div className="teacher-schedule-day-agenda__header">
                                <div>
                                    <h3>
                                        {formatVietnamDate(selectedDay, {
                                            weekday: 'long',
                                            month: 'long',
                                            day: 'numeric',
                                            year: 'numeric',
                                        })}
                                    </h3>
                                    <span className="teacher-schedule-day-agenda__count">
                                        {selectedDayOccurrences.length}{' '}
                                        {selectedDayOccurrences.length === 1 ? 'event' : 'events'}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="teacher-schedule-btn"
                                    onClick={() => openCreateModal(selectedDay)}
                                >
                                    <IconPlus size={15} aria-hidden="true" />
                                    <span>Add on {formatVietnamDate(selectedDay, { month: 'short', day: 'numeric' })}</span>
                                </button>
                            </div>
                            {selectedDayOccurrences.length === 0 ? (
                                <p className="teacher-schedule-day__empty">Nothing scheduled for this day.</p>
                            ) : (
                                <div className="teacher-schedule-day-agenda__list">
                                    {selectedDayOccurrences.map((item) => {
                                        const parentEvent = eventsById.get(item.eventId);
                                        const recurring = Boolean(
                                            parentEvent && parentEvent.recurrence.frequency !== 'none',
                                        );
                                        const past = isOccurrencePast(item, nowMs);
                                        return (
                                            <button
                                                type="button"
                                                key={item.occurrenceId}
                                                className={`teacher-schedule-agenda-row${past ? ' is-past' : ''}`}
                                                onClick={() => openEditModal(item)}
                                            >
                                                <strong>{formatTimeRange(item.startMinute, item.durationMinutes)}</strong>
                                                <span className="teacher-schedule-agenda-row__title">{item.title}</span>
                                                <span className="teacher-schedule-agenda-row__meta">
                                                    {recurring && <IconRepeat size={13} aria-hidden="true" />}
                                                    {past && (
                                                        <span className="teacher-schedule-past-pill">
                                                            <IconLock size={11} aria-hidden="true" /> Past
                                                        </span>
                                                    )}
                                                    <small>{getTargetLabel(item.target)}</small>
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </div>
                )}

                {status === 'ready' && recurringSeries.length > 0 && (
                    <section className="teacher-schedule-series" aria-label="Recurring series">
                        <header className="teacher-schedule-series__header">
                            <h3>
                                <IconRepeat size={16} aria-hidden="true" />
                                <span>Recurring series</span>
                            </h3>
                            <span>{recurringSeries.length} active</span>
                        </header>
                        <ul className="teacher-schedule-series__list" role="list">
                            {recurringSeries.map(({ event: ev, upcomingCount, pastCount, targetOccurrence }) => (
                                <li key={ev.eventId} className="teacher-schedule-series__row">
                                    <div className="teacher-schedule-series__info">
                                        <strong>{ev.title}</strong>
                                        <small>
                                            {formatRecurrenceSummary(ev.recurrence)} · {getTargetLabel(ev.target)} ·{' '}
                                            {upcomingCount} upcoming
                                            {pastCount > 0 ? ` · ${pastCount} past frozen` : ''}
                                        </small>
                                    </div>
                                    <button
                                        type="button"
                                        className="teacher-schedule-btn"
                                        aria-label={`Manage ${ev.title}`}
                                        onClick={() => {
                                            if (targetOccurrence) {
                                                openEditModal(targetOccurrence);
                                            }
                                        }}
                                    >
                                        Manage
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </div>

            <ScheduleEventModal
                open={modalState.kind !== 'closed'}
                mode={modalState.kind === 'edit' ? 'edit' : 'create'}
                initialDate={modalState.kind === 'create' ? modalState.date : selectedDay}
                targets={payload?.targets}
                occurrence={modalState.kind === 'edit' ? modalState.occurrence : null}
                event={activeEditEvent}
                allOccurrences={occurrences}
                onClose={() => setModalState({ kind: 'closed' })}
                onSaved={() => {
                    setRequestSeq((n) => n + 1);
                }}
                onSelectOccurrence={(occ) => {
                    setModalState({ kind: 'edit', occurrence: occ });
                }}
                onTrackAction={trackAction}
                nowMs={nowMs}
            />
        </WorkspaceLedgerLayout>
    );
}

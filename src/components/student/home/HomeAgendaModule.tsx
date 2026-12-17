import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StudentMarkedHeading, StudentSectionState } from '../ui';
import { type HomeAgendaDeadlineMarker } from './homeSelectors';
import {
  VN_UTC_OFFSET_MS,
  addDaysToVietnamDate,
  buildVietnamWeekDays,
  formatMinuteAs24h,
  formatVietnamLocalDate,
  formatVietnamTime24,
  getVietnamStartOfDayUtcMs,
  getVietnamTodayDateKey,
  type PersonalAgendaOccurrence,
} from '../../../services/studentAgenda.service';
import {
  getAssignedOccurrenceMeta,
  type AssignedOccurrenceBadge,
  type StudentAssignedScheduleOccurrence,
} from '../../../hooks/useStudentAgenda';
import { getEventTypeMeta } from '../agenda/agendaUiModel';
import '../agenda/studentAgenda.css';

const HOME_BOARD_DEFAULT_START_HOUR = 6;
const HOME_BOARD_DEFAULT_END_HOUR = 22;

function getVietnamMinuteFromUtcMs(utcMs: number): number {
  const vn = new Date(utcMs + VN_UTC_OFFSET_MS);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

function snapPointerToMinute(
  clientY: number,
  rect: DOMRect,
  startMinute: number,
  rangeMinutes: number,
  stepMinutes = 30,
): number {
  if (rect.height <= 0) return 16 * 60;
  const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  const raw = startMinute + ratio * rangeMinutes;
  const snapped = Math.round(raw / stepMinutes) * stepMinutes;
  return Math.max(startMinute, Math.min(startMinute + rangeMinutes - stepMinutes, snapped));
}

export interface HomeAgendaModuleProps {
  isMobile: boolean;
  isLoading: boolean;
  error: string | null;
  markers: HomeAgendaDeadlineMarker[];
  personalOccurrences?: readonly PersonalAgendaOccurrence[];
  assignedOccurrences?: readonly StudentAssignedScheduleOccurrence[];
  agendaAvailable?: boolean;
  remindersEnabled?: boolean;
  onRetry: () => void;
  onOpenHomework: (homeworkId: string) => void;
  onOpenFullAgenda: () => void;
  onQuickAddStudy?: (dateKey: string, startMinute?: number) => void;
  onSelectPersonalOccurrence?: (occurrence: PersonalAgendaOccurrence) => void;
}

type HomeAgendaRow =
  | {
      kind: 'deadline';
      id: string;
      dateKey: string;
      sortMs: number;
      timeTop: string;
      timeBottom?: string;
      title: string;
      meta?: string;
      homeworkId: string;
    }
  | {
      kind: 'personal';
      id: string;
      dateKey: string;
      sortMs: number;
      timeTop: string;
      timeBottom: string;
      segmentStartMinute: number;
      segmentEndMinute: number;
      isOvernightContinuation?: boolean;
      title: string;
      meta?: string;
      occurrence: PersonalAgendaOccurrence;
    }
  | {
      kind: 'assigned';
      id: string;
      dateKey: string;
      sortMs: number;
      timeTop: string;
      timeBottom: string;
      segmentStartMinute: number;
      segmentEndMinute: number;
      title: string;
      meta?: string;
      badge: AssignedOccurrenceBadge | null;
      occurrence: StudentAssignedScheduleOccurrence;
    };

/**
 * Study Agenda module for Home (AG-1, AG-2, HM-1, HM-2, PR-4).
 *
 * Merges read-only effective homework deadline markers with student-owned personal events
 * in Vietnam local time (`Asia/Ho_Chi_Minh`).
 * `+ Study` quick-add control is rendered ONLY when `agendaAvailable === true` (`PR-4`).
 */
export const HomeAgendaModule: React.FC<HomeAgendaModuleProps> = ({
  isMobile,
  isLoading,
  error,
  markers,
  personalOccurrences = [],
  assignedOccurrences = [],
  agendaAvailable = false,
  remindersEnabled = false,
  onRetry,
  onOpenHomework,
  onOpenFullAgenda,
  onQuickAddStudy,
  onSelectPersonalOccurrence,
}) => {
  const [todayKey, setTodayKey] = useState<string>(() => getVietnamTodayDateKey());
  const sevenDays = useMemo(() => buildVietnamWeekDays(todayKey, todayKey), [todayKey]);

  const [mode, setMode] = useState<'today' | 'week'>('today');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(() => getVietnamTodayDateKey());
  const todayTabRef = useRef<HTMLButtonElement | null>(null);
  const weekTabRef = useRef<HTMLButtonElement | null>(null);
  const todayKeyRef = useRef(todayKey);
  todayKeyRef.current = todayKey;

  useEffect(() => {
    const timer = window.setInterval(() => {
      const liveToday = getVietnamTodayDateKey();
      const prevToday = todayKeyRef.current;
      if (liveToday === prevToday) return;
      todayKeyRef.current = liveToday;
      setTodayKey(liveToday);
      const nextWeekSet = new Set(buildVietnamWeekDays(liveToday, liveToday).map((d) => d.dateKey));
      setSelectedDayKey((prevSelected) => {
        if (prevSelected === null) return null;
        if (prevSelected === prevToday || !nextWeekSet.has(prevSelected)) {
          return liveToday;
        }
        return prevSelected;
      });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const { rowsByDate, weekRows, activeAssignedCount } = useMemo(() => {
    const map = new Map<string, HomeAgendaRow[]>();
    const weekSet = new Set(sevenDays.map((d) => d.dateKey));
    const allWeekRows: HomeAgendaRow[] = [];

    const pushRow = (row: HomeAgendaRow) => {
      const list = map.get(row.dateKey) ?? [];
      list.push(row);
      map.set(row.dateKey, list);
      if (weekSet.has(row.dateKey)) {
        allWeekRows.push(row);
      }
    };

    for (const marker of markers) {
      const dateKey = formatVietnamLocalDate(marker.dueDateMs);
      pushRow({
        kind: 'deadline',
        id: `hw:${marker.homeworkId}`,
        dateKey,
        sortMs: marker.dueDateMs,
        timeTop: formatVietnamTime24(marker.dueDateMs),
        timeBottom: 'Due',
        title: marker.title,
        meta: marker.className || 'Homework deadline',
        homeworkId: marker.homeworkId,
      });
    }

    for (const occ of personalOccurrences) {
      if (occ.canceled) continue;
      const metaParts = [getEventTypeMeta(occ.eventType).label];
      if (remindersEnabled && occ.reminderLeadMinutes !== null) metaParts.push('Reminder');
      if (occ.status === 'done') metaParts.push('Done');
      else if (occ.status === 'skipped') metaParts.push('Skipped');

      const rawEndMinute = occ.startMinute + occ.durationMinutes;
      const crossesMidnight = rawEndMinute > 1440;
      const firstDayEnd = crossesMidnight ? 1440 : rawEndMinute;

      pushRow({
        kind: 'personal',
        id: `ev:${occ.occurrenceId}`,
        dateKey: occ.localDate,
        sortMs: occ.startAtMs,
        timeTop: formatMinuteAs24h(occ.startMinute),
        timeBottom: crossesMidnight ? '24:00' : formatMinuteAs24h(firstDayEnd),
        segmentStartMinute: occ.startMinute,
        segmentEndMinute: firstDayEnd,
        title: occ.title,
        meta: metaParts.join(' · '),
        occurrence: occ,
      });

      if (crossesMidnight) {
        const nextDateKey = addDaysToVietnamDate(occ.localDate, 1);
        const spillEndMinute = Math.min(1440, rawEndMinute - 1440);
        if (nextDateKey && spillEndMinute > 0) {
          pushRow({
            kind: 'personal',
            id: `ev:${occ.occurrenceId}:cont`,
            dateKey: nextDateKey,
            sortMs: getVietnamStartOfDayUtcMs(nextDateKey),
            timeTop: '00:00',
            timeBottom: formatMinuteAs24h(spillEndMinute),
            segmentStartMinute: 0,
            segmentEndMinute: spillEndMinute,
            isOvernightContinuation: true,
            title: occ.title,
            meta: metaParts.join(' · '),
            occurrence: occ,
          });
        }
      }
    }

    let activeAssignedCount = 0;
    for (const occ of assignedOccurrences) {
      if (occ.canceled || occ.exceptionKind === 'off') continue;
      activeAssignedCount += 1;
      const meta = getAssignedOccurrenceMeta(occ);
      const endMinute = Math.min(1440, occ.startMinute + occ.durationMinutes);
      pushRow({
        kind: 'assigned',
        id: `assigned:${occ.occurrenceId}`,
        dateKey: occ.localDate,
        sortMs: occ.startAtMs,
        timeTop: formatMinuteAs24h(occ.startMinute),
        timeBottom: formatMinuteAs24h(endMinute),
        segmentStartMinute: occ.startMinute,
        segmentEndMinute: endMinute,
        title: occ.title,
        meta: meta.subtitle,
        badge: meta.badge,
        occurrence: occ,
      });
    }

    const comparator = (a: HomeAgendaRow, b: HomeAgendaRow) => {
      if (a.sortMs !== b.sortMs) return a.sortMs - b.sortMs;
      if (a.kind !== b.kind) return a.kind === 'personal' ? -1 : 1;
      return a.id.localeCompare(b.id);
    };

    for (const list of map.values()) {
      list.sort(comparator);
    }
    allWeekRows.sort(comparator);

    return { rowsByDate: map, weekRows: allWeekRows, activeAssignedCount };
  }, [assignedOccurrences, markers, personalOccurrences, remindersEnabled, sevenDays]);

  const activeDayKey = mode === 'today' ? todayKey : selectedDayKey;
  const displayedRows = mode === 'week' && activeDayKey === null
    ? weekRows
    : (activeDayKey ? (rowsByDate.get(activeDayKey) ?? []) : []);
  const selectedDayInfo = activeDayKey ? sevenDays.find((d) => d.dateKey === activeDayKey) : undefined;

  // Keep all hooks strictly BEFORE any early returns (Rules of Hooks)
  const { boardStartMinute, boardEndMinute, boardRangeMinutes, boardAxisHours } = useMemo(() => {
    let minHour = HOME_BOARD_DEFAULT_START_HOUR;
    let maxHour = HOME_BOARD_DEFAULT_END_HOUR;
    for (const row of weekRows) {
      if (row.kind === 'personal' || row.kind === 'assigned') {
        const startH = Math.floor(row.segmentStartMinute / 60);
        const endH = Math.ceil(row.segmentEndMinute / 60);
        if (startH < minHour) minHour = Math.max(0, startH - (startH % 2));
        if (endH > maxHour) maxHour = Math.min(24, endH + (endH % 2));
      }
    }
    const ticks: number[] = [];
    for (let h = minHour; h <= maxHour; h += 2) {
      ticks.push(h);
    }
    if (ticks[ticks.length - 1] !== maxHour) {
      ticks.push(maxHour);
    }
    const startMin = minHour * 60;
    const endMin = maxHour * 60;
    return {
      boardStartMinute: startMin,
      boardEndMinute: endMin,
      boardRangeMinutes: Math.max(120, endMin - startMin),
      boardAxisHours: ticks,
    };
  }, [weekRows]);

  const renderRowButton = (row: HomeAgendaRow, showDayPrefix = false) => {
    const rowDay = showDayPrefix ? sevenDays.find((d) => d.dateKey === row.dateKey) : undefined;
    const isPersonal = row.kind === 'personal';
    const isAssigned = row.kind === 'assigned';
    const toneClass = isPersonal ? getEventTypeMeta(row.occurrence.eventType).toneClass : '';

    return (
      <li key={row.id}>
        <button
          type="button"
          className="student-home-agenda-row"
          onClick={() => {
            if (row.kind === 'deadline') {
              onOpenHomework(row.homeworkId);
            } else if (row.kind === 'personal') {
              onSelectPersonalOccurrence?.(row.occurrence);
            } else {
              onOpenFullAgenda();
            }
          }}
          data-testid={isPersonal ? `home-agenda-personal-${row.occurrence.occurrenceId}` : isAssigned ? `home-agenda-assigned-${row.occurrence.occurrenceId}` : `home-agenda-deadline-${row.homeworkId}`}
        >
          <span className="student-home-agenda-row__time-stack">
            <strong>{rowDay ? `${rowDay.dow} ${row.timeTop}` : row.timeTop}</strong>
            {row.timeBottom && <span>{row.timeBottom}</span>}
          </span>
          <span
            className={`student-home-agenda-row__icon ${toneClass}`}
            aria-hidden="true"
          >
            {isPersonal ? (
              row.occurrence.eventType === 'class' ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="5" width="18" height="16" rx="2" />
                  <path d="M16 3v4M8 3v4M3 10h18" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
                </svg>
              )
            ) : isAssigned ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v14H4z" /><path d="M8 9h8M8 13h5" /></svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 7v5l3 2" />
              </svg>
            )}
          </span>
          <span className="student-home-agenda-row__body">
            <span className="student-home-agenda-row__title-row">
              <span className="student-home-agenda-row__title">{row.title}</span>
              {row.kind === 'assigned' && row.badge && (
                <span className={`${row.badge.pillClass} student-agenda-inline-pill`}>
                  {row.badge.label}
                </span>
              )}
            </span>
            {row.meta && (
              <span className="student-home-agenda-row__meta">{row.meta}</span>
            )}
          </span>
          <span className="student-home-agenda-row__chev" aria-hidden="true">›</span>
        </button>
      </li>
    );
  };

  if (isLoading && markers.length === 0 && personalOccurrences.length === 0 && activeAssignedCount === 0) {
    return (
      <section className="student-home__agenda-card" aria-label="Study agenda" data-testid="home-agenda-module">
        <StudentMarkedHeading as="h2" marked markTone="lavender">
          {isMobile ? 'Today' : 'Your study agenda'}
        </StudentMarkedHeading>
        <StudentSectionState kind="loading" title="Loading agenda" rows={3} />
      </section>
    );
  }

  if (error && markers.length === 0 && personalOccurrences.length === 0 && activeAssignedCount === 0) {
    return (
      <section className="student-home__agenda-card" aria-label="Study agenda" data-testid="home-agenda-module">
        <StudentMarkedHeading as="h2" marked markTone="lavender">
          {isMobile ? 'Today' : 'Your study agenda'}
        </StudentMarkedHeading>
        <StudentSectionState kind="error" message={error} onRetry={onRetry} />
      </section>
    );
  }

  // Phone: compact Today preview directly on paper above a soft hairline container (AG-2, home-375.png)
  if (isMobile) {
    const todayRows = rowsByDate.get(todayKey) ?? [];
    return (
      <section className="student-home__section-editorial" aria-label="Today preview" data-testid="home-agenda-module">
        <div className="student-home__section-head">
          <StudentMarkedHeading as="h2" marked markTone="lavender" variant="ellipse">
            Today
          </StudentMarkedHeading>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {agendaAvailable && onQuickAddStudy && (
              <button
                type="button"
                className="student-home-agenda__add-study"
                onClick={() => onQuickAddStudy(todayKey)}
                data-testid="home-agenda-quick-add-btn"
              >
                + Study
              </button>
            )}
            <button
              type="button"
              className="student-home__quiet-link"
              onClick={onOpenFullAgenda}
            >
              Full Agenda <span aria-hidden="true">›</span>
            </button>
          </div>
        </div>

        <div className="student-home-agenda-mobile-card">
          {todayRows.length === 0 ? (
            <p className="student-home__empty-inline">
              Nothing scheduled today.
            </p>
          ) : (
            <ul className="student-home-agenda-list">
              {todayRows.slice(0, 4).map((row) => renderRowButton(row, false))}
            </ul>
          )}
        </div>
      </section>
    );
  }

  const handleHomeTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let nextMode: 'today' | 'week' | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      nextMode = mode === 'today' ? 'week' : 'today';
    } else if (event.key === 'Home') {
      nextMode = 'today';
    } else if (event.key === 'End') {
      nextMode = 'week';
    }
    if (!nextMode) return;
    event.preventDefault();
    setMode(nextMode);
    if (nextMode === 'today') {
      setSelectedDayKey(todayKey);
      todayTabRef.current?.focus();
    } else {
      setSelectedDayKey(null);
      weekTabRef.current?.focus();
    }
  };

  return (
    <section className="student-home__agenda-card" aria-label="Study agenda" data-testid="home-agenda-module">
      <div className="student-home-agenda__toolbar">
        <StudentMarkedHeading as="h2" marked markTone="lavender" variant="ellipse">
          Your study agenda
        </StudentMarkedHeading>

        <div
          className="student-home-segmented"
          role="tablist"
          aria-label="Agenda view"
          onKeyDown={handleHomeTabKeyDown}
        >
          <button
            ref={todayTabRef}
            id="home-agenda-tab-today"
            type="button"
            role="tab"
            aria-selected={mode === 'today'}
            aria-controls="home-agenda-tabpanel"
            tabIndex={mode === 'today' ? 0 : -1}
            className={`student-home-segmented__btn ${mode === 'today' ? 'student-home-segmented__btn--active' : ''}`}
            onClick={() => {
              const liveToday = getVietnamTodayDateKey();
              setTodayKey(liveToday);
              setMode('today');
              setSelectedDayKey(liveToday);
            }}
          >
            Today
          </button>
          <button
            ref={weekTabRef}
            id="home-agenda-tab-week"
            type="button"
            role="tab"
            aria-selected={mode === 'week'}
            aria-controls="home-agenda-tabpanel"
            tabIndex={mode === 'week' ? 0 : -1}
            className={`student-home-segmented__btn ${mode === 'week' ? 'student-home-segmented__btn--active' : ''}`}
            onClick={() => {
              setMode('week');
              setSelectedDayKey(null);
            }}
          >
            Week
          </button>
        </div>

        {agendaAvailable && onQuickAddStudy ? (
          <button
            type="button"
            className="student-home-agenda__add-study student-home-agenda__add-study--icon"
            onClick={() => onQuickAddStudy(activeDayKey ?? todayKey)}
            data-testid="home-agenda-quick-add-btn"
            aria-label="Add study session"
            title="Add study session"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        ) : (
          <span aria-hidden="true" />
        )}
      </div>

      {activeDayKey !== todayKey && (
        <div className="student-home-agenda__sub">
          <div className="student-home-agenda__sub-actions">
            <button
              type="button"
              className="student-home__quiet-link"
              onClick={() => {
                const liveToday = getVietnamTodayDateKey();
                setTodayKey(liveToday);
                setMode('today');
                setSelectedDayKey(liveToday);
              }}
            >
              Today
            </button>
          </div>
        </div>
      )}

      {mode === 'week' && activeDayKey === null ? (
        <div
          id="home-agenda-tabpanel"
          role="tabpanel"
          aria-labelledby="home-agenda-tab-week"
          className="student-home-week-board"
          data-testid="home-agenda-week-board"
        >
          <div className="student-home-week-board__corner" aria-hidden="true" />
          {sevenDays.map((day) => (
            <button
              key={`hd-${day.dateKey}`}
              type="button"
              className={`student-home-week-board__day ${day.isToday ? 'student-home-week-board__day--today' : ''}`}
              aria-label={`Show ${day.fullLabel}`}
              onClick={() => {
                setSelectedDayKey(day.dateKey);
                setMode(day.isToday ? 'today' : 'week');
              }}
            >
              <span>{day.dow}</span>
              <b>{day.dayNum}</b>
            </button>
          ))}

            <div className="student-home-week-board__axis" aria-hidden="true">
            {boardAxisHours.map((hour) => (
              <span
                key={hour}
                style={{ top: `${((hour * 60 - boardStartMinute) / boardRangeMinutes) * 100}%` }}
              >
                {`${String(hour).padStart(2, '0')}:00`}
              </span>
            ))}
          </div>

          {sevenDays.map((day) => {
            const dayRows = rowsByDate.get(day.dateKey) ?? [];
            const deadlinesByMinute = new Map<number, Extract<HomeAgendaRow, { kind: 'deadline' }>[]>();
            for (const row of dayRows) {
              if (row.kind !== 'deadline') continue;
              const dueMinute = getVietnamMinuteFromUtcMs(row.sortMs);
              const clamped = Math.max(boardStartMinute, Math.min(boardEndMinute, dueMinute));
              const bucket = deadlinesByMinute.get(clamped) ?? [];
              bucket.push(row);
              deadlinesByMinute.set(clamped, bucket);
            }
            const personalRows = dayRows.filter(
              (row): row is Extract<HomeAgendaRow, { kind: 'personal' }> => row.kind === 'personal',
            );
            const assignedRows = dayRows.filter(
              (row): row is Extract<HomeAgendaRow, { kind: 'assigned' }> => row.kind === 'assigned',
            );

            return (
              <div
                key={`tr-${day.dateKey}`}
                className={`student-home-week-board__track ${day.isToday ? 'student-home-week-board__track--today' : ''} ${agendaAvailable && onQuickAddStudy ? 'student-home-week-board__track--interactive' : ''}`}
                style={{ '--home-board-intervals': Math.max(1, boardAxisHours.length - 1) } as React.CSSProperties}
                data-testid={`home-week-track-${day.dateKey}`}
                onClick={(event) => {
                  if (!agendaAvailable || !onQuickAddStudy) return;
                  if ((event.target as HTMLElement).closest('button')) return;
                  const minute = snapPointerToMinute(
                    event.clientY,
                    event.currentTarget.getBoundingClientRect(),
                    boardStartMinute,
                    boardRangeMinutes,
                    30,
                  );
                  onQuickAddStudy(day.dateKey, minute);
                }}
              >
                {Array.from(deadlinesByMinute.entries()).flatMap(([clamped, group]) => {
                  const topPct = ((clamped - boardStartMinute) / boardRangeMinutes) * 100;
                  const count = group.length;
                  return group.map((row, idx) => (
                    <button
                      key={row.id}
                      type="button"
                      className="student-home-week-board__block student-home-week-board__block--deadline"
                      style={{
                        top: `${topPct}%`,
                        left: `calc(${(idx / count) * 100}% + 2px)`,
                        right: 'auto',
                        width: `calc(${100 / count}% - 4px)`,
                      }}
                      onClick={() => onOpenHomework(row.homeworkId)}
                      title={`${row.title} · Due ${row.timeTop}`}
                      aria-label={`${day.dow}, due ${row.timeTop}, ${row.title}`}
                      data-testid={`home-agenda-deadline-${row.homeworkId}`}
                    />
                  ));
                })}

                {personalRows.map((row) => {
                  const start = Math.max(boardStartMinute, row.segmentStartMinute);
                  const end = Math.min(boardEndMinute, Math.max(start + 1, row.segmentEndMinute));
                  const rawTopPct = ((start - boardStartMinute) / boardRangeMinutes) * 100;
                  const heightPct = Math.min(
                    100,
                    Math.max(3.2, ((end - start) / boardRangeMinutes) * 100),
                  );
                  const isClass = row.occurrence.eventType === 'class';
                  const statusSuffix =
                    row.occurrence.status === 'done'
                      ? ', Done'
                      : row.occurrence.status === 'skipped'
                        ? ', Skipped'
                        : '';
                  return (
                    <button
                      key={row.id}
                      type="button"
                      className={`student-home-week-board__block ${isClass ? 'student-home-week-board__block--class' : 'student-home-week-board__block--study'} ${row.occurrence.status === 'done' ? 'student-home-week-board__block--done' : ''} ${row.occurrence.status === 'skipped' ? 'student-home-week-board__block--skipped' : ''}`}
                      style={{
                        top: `min(${rawTopPct}%, calc(100% - max(${heightPct}%, 12px)))`,
                        height: `max(${heightPct}%, 12px)`,
                      }}
                      onClick={() => onSelectPersonalOccurrence?.(row.occurrence)}
                      title={`${row.title} · ${row.timeTop}–${row.timeBottom}${statusSuffix}`}
                      aria-label={`${day.dow}, ${row.timeTop} to ${row.timeBottom}, ${row.title}${statusSuffix}`}
                      data-testid={
                        row.isOvernightContinuation
                          ? `home-agenda-personal-cont-${row.occurrence.occurrenceId}`
                          : `home-agenda-personal-${row.occurrence.occurrenceId}`
                      }
                    >
                      <span>{row.title}</span>
                    </button>
                  );
                })}
                {assignedRows.map((row) => {
                  const start = Math.max(boardStartMinute, row.segmentStartMinute);
                  const end = Math.min(boardEndMinute, Math.max(start + 1, row.segmentEndMinute));
                  const rawTopPct = ((start - boardStartMinute) / boardRangeMinutes) * 100;
                  const heightPct = Math.min(100, Math.max(3.2, ((end - start) / boardRangeMinutes) * 100));
                  const badgePrefix = row.badge ? `${row.badge.label} · ` : '';
                  const ariaBadge = row.badge ? `, ${row.badge.label}` : '';
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={onOpenFullAgenda}
                      className="student-home-week-board__block student-home-week-board__block--class"
                      style={{ top: `min(${rawTopPct}%, calc(100% - max(${heightPct}%, 12px)))`, height: `max(${heightPct}%, 12px)` }}
                      title={`${badgePrefix}${row.title} · ${row.timeTop}–${row.timeBottom}`}
                      aria-label={`${day.dow}, ${row.timeTop} to ${row.timeBottom}, ${row.title}${ariaBadge}`}
                      data-testid={`home-agenda-assigned-${row.occurrence.occurrenceId}`}
                    >
                      <span>{badgePrefix}{row.title}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <div
          id="home-agenda-tabpanel"
          role="tabpanel"
          aria-labelledby={mode === 'today' ? 'home-agenda-tab-today' : 'home-agenda-tab-week'}
        >
          <div className="student-home-days" role="group" aria-label="Select day">
            {sevenDays.map((day) => {
              const hasItems = (rowsByDate.get(day.dateKey)?.length ?? 0) > 0;
              const isSelected = day.dateKey === activeDayKey;
              return (
                <button
                  key={day.dateKey}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={day.fullLabel}
                  className={`student-home-day-btn ${isSelected ? 'student-home-day-btn--selected' : ''}`}
                  onClick={() => {
                    setSelectedDayKey(day.dateKey);
                    setMode(day.isToday ? 'today' : 'week');
                  }}
                >
                  <span className="student-home-day-btn__dow">{day.dow}</span>
                  <span className="student-home-day-btn__num">{day.dayNum}</span>
                  <span
                    className={`student-home-day-btn__dot ${hasItems ? '' : 'student-home-day-btn__dot--empty'}`}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>

          <p className="student-home-agenda__day-label">
            {activeDayKey === todayKey
              ? 'Today'
              : selectedDayInfo?.fullLabel ?? activeDayKey}
          </p>

          {displayedRows.length === 0 ? (
            <p className="student-home__empty-inline">
              {mode === 'today'
                ? 'Nothing scheduled today.'
                : 'Nothing scheduled for this day.'}
            </p>
          ) : (
            <ul className="student-home-agenda-list">
              {displayedRows.map((row) => renderRowButton(row, false))}
            </ul>
          )}
        </div>
      )}

      {agendaAvailable && (
        <div className="student-home-agenda__legend" aria-hidden="true">
          <span className="student-home-agenda__legend-item">
            <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--class" />
            Class
          </span>
          <span className="student-home-agenda__legend-item">
            <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--study" />
            Personal study
          </span>
          <span className="student-home-agenda__legend-item">
            <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--deadline" />
            Deadline
          </span>
        </div>
      )}
    </section>
  );
};

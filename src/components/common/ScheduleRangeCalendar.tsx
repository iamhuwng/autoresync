/**
 * ScheduleRangeCalendar — Frameless always-open Start → Due range calendar (The Split Desk)
 *
 * Pure HTML/CSS/React — NO Mantine.
 * - Start (Available From) is preselected to Now by default so picking a Due Date takes 1 click.
 * - Outlined Start square, continuous flat range wash across weeks, solid Due square.
 * - Text-only quick deadline shortcuts (+1d, +3d, +1w, End of week), bottom-ruled time fields,
 *   and Intl.DurationFormat human-readable duration readout with deterministic fallback.
 */

import { useState, useMemo, useCallback, useId, useEffect, useRef } from 'react';
import './ScheduleRangeCalendar.css';

export interface ScheduleRangeCalendarProps {
  readonly startDate: Date | null;
  readonly dueDate: Date | null;
  readonly onStartDateChange: (date: Date) => void;
  readonly onDueDateChange: (date: Date | null) => void;
  readonly minDate?: Date;
  readonly disabled?: boolean;
  readonly error?: string | null;
  /** 'stacked' places calendar above readouts (Split Desk right plane); 'side-by-side' places readouts left and calendar right (locked-audience view). */
  readonly layout?: 'stacked' | 'side-by-side';
}

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export function createDefaultStartDate(reference: Date = new Date()): Date {
  const next = new Date(reference);
  next.setSeconds(0, 0);
  return next;
}

const startOfDay = (d: Date): Date => {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const isSameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const toTimeValue = (d: Date | null): string =>
  d
    ? `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
    : '';

const formatShortDate = (d: Date): string =>
  d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const formatCompactDate = (d: Date): string =>
  d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const buildEndOfDay = (anchor: Date, offsetDays: number): Date => {
  const next = new Date(anchor);
  next.setDate(next.getDate() + offsetDays);
  next.setHours(23, 59, 0, 0);
  return next;
};

const buildEndOfWeek = (anchor: Date): Date => {
  const day = anchor.getDay(); // 0 = Sun
  const daysUntilSunday = day === 0 ? 7 : 7 - day;
  return buildEndOfDay(anchor, daysUntilSunday);
};

function getLocalTimeZoneLabel(): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date());
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart) return tzPart;
  } catch {
    // Fall back gracefully
  }
  return 'Local';
}

function formatCompactDuration(start: Date, end: Date): string | null {
  const diffMs = end.getTime() - start.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  const totalMinutes = Math.max(1, Math.round(diffMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0 && hours > 0 && days < 14) return `${days}d ${hours}h`;
  if (days > 0) return `${days}d`;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

export function formatScheduleDuration(start: Date, end: Date): string | null {
  const diffMs = end.getTime() - start.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;

  const totalMinutes = Math.max(1, Math.round(diffMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  const parts: Record<string, number> = {};
  if (days > 0) {
    parts.days = days;
    if (hours > 0 && days < 14) parts.hours = hours;
  } else if (hours > 0) {
    parts.hours = hours;
    if (minutes > 0) parts.minutes = minutes;
  } else {
    parts.minutes = minutes;
  }

  try {
    const DurationFormatCtor = (
      Intl as unknown as {
        DurationFormat?: new (
          locale?: string,
          options?: { style?: 'long' | 'short' | 'narrow' },
        ) => { format: (duration: Record<string, number>) => string };
      }
    ).DurationFormat;
    if (typeof DurationFormatCtor === 'function') {
      return new DurationFormatCtor('en', { style: 'short' }).format(parts);
    }
  } catch {
    // Fall back below
  }

  const segments: string[] = [];
  if (parts.days) segments.push(`${parts.days} ${parts.days === 1 ? 'day' : 'days'}`);
  if (parts.hours) segments.push(`${parts.hours} hr`);
  if (parts.minutes) segments.push(`${parts.minutes} min`);
  return segments.join(', ');
}

export function ScheduleRangeCalendar({
  startDate,
  dueDate,
  onStartDateChange,
  onDueDateChange,
  minDate,
  disabled = false,
  error = null,
  layout = 'stacked',
}: ScheduleRangeCalendarProps) {
  const startTimeId = useId();
  const dueTimeId = useId();

  const [nowRef, setNowRef] = useState<Date>(() => createDefaultStartDate());
  const effectiveStart = startDate ?? nowRef;

  const [activeEndpoint, setActiveEndpoint] = useState<'due' | 'start'>('due');
  const [hoveredDate, setHoveredDate] = useState<Date | null>(null);
  const [viewMonth, setViewMonth] = useState<number>(() => (dueDate ?? effectiveStart).getMonth());
  const [viewYear, setViewYear] = useState<number>(() => (dueDate ?? effectiveStart).getFullYear());

  useEffect(() => {
    if (!dueDate) return;
    setViewMonth(dueDate.getMonth());
    setViewYear(dueDate.getFullYear());
  }, [dueDate?.getFullYear(), dueDate?.getMonth()]);

  const todayStart = useMemo(() => startOfDay(new Date()), []);
  const effectiveMinDay = useMemo(
    () => startOfDay(minDate ?? todayStart),
    [minDate, todayStart],
  );
  const timeZoneLabel = useMemo(() => getLocalTimeZoneLabel(), []);
  const gridRef = useRef<HTMLDivElement>(null);
  const pendingFocusDayRef = useRef<string | null>(null);
  const [focusedDate, setFocusedDate] = useState<Date | null>(null);

  const isStartNow = useMemo(() => {
    if (!startDate) return true;
    return (
      isSameDay(startDate, nowRef) &&
      Math.abs(startDate.getTime() - nowRef.getTime()) <= 5 * 60 * 1000
    );
  }, [nowRef, startDate]);

  const startDay = useMemo(() => startOfDay(effectiveStart), [effectiveStart]);
  const dueDay = useMemo(() => (dueDate ? startOfDay(dueDate) : null), [dueDate]);

  const presets = useMemo(() => {
    const anchor = effectiveStart.getTime() > Date.now() ? effectiveStart : new Date();
    const candidates = [
      { id: '1d', label: '+1 day', shortLabel: '+1d', date: buildEndOfDay(anchor, 1) },
      { id: '3d', label: '+3 days', shortLabel: '+3d', date: buildEndOfDay(anchor, 3) },
      { id: '7d', label: '+1 week', shortLabel: '+1w', date: buildEndOfDay(anchor, 7) },
      { id: 'eow', label: 'End of week', shortLabel: 'End of week', date: buildEndOfWeek(anchor) },
    ];
    const seen = new Set<string>();
    return candidates.filter((item) => {
      const key = dayKey(item.date);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [effectiveStart]);

  const activePresetKey = dueDate ? dayKey(dueDate) : null;

  const handleResetStartToNow = useCallback(() => {
    const freshNow = createDefaultStartDate();
    setNowRef(freshNow);
    onStartDateChange(freshNow);
    setViewMonth(freshNow.getMonth());
    setViewYear(freshNow.getFullYear());
    setActiveEndpoint('due');
  }, [onStartDateChange]);

  const handleDaySelect = useCallback(
    (day: number) => {
      if (disabled) return;
      const clickedDay = new Date(viewYear, viewMonth, day, 0, 0, 0, 0);

      if (activeEndpoint === 'start') {
        const isToday = isSameDay(clickedDay, new Date());
        const nextStart = isToday
          ? createDefaultStartDate()
          : new Date(
              viewYear,
              viewMonth,
              day,
              startDate && !isStartNow ? startDate.getHours() : 0,
              startDate && !isStartNow ? startDate.getMinutes() : 0,
              0,
              0,
            );
        if (isToday) setNowRef(nextStart);
        onStartDateChange(nextStart);
        if (dueDate && dueDate.getTime() <= nextStart.getTime()) {
          onDueDateChange(null);
        }
        setActiveEndpoint('due');
        return;
      }

      if (clickedDay.getTime() < startDay.getTime()) {
        const isToday = isSameDay(clickedDay, new Date());
        const nextStart = isToday
          ? createDefaultStartDate()
          : new Date(viewYear, viewMonth, day, 0, 0, 0, 0);
        if (isToday) setNowRef(nextStart);
        onStartDateChange(nextStart);
        return;
      }

      const dueHours = dueDate ? dueDate.getHours() : 23;
      const dueMinutes = dueDate ? dueDate.getMinutes() : 59;
      const nextDue = new Date(viewYear, viewMonth, day, dueHours, dueMinutes, 0, 0);
      if (!startDate) {
        onStartDateChange(effectiveStart);
      }
      onDueDateChange(nextDue);
    },
    [
      activeEndpoint,
      disabled,
      dueDate,
      effectiveStart,
      isStartNow,
      onDueDateChange,
      onStartDateChange,
      startDate,
      startDay,
      viewMonth,
      viewYear,
    ],
  );

  const handleStartTimeChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!e.target.value) return;
      const [h, m] = e.target.value.split(':').map(Number);
      const next = new Date(effectiveStart);
      next.setHours(h || 0, m || 0, 0, 0);
      onStartDateChange(next);
    },
    [effectiveStart, onStartDateChange],
  );

  const handleDueTimeChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!e.target.value || !dueDate) return;
      const [h, m] = e.target.value.split(':').map(Number);
      const base = new Date(dueDate);
      base.setHours(h || 0, m || 0, 0, 0);
      onDueDateChange(base);
    },
    [dueDate, onDueDateChange],
  );

  const handlePresetClick = useCallback(
    (nextDue: Date) => {
      if (!startDate) {
        onStartDateChange(effectiveStart);
      }
      onDueDateChange(nextDue);
      setViewMonth(nextDue.getMonth());
      setViewYear(nextDue.getFullYear());
      setActiveEndpoint('due');
    },
    [effectiveStart, onDueDateChange, onStartDateChange, startDate],
  );

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const jumpToToday = () => {
    const now = new Date();
    setViewMonth(now.getMonth());
    setViewYear(now.getFullYear());
  };

  const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const isViewingCurrentMonth =
    viewMonth === todayStart.getMonth() && viewYear === todayStart.getFullYear();

  // Compute the single roving tab-stop day in the currently displayed month
  const activeTabDay = useMemo(() => {
    const candidates = [focusedDate, dueDay, startDay, todayStart, effectiveMinDay];
    for (const candidate of candidates) {
      if (
        candidate &&
        candidate.getFullYear() === viewYear &&
        candidate.getMonth() === viewMonth &&
        startOfDay(candidate).getTime() >= effectiveMinDay.getTime()
      ) {
        return candidate.getDate();
      }
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const t = new Date(viewYear, viewMonth, d, 0, 0, 0, 0).getTime();
      if (t >= effectiveMinDay.getTime()) return d;
    }
    return 1;
  }, [daysInMonth, dueDay, effectiveMinDay, focusedDate, startDay, todayStart, viewMonth, viewYear]);

  useEffect(() => {
    const key = pendingFocusDayRef.current;
    if (!key) return;
    pendingFocusDayRef.current = null;
    const targetBtn = gridRef.current?.querySelector<HTMLButtonElement>(`button[data-day-key="${key}"]`);
    targetBtn?.focus();
  }, [viewMonth, viewYear, focusedDate]);

  const handleDayKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, day: number) => {
      let deltaDays = 0;
      let targetDate: Date | null = null;
      switch (event.key) {
        case 'ArrowLeft':
          deltaDays = -1;
          break;
        case 'ArrowRight':
          deltaDays = 1;
          break;
        case 'ArrowUp':
          deltaDays = -7;
          break;
        case 'ArrowDown':
          deltaDays = 7;
          break;
        case 'Home': {
          const dow = new Date(viewYear, viewMonth, day).getDay();
          deltaDays = -dow;
          break;
        }
        case 'End': {
          const dow = new Date(viewYear, viewMonth, day).getDay();
          deltaDays = 6 - dow;
          break;
        }
        case 'PageUp':
          targetDate = new Date(viewYear, viewMonth - 1, Math.min(day, new Date(viewYear, viewMonth, 0).getDate()));
          break;
        case 'PageDown':
          targetDate = new Date(viewYear, viewMonth + 1, Math.min(day, new Date(viewYear, viewMonth + 2, 0).getDate()));
          break;
        default:
          return;
      }
      event.preventDefault();
      const next = targetDate ?? new Date(viewYear, viewMonth, day + deltaDays);
      const nextDayStart = startOfDay(next);
      if (nextDayStart.getTime() < effectiveMinDay.getTime()) return;
      setFocusedDate(nextDayStart);
      pendingFocusDayRef.current = dayKey(nextDayStart);
      if (nextDayStart.getMonth() !== viewMonth || nextDayStart.getFullYear() !== viewYear) {
        setViewMonth(nextDayStart.getMonth());
        setViewYear(nextDayStart.getFullYear());
      } else {
        const targetBtn = gridRef.current?.querySelector<HTMLButtonElement>(
          `button[data-day-key="${dayKey(nextDayStart)}"]`,
        );
        targetBtn?.focus();
      }
    },
    [effectiveMinDay, viewMonth, viewYear],
  );

  const durationText = useMemo(
    () => (dueDate ? formatScheduleDuration(effectiveStart, dueDate) : null),
    [dueDate, effectiveStart],
  );

  const compactDurationText = useMemo(
    () => (dueDate ? formatCompactDuration(effectiveStart, dueDate) : null),
    [dueDate, effectiveStart],
  );

  const previewBounds = useMemo(() => {
    if (!hoveredDate || disabled) return null;
    const hoverTime = hoveredDate.getTime();
    if (activeEndpoint === 'due' && hoverTime >= startDay.getTime()) {
      return { from: startDay.getTime(), to: hoverTime };
    }
    if (activeEndpoint === 'start' && dueDay && hoverTime <= dueDay.getTime()) {
      return { from: hoverTime, to: dueDay.getTime() };
    }
    return null;
  }, [activeEndpoint, disabled, dueDay, hoveredDate, startDay]);

  const calendarBlock = (
    <div
      className="hw-sd-cal"
      role="group"
      aria-label="Assignment schedule calendar"
      onMouseLeave={() => setHoveredDate(null)}
    >
      <div className="hw-sd-cal__head">
        <div className="hw-sd-cal__month-group">
          <span className="hw-sd-cal__month" aria-live="polite" aria-atomic="true">
            {MONTHS[viewMonth]} {viewYear}
          </span>
          {!isViewingCurrentMonth ? (
            <button
              type="button"
              className="hw-sd-text-link"
              disabled={disabled}
              onClick={jumpToToday}
            >
              Today
            </button>
          ) : null}
        </div>
        <div className="hw-sd-cal__navs">
          <button
            type="button"
            className="hw-sd-cal__nav"
            aria-label="Previous month"
            title="Previous month"
            disabled={disabled}
            onClick={prevMonth}
          >
            ‹
          </button>
          <button
            type="button"
            className="hw-sd-cal__nav"
            aria-label="Next month"
            title="Next month"
            disabled={disabled}
            onClick={nextMonth}
          >
            ›
          </button>
        </div>
      </div>

      <div className="hw-sd-cal__weekdays" aria-hidden="true">
        {DAYS.map((day) => (
          <span key={day} className="hw-sd-cal__weekday">
            {day}
          </span>
        ))}
      </div>

      <div className="hw-sd-cal__days" ref={gridRef}>
        {Array.from({ length: firstDayOfMonth }, (_, i) => (
          <span key={`empty-${i}`} className="hw-sd-cal__empty" aria-hidden="true" />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const cellDate = new Date(viewYear, viewMonth, day, 0, 0, 0, 0);
          const cellTime = cellDate.getTime();
          const isPast = cellTime < effectiveMinDay.getTime();
          const isToday = cellTime === todayStart.getTime();
          const isStart = cellTime === startDay.getTime();
          const isEnd = dueDay !== null && cellTime === dueDay.getTime();
          const isSingleDay = isStart && isEnd;
          const isInRange =
            dueDay !== null && cellTime > startDay.getTime() && cellTime < dueDay.getTime();
          const isInPreview =
            !isPast &&
            previewBounds !== null &&
            cellTime > previewBounds.from &&
            cellTime <= previewBounds.to &&
            !isStart &&
            !isEnd &&
            !isInRange;
          const colIndex = (firstDayOfMonth + i) % 7;

          const classes = ['hw-sd-cal__day'];
          if (isToday) classes.push('is-today');
          if (isSingleDay) {
            classes.push('is-single');
          } else if (isStart) {
            classes.push('is-start');
            if (!dueDay) classes.push('is-start-only');
          } else if (isEnd) {
            classes.push('is-end');
          }
          if (isInRange) classes.push('is-in-range');
          if (isInPreview) classes.push('is-preview');
          if (colIndex === 0) classes.push('is-week-start');
          if (colIndex === 6) classes.push('is-week-end');

          const statusLabel = isSingleDay
            ? 'Start and due date'
            : isStart
              ? 'Start date'
              : isEnd
                ? 'Due date'
                : isInRange
                  ? 'Within assignment window'
                  : undefined;
          const fullDateLabel = `${day} ${MONTHS[viewMonth]} ${viewYear}${statusLabel ? ` (${statusLabel})` : ''}`;

          return (
            <button
              key={day}
              type="button"
              data-day-key={dayKey(cellDate)}
              tabIndex={!isPast && day === activeTabDay ? 0 : -1}
              disabled={disabled || isPast}
              title={fullDateLabel}
              aria-label={fullDateLabel}
              aria-pressed={isStart || isEnd}
              className={classes.join(' ')}
              onFocus={() => setFocusedDate(cellDate)}
              onKeyDown={(event) => handleDayKeyDown(event, day)}
              onMouseEnter={() => {
                if (!isPast && !disabled) setHoveredDate(cellDate);
              }}
              onClick={() => handleDaySelect(day)}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );

  const presetsFootline = (
    <div className="hw-sd-cal-foot">
      <div className="hw-sd-presets" role="group" aria-label="Quick deadline presets">
        <span className="hw-sd-presets__label">Quick</span>
        <div className="hw-sd-presets__links">
          {presets.map((preset) => {
            const active = activePresetKey === dayKey(preset.date);
            return (
              <button
                key={preset.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                aria-label={preset.label}
                title={`Set due date to ${preset.date.toLocaleDateString()} 23:59`}
                className={`hw-sd-preset-btn${active ? ' is-active' : ''}`}
                onClick={() => handlePresetClick(preset.date)}
              >
                {preset.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
      <span className="hw-sd-tz" title="Local timezone">
        {timeZoneLabel}
      </span>
    </div>
  );

  const isSameYearStart = effectiveStart.getFullYear() === todayStart.getFullYear();
  const isSameYearDue = dueDate ? dueDate.getFullYear() === todayStart.getFullYear() : true;

  const readoutsBlock = (
    <div className="hw-sd-window">
      {/* Opens / Start Readout */}
      <div
        className={`hw-sd-ep${activeEndpoint === 'start' ? ' is-active' : ''}`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('input, button')) return;
          setActiveEndpoint('start');
          setViewMonth(effectiveStart.getMonth());
          setViewYear(effectiveStart.getFullYear());
        }}
      >
        <div className="hw-sd-ep__head">
          <button
            type="button"
            className="hw-sd-ep__trigger"
            aria-label="Available From"
            aria-pressed={activeEndpoint === 'start'}
            disabled={disabled}
            onClick={() => {
              setActiveEndpoint('start');
              setViewMonth(effectiveStart.getMonth());
              setViewYear(effectiveStart.getFullYear());
            }}
          >
            <span className="hw-sd-ep__k">Opens</span>
          </button>
          {!isStartNow ? (
            <button
              type="button"
              className="hw-sd-text-link hw-sd-ep__now"
              disabled={disabled}
              onClick={handleResetStartToNow}
            >
              Now
            </button>
          ) : null}
        </div>
        <div className="hw-sd-ep__value-row">
          <span className="hw-sd-ep__v">
            {isStartNow
              ? `Now · ${formatCompactDate(effectiveStart)}`
              : isSameYearStart
                ? formatCompactDate(effectiveStart)
                : formatShortDate(effectiveStart)}
          </span>
          <input
            id={startTimeId}
            type="time"
            required
            aria-label="Available From time"
            className="hw-sd-time__input"
            value={toTimeValue(effectiveStart)}
            disabled={disabled}
            onChange={handleStartTimeChange}
          />
        </div>
      </div>

      {/* Center Duration Bridge */}
      <div className="hw-sd-arrow-col" aria-live="polite">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14m-5-5 5 5-5 5" />
        </svg>
        <span className="hw-sd-arrow-dur">
          {compactDurationText ? (
            <>
              <span className="hw-sr-only">Duration: {durationText}</span>
              <span aria-hidden="true">{compactDurationText}</span>
            </>
          ) : (
            <span aria-hidden="true">—</span>
          )}
        </span>
      </div>

      {/* Due Readout (Required) */}
      <div
        className={`hw-sd-ep${activeEndpoint === 'due' ? ' is-active' : ''}`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('input, button')) return;
          setActiveEndpoint('due');
          if (dueDate) {
            setViewMonth(dueDate.getMonth());
            setViewYear(dueDate.getFullYear());
          }
        }}
      >
        <div className="hw-sd-ep__head">
          <button
            type="button"
            className="hw-sd-ep__trigger"
            aria-label="Due Date"
            aria-pressed={activeEndpoint === 'due'}
            disabled={disabled}
            onClick={() => {
              setActiveEndpoint('due');
              if (dueDate) {
                setViewMonth(dueDate.getMonth());
                setViewYear(dueDate.getFullYear());
              }
            }}
          >
            <span className="hw-sd-ep__k">Due</span>
          </button>
          {dueDate ? (
            <button
              type="button"
              className="hw-sd-muted-action hw-sd-ep__now"
              disabled={disabled}
              onClick={() => {
                onDueDateChange(null);
                setActiveEndpoint('due');
              }}
            >
              Clear
            </button>
          ) : null}
        </div>
        <div className="hw-sd-ep__value-row">
          <span className={`hw-sd-ep__v${!dueDate ? ' is-placeholder' : ''}`}>
            {dueDate
              ? isSameYearDue
                ? formatCompactDate(dueDate)
                : formatShortDate(dueDate)
              : 'Choose a date'}
          </span>
          <input
            id={dueTimeId}
            type="time"
            required={Boolean(dueDate)}
            aria-label="Due Date time"
            title={dueDate ? 'Due Date time' : 'Choose a due date first'}
            className={`hw-sd-time__input${!dueDate ? ' is-muted' : ''}`}
            value={dueDate ? toTimeValue(dueDate) : '23:59'}
            disabled={disabled || !dueDate}
            onChange={handleDueTimeChange}
          />
        </div>
      </div>
    </div>
  );

  return (
    <div
      className={`hw-sd-schedule hw-sd-schedule--${layout}`}
      data-testid="schedule-range-calendar"
    >
      {layout === 'side-by-side' ? (
        <div className="hw-sd-schedule__side-grid">
          <div className="hw-sd-schedule__side-left">
            {readoutsBlock}
            {presetsFootline}
          </div>
          <div className="hw-sd-schedule__side-right">{calendarBlock}</div>
        </div>
      ) : (
        <>
          {readoutsBlock}
          {calendarBlock}
          {presetsFootline}
        </>
      )}

      {error ? (
        <div role="alert" className="hw-banner hw-banner--error">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export default ScheduleRangeCalendar;

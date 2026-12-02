/**
 * DateTimeCalendar — Shared visual calendar + time picker
 *
 * Pure HTML/CSS/React — NO Mantine.
 * Uses viewport-clamped fixed positioning (escapes modal overflow without
 * breaking DOM/keyboard order) and supports field-specific defaultTime.
 */

import { useState, useRef, useEffect, useLayoutEffect, useCallback, useId, type CSSProperties } from 'react';
import './DateTimeCalendar.css';

export interface DateTimeCalendarProps {
  label: string;
  value: Date | null;
  onChange: (date: Date | null) => void;
  required?: boolean;
  minDate?: Date;
  defaultTime?: { hours: number; minutes: number };
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  id?: string;
}

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const POPOVER_WIDTH = 286;
const POPOVER_FALLBACK_HEIGHT = 330;

export function DateTimeCalendar({
  label,
  value,
  onChange,
  required,
  minDate,
  defaultTime = { hours: 23, minutes: 59 },
  placeholder = 'Select date & time...',
  hint,
  disabled = false,
  id,
}: DateTimeCalendarProps) {
  const autoId = useId();
  const triggerId = id ?? `dt-trigger-${autoId}`;
  const hintId = hint ? `${triggerId}-hint` : undefined;
  const popoverId = `${triggerId}-popover`;

  const [showCalendar, setShowCalendar] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties | undefined>(undefined);
  const [viewMonth, setViewMonth] = useState(() => (value || new Date()).getMonth());
  const [viewYear, setViewYear] = useState(() => (value || new Date()).getFullYear());
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverSizeRef = useRef({ width: POPOVER_WIDTH, height: POPOVER_FALLBACK_HEIGHT });

  const isTriggerVisible = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return false;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) return false;

    let ancestor = trigger.parentElement;
    while (ancestor && ancestor !== document.body) {
      const style = window.getComputedStyle(ancestor);
      if (/(auto|scroll|hidden|clip)/.test(`${style.overflow}${style.overflowX}${style.overflowY}`)) {
        const clip = ancestor.getBoundingClientRect();
        if (rect.bottom <= clip.top || rect.top >= clip.bottom || rect.right <= clip.left || rect.left >= clip.right) {
          return false;
        }
      }
      ancestor = ancestor.parentElement;
    }
    return true;
  }, []);

  const computePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    // In jsdom getBoundingClientRect returns zeros; fall back to CSS positioning
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
      setPopoverStyle(undefined);
      return;
    }

    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const width = Math.min(popoverSizeRef.current.width || POPOVER_WIDTH, vw - 16);
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = vh - rect.bottom;
    const height = popoverSizeRef.current.height || POPOVER_FALLBACK_HEIGHT;
    const placeAbove = spaceBelow < height && rect.top > spaceBelow;
    const top = placeAbove
      ? Math.max(8, rect.top - height - 4)
      : Math.min(rect.bottom + 4, Math.max(8, vh - height - 8));

    setPopoverStyle({
      position: 'fixed',
      top: `${top}px`,
      left: `${left}px`,
      width: `${width}px`,
    });
  }, []);

  const closeCalendar = useCallback((restoreFocus = false) => {
    setShowCalendar(false);
    if (restoreFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (!showCalendar) return;
    computePosition();

    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeCalendar(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeCalendar(true);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey, true);
    window.addEventListener('resize', computePosition);
    const handleScroll = () => {
      if (!isTriggerVisible()) {
        closeCalendar(false);
        return;
      }
      computePosition();
    };
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey, true);
      window.removeEventListener('resize', computePosition);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [closeCalendar, computePosition, isTriggerVisible, showCalendar]);

  useLayoutEffect(() => {
    if (!showCalendar || !popoverRef.current) return;
    const popover = popoverRef.current;
    const measure = () => {
      const rect = popover.getBoundingClientRect();
      if (rect.height > 0 || rect.width > 0) {
        popoverSizeRef.current = {
          width: rect.width > 0 ? rect.width : popoverSizeRef.current.width,
          height: rect.height > 0 ? rect.height : popoverSizeRef.current.height,
        };
      }
      computePosition();
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(popover);
    return () => observer.disconnect();
  }, [computePosition, showCalendar]);

  useEffect(() => {
    if (value) {
      setViewMonth(value.getMonth());
      setViewYear(value.getFullYear());
    }
  }, [value]);

  const handleDayClick = useCallback(
    (day: number) => {
      const hours = value ? value.getHours() : defaultTime.hours;
      const minutes = value ? value.getMinutes() : defaultTime.minutes;
      onChange(new Date(viewYear, viewMonth, day, hours, minutes));
    },
    [viewYear, viewMonth, value, defaultTime.hours, defaultTime.minutes, onChange],
  );

  const handleTimeChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const [h, m] = e.target.value.split(':').map(Number);
      if (value) {
        const d = new Date(value);
        d.setHours(h || 0, m || 0);
        onChange(d);
      } else {
        const d = new Date();
        d.setHours(h || 0, m || 0, 0, 0);
        onChange(d);
      }
    },
    [value, onChange],
  );

  const handleClear = useCallback(() => {
    onChange(null);
  }, [onChange]);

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

  const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const isDisabledDay = (day: number): boolean => {
    if (!minDate) return false;
    const d = new Date(viewYear, viewMonth, day);
    d.setHours(0, 0, 0, 0);
    const min = new Date(minDate);
    min.setHours(0, 0, 0, 0);
    return d < min;
  };

  const isSelected = (day: number): boolean => {
    if (!value) return false;
    return value.getDate() === day && value.getMonth() === viewMonth && value.getFullYear() === viewYear;
  };

  const isToday = (day: number): boolean =>
    today.getDate() === day && today.getMonth() === viewMonth && today.getFullYear() === viewYear;

  const formattedValue = value
    ? `${value.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })} ${value.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}`
    : '';

  const timeValue = value
    ? `${value.getHours().toString().padStart(2, '0')}:${value.getMinutes().toString().padStart(2, '0')}`
    : '';

  return (
    <div ref={containerRef} className="hw-dt-picker">
      <label htmlFor={triggerId} className="hw-dt-label">
        {label}
        {required ? <span className="hw-dt-required" aria-hidden="true">*</span> : null}
      </label>

      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-required={required || undefined}
        aria-expanded={showCalendar}
        aria-controls={showCalendar ? popoverId : undefined}
        aria-haspopup="dialog"
        aria-describedby={hintId}
        className={`hw-dt-trigger${!value ? ' is-placeholder' : ''}${showCalendar ? ' is-open' : ''}`}
        onClick={() => setShowCalendar((prev) => !prev)}
      >
        <span>{formattedValue || placeholder}</span>
        <svg
          className="hw-dt-trigger-icon"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect x="2" y="3" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5 1.75V4M11 1.75V4M2 6.5H14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>

      {hint ? (
        <p id={hintId} className="hw-dt-hint">
          {hint}
        </p>
      ) : null}

      {showCalendar && !disabled ? (
        <div
          ref={popoverRef}
          id={popoverId}
          className="hw-dt-popover"
          style={popoverStyle}
          role="dialog"
          aria-label={`${label} calendar`}
        >
          <div className="hw-dt-popover-header">
            <button
              type="button"
              className="hw-dt-nav-btn"
              title="Previous month"
              onClick={(e) => {
                e.stopPropagation();
                prevMonth();
              }}
            >
              ‹
            </button>
            <span className="hw-dt-month-title">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              className="hw-dt-nav-btn"
              title="Next month"
              onClick={(e) => {
                e.stopPropagation();
                nextMonth();
              }}
            >
              ›
            </button>
          </div>

          <div className="hw-dt-weekdays">
            {DAYS.map((d) => (
              <div key={d} className="hw-dt-weekday">
                {d}
              </div>
            ))}
          </div>

          <div className="hw-dt-days">
            {Array.from({ length: firstDayOfMonth }, (_, i) => (
              <div key={`empty-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const day = i + 1;
              const dayDisabled = isDisabledDay(day);
              const selected = isSelected(day);
              const todayMark = isToday(day);
              const fullDateLabel = `${day} ${MONTHS[viewMonth]} ${viewYear}`;

              return (
                <button
                  type="button"
                  key={day}
                  disabled={dayDisabled}
                  title={fullDateLabel}
                  aria-pressed={selected}
                  className={`hw-dt-day${selected ? ' is-selected' : ''}${todayMark ? ' is-today' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!dayDisabled) handleDayClick(day);
                  }}
                >
                  {day}
                </button>
              );
            })}
          </div>

          <div className="hw-dt-popover-footer">
            <div className="hw-dt-time-wrap">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
                <path d="M8 4.75V8.25L10.5 9.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <input
                type="time"
                aria-label={`${label} time`}
                className="hw-dt-time-input"
                value={timeValue}
                onChange={handleTimeChange}
                onClick={(e) => e.stopPropagation()}
              />
            </div>

            <div className="hw-dt-footer-actions">
              {value ? (
                <button
                  type="button"
                  className="hw-dt-action-btn hw-dt-action-btn--clear"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClear();
                  }}
                >
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                className="hw-dt-action-btn hw-dt-action-btn--done"
                onClick={(e) => {
                  e.stopPropagation();
                  closeCalendar(true);
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default DateTimeCalendar;

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCalendar,
  IconCalendarPlus,
  IconChevronLeft,
  IconChevronRight,
} from '@tabler/icons-react';
import { NativeDialog } from '../../components/assignment/NativeDialog';
import {
  CLASS_SCHEDULE_MAX_OCCURRENCES,
  planClassTermExtension,
  type ClassTermPresetInput,
} from '../../services/classSchedule.domain';
import {
  createOperationId,
  extendClassTerm,
  getClassScheduleDetail,
  isClassScheduleWorkerError,
  type ClassScheduleDetailResponse,
  type StudentConflictItem,
} from '../../services/classScheduleAttendance.service';
import { addVietnamDays } from '../../services/teacherSchedule.domain';
import {
  buildVietnamMonthGrid,
  formatMonthHeading,
  getFirstOfVietnamMonth,
  getTodayVietnamKey,
  getVietnamWeekday,
  shiftVietnamMonth,
  type MonthCalendarCell,
} from '../../components/teacher-schedule/scheduleUtils';
import { getLinkedCourses } from '../../services/enrollmentManager';
import { toast } from '../../components/modern/ToastNotification';
import {
  formatVietnamDateKeyDisplay,
  type TermPresetKind,
} from './ClassScheduleSlotEditor';
import '../../components/teacher-ui/TeacherConfirmDialog.css';
import './ClassScheduleAttendanceTab.css';

export interface ExtendClassTermDialogProps {
  readonly open: boolean;
  readonly classId: string | null;
  readonly className?: string;
  readonly onClose: () => void;
  readonly onExtended: () => void;
}

const MONTH_PRESET_OPTIONS: ReadonlyArray<{ kind: '1_month' | '3_months'; label: string }> = [
  { kind: '1_month', label: '+1 mo' },
  { kind: '3_months', label: '+3 mo' },
];

const CALENDAR_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function shiftVietnamDateByMonths(dateKey: string, deltaMonths: number): string {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split('-');
  const year = Number(yearRaw) || 2026;
  const monthIndex = (Number(monthRaw) || 1) - 1;
  const day = Number(dayRaw) || 1;
  const targetFirst = new Date(Date.UTC(year, monthIndex + deltaMonths, 1, 5, 0, 0));
  const targetYear = targetFirst.getUTCFullYear();
  const targetMonthIndex = targetFirst.getUTCMonth();
  const maxDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0, 5, 0, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function supportsCssAnchorPositioning(): boolean {
  return (
    typeof CSS !== 'undefined'
    && typeof CSS.supports === 'function'
    && CSS.supports('position-area', 'block-end')
  );
}

export const ExtendClassTermDialog: React.FC<ExtendClassTermDialogProps> = ({
  open,
  classId,
  className,
  onClose,
  onExtended,
}) => {
  const formId = useId();
  const sessionsId = useId();
  const popoverId = useId();
  const rawAnchorId = useId();
  const cleanAnchorId = rawAnchorId.replace(/[^a-zA-Z0-9_-]/g, '');
  const anchorName = `--extend-cal-${cleanAnchorId}`;

  const sessionsInputRef = useRef<HTMLInputElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const dayButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const shouldFocusDayOnOpenRef = useRef(false);
  const operationIdRef = useRef<string>(createOperationId('extend'));

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClassScheduleDetailResponse | null>(null);
  const [courseLinks, setCourseLinks] = useState<Array<{ expiresAt?: number }>>([]);

  const [presetKind, setPresetKind] = useState<TermPresetKind>('1_month');
  const [sessionCount, setSessionCount] = useState<number>(12);
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [extendLinkedCourses, setExtendLinkedCourses] = useState<boolean>(true);
  const [notifyStudents, setNotifyStudents] = useState<boolean>(true);

  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [calendarMonthAnchor, setCalendarMonthAnchor] = useState<string>(() =>
    getFirstOfVietnamMonth(getTodayVietnamKey()),
  );
  const [focusedDayKey, setFocusedDayKey] = useState<string>('');
  const [fallbackPos, setFallbackPos] = useState<{ top: number; left: number } | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sharedConflict, setSharedConflict] = useState<StudentConflictItem[] | null>(null);

  const todayKey = useMemo(() => getTodayVietnamKey(), []);

  const loadDetail = useCallback(async () => {
    if (!open || !classId) return;
    setLoading(true);
    setLoadError(null);
    setError(null);
    setSharedConflict(null);
    setPresetKind('1_month');
    setSessionCount(12);
    setCustomEndDate('');
    setExtendLinkedCourses(true);
    setNotifyStudents(true);
    setDatePickerOpen(false);
    operationIdRef.current = createOperationId('extend');

    try {
      const [scheduleDetail, fallbackLinks] = await Promise.all([
        getClassScheduleDetail(classId),
        getLinkedCourses(classId).catch(() => []),
      ]);
      setDetail(scheduleDetail);
      const links =
        Array.isArray(scheduleDetail.linkedCourses) && scheduleDetail.linkedCourses.length > 0
          ? scheduleDetail.linkedCourses
          : fallbackLinks;
      setCourseLinks(links);
    } catch (err) {
      console.error('Error loading class for extension:', err);
      setLoadError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not load class schedule details.',
      );
    } finally {
      setLoading(false);
    }
  }, [classId, open]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    if (!open) {
      setDatePickerOpen(false);
    }
  }, [open]);

  const presetInput = useMemo<ClassTermPresetInput>(() => {
    switch (presetKind) {
      case '1_month':
        return { kind: '1_month' };
      case '3_months':
        return { kind: '3_months' };
      case 'n_sessions':
        return { kind: 'n_sessions', count: sessionCount };
      case 'custom':
        return { kind: 'custom', endDate: customEndDate };
    }
  }, [customEndDate, presetKind, sessionCount]);

  const planPreview = useMemo(() => {
    if (!detail || !detail.term) return null;
    return planClassTermExtension({
      classId: detail.classId,
      className: detail.name,
      teacherId: detail.ownerUid,
      currentStatus: detail.status,
      oldTerm: detail.term,
      existingClassEvents: detail.events,
      slots: detail.slots.length > 0 ? detail.slots : undefined,
      preset: presetKind === 'custom' ? undefined : presetInput,
      customEndDate: presetKind === 'custom' ? customEndDate : undefined,
      notifyStudents,
    });
  }, [customEndDate, detail, notifyStudents, presetInput, presetKind]);

  const expiringLinkedCoursesCount = useMemo(() => {
    if (!planPreview || !planPreview.ok) return 0;
    const targetEndAtMs = planPreview.term.endAtMs;
    return courseLinks.filter(
      (link) =>
        typeof link.expiresAt === 'number'
        && Number.isFinite(link.expiresAt)
        && link.expiresAt > 0
        && link.expiresAt < targetEndAtMs,
    ).length;
  }, [courseLinks, planPreview]);

  const datePickerValue =
    presetKind === 'custom'
      ? customEndDate || (detail?.term?.endDate ?? '')
      : planPreview?.ok
        ? planPreview.term.endDate
        : (detail?.term?.endDate ?? '');

  const currentTermEndDate = detail?.term?.endDate ?? '';
  const minSelectableDate = useMemo(
    () => (currentTermEndDate ? addVietnamDays(currentTermEndDate, 1) : ''),
    [currentTermEndDate],
  );

  const slotWeekdaySet = useMemo(() => {
    const set = new Set<number>();
    for (const slot of detail?.slots ?? []) {
      for (const weekday of slot.weekdays) {
        set.add(weekday);
      }
    }
    return set;
  }, [detail?.slots]);

  const monthCells = useMemo(
    () => buildVietnamMonthGrid(calendarMonthAnchor, todayKey),
    [calendarMonthAnchor, todayKey],
  );

  const monthRows = useMemo(() => {
    const rows: MonthCalendarCell[][] = [];
    for (let i = 0; i < monthCells.length; i += 7) {
      rows.push(monthCells.slice(i, i + 7));
    }
    return rows;
  }, [monthCells]);

  const firstEnabledCellKey = useMemo(() => {
    if (!currentTermEndDate) return '';
    return monthCells.find((cell) => cell.dayKey > currentTermEndDate)?.dayKey ?? '';
  }, [currentTermEndDate, monthCells]);

  const activeFocusDayKey = useMemo(() => {
    if (
      focusedDayKey
      && focusedDayKey > currentTermEndDate
      && monthCells.some((cell) => cell.dayKey === focusedDayKey)
    ) {
      return focusedDayKey;
    }
    if (
      datePickerValue
      && datePickerValue > currentTermEndDate
      && monthCells.some((cell) => cell.dayKey === datePickerValue)
    ) {
      return datePickerValue;
    }
    return firstEnabledCellKey;
  }, [currentTermEndDate, datePickerValue, firstEnabledCellKey, focusedDayKey, monthCells]);

  const handleSelectPreset = (kind: TermPresetKind) => {
    setPresetKind(kind);
    setDatePickerOpen(false);
    setError(null);
    setSharedConflict(null);
    operationIdRef.current = createOperationId('extend');
    if (kind === 'custom' && !customEndDate && planPreview?.ok) {
      setCustomEndDate(planPreview.term.endDate);
    }
  };

  const closeDatePicker = useCallback((restoreFocus: boolean) => {
    setDatePickerOpen(false);
    if (restoreFocus) {
      triggerBtnRef.current?.focus();
    }
  }, []);

  const handleToggleDatePicker = () => {
    if (busy || !detail?.term) return;
    if (datePickerOpen) {
      closeDatePicker(true);
      return;
    }
    const anchorTarget = datePickerValue || detail.term.endDate;
    setCalendarMonthAnchor(getFirstOfVietnamMonth(anchorTarget));
    const initialFocus =
      datePickerValue && datePickerValue > detail.term.endDate
        ? datePickerValue
        : addVietnamDays(detail.term.endDate, 1);
    setFocusedDayKey(initialFocus);
    shouldFocusDayOnOpenRef.current = true;
    setDatePickerOpen(true);
  };

  const handlePickCalendarDate = useCallback(
    (dayKey: string) => {
      if (!currentTermEndDate || dayKey <= currentTermEndDate) return;
      setCustomEndDate(dayKey);
      setPresetKind('custom');
      setError(null);
      setSharedConflict(null);
      operationIdRef.current = createOperationId('extend');
      setDatePickerOpen(false);
      triggerBtnRef.current?.focus();
    },
    [currentTermEndDate],
  );

  const moveCalendarFocus = useCallback(
    (nextDayKey: string) => {
      if (!minSelectableDate) return;
      const clamped = nextDayKey < minSelectableDate ? minSelectableDate : nextDayKey;
      setFocusedDayKey(clamped);
      const nextAnchor = getFirstOfVietnamMonth(clamped);
      if (nextAnchor !== calendarMonthAnchor) {
        setCalendarMonthAnchor(nextAnchor);
      }
      requestAnimationFrame(() => {
        dayButtonRefs.current.get(clamped)?.focus();
      });
    },
    [calendarMonthAnchor, minSelectableDate],
  );

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const baseDay = activeFocusDayKey || minSelectableDate;
    if (!baseDay) return;

    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        moveCalendarFocus(addVietnamDays(baseDay, -1));
        break;
      case 'ArrowRight':
        event.preventDefault();
        moveCalendarFocus(addVietnamDays(baseDay, 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveCalendarFocus(addVietnamDays(baseDay, -7));
        break;
      case 'ArrowDown':
        event.preventDefault();
        moveCalendarFocus(addVietnamDays(baseDay, 7));
        break;
      case 'PageUp':
        event.preventDefault();
        moveCalendarFocus(shiftVietnamDateByMonths(baseDay, -1));
        break;
      case 'PageDown':
        event.preventDefault();
        moveCalendarFocus(shiftVietnamDateByMonths(baseDay, 1));
        break;
      case 'Enter':
      case ' ': {
        if (event.target instanceof HTMLButtonElement && !event.target.disabled) {
          event.preventDefault();
          const dayAttr = event.target.getAttribute('data-day-key');
          if (dayAttr) {
            handlePickCalendarDate(dayAttr);
          }
        }
        break;
      }
      default:
        break;
    }
  };

  // Top-layer showPopover / hidePopover + non-anchor JS viewport-clamped positioning fallback
  useLayoutEffect(() => {
    if (!datePickerOpen) {
      setFallbackPos(null);
      return undefined;
    }

    const el = popoverRef.current as
      | (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
      | null;
    if (!el) return undefined;

    try {
      if (typeof el.showPopover === 'function') {
        el.showPopover();
      }
    } catch {
      // Guard for JSDOM or browsers where popover is already open/unsupported
    }

    const updateFallbackPos = () => {
      if (supportsCssAnchorPositioning()) {
        setFallbackPos(null);
        return;
      }
      const trigger = triggerBtnRef.current;
      const pop = popoverRef.current;
      if (!trigger || !pop) return;
      const tRect = trigger.getBoundingClientRect();
      const pRect = pop.getBoundingClientRect();
      const vw = window.innerWidth || 1200;
      const vh = window.innerHeight || 800;
      const popW = pRect.width || Math.min(304, vw - 24);
      const popH = pRect.height || 332;
      const gap = 6;
      const fitsBelow = tRect.bottom + gap + popH <= vh - 12;
      const top = fitsBelow
        ? Math.max(12, Math.min(tRect.bottom + gap, vh - popH - 12))
        : Math.max(12, tRect.top - gap - popH);
      const left = Math.max(12, Math.min(tRect.left, vw - popW - 12));
      setFallbackPos({ top, left });
    };

    updateFallbackPos();
    const useJsFallback = !supportsCssAnchorPositioning();
    if (useJsFallback) {
      window.addEventListener('resize', updateFallbackPos);
      window.addEventListener('scroll', updateFallbackPos, true);
    }

    return () => {
      if (useJsFallback) {
        window.removeEventListener('resize', updateFallbackPos);
        window.removeEventListener('scroll', updateFallbackPos, true);
      }
      try {
        if (typeof el.hidePopover === 'function') {
          el.hidePopover();
        }
      } catch {
        // Ignore if already closed
      }
    };
  }, [datePickerOpen]);

  // Focus the active day button once when opening the calendar popover
  useEffect(() => {
    if (!datePickerOpen || !shouldFocusDayOnOpenRef.current) return;
    shouldFocusDayOnOpenRef.current = false;
    const targetKey = activeFocusDayKey || firstEnabledCellKey;
    if (targetKey) {
      dayButtonRefs.current.get(targetKey)?.focus({ preventScroll: true });
    }
  }, [activeFocusDayKey, datePickerOpen, firstEnabledCellKey]);

  // Capture-phase Escape (closes ONLY calendar popover, keeps NativeDialog open) + outside pointerdown dismiss
  useEffect(() => {
    if (!datePickerOpen) return undefined;

    const handleKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeDatePicker(true);
    };

    const handlePointerDownOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (triggerBtnRef.current?.contains(target)) return;
      closeDatePicker(false);
    };

    window.addEventListener('keydown', handleKeyDownCapture, true);
    window.addEventListener('pointerdown', handlePointerDownOutside, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDownCapture, true);
      window.removeEventListener('pointerdown', handlePointerDownOutside, true);
    };
  }, [closeDatePicker, datePickerOpen]);

  const popoverStyle = useMemo<React.CSSProperties>(() => {
    const base = { positionAnchor: anchorName } as React.CSSProperties;
    if (fallbackPos) {
      return {
        ...base,
        top: `${fallbackPos.top}px`,
        left: `${fallbackPos.left}px`,
      };
    }
    return base;
  }, [anchorName, fallbackPos]);

  const triggerStyle = useMemo<React.CSSProperties>(
    () => ({ anchorName } as React.CSSProperties),
    [anchorName],
  );

  const submitExtension = async (override: boolean) => {
    if (!classId || !detail || !detail.term) return;
    if (!planPreview || !planPreview.ok) {
      setError(planPreview ? planPreview.message : 'This class does not have a term to extend.');
      return;
    }

    setBusy(true);
    setDatePickerOpen(false);
    setError(null);
    try {
      const response = await extendClassTerm(classId, {
        operationId: operationIdRef.current,
        preset: presetKind === 'custom' ? undefined : presetInput,
        customEndDate: presetKind === 'custom' ? customEndDate : undefined,
        extendLinkedCourses: expiringLinkedCoursesCount > 0 && extendLinkedCourses,
        notifyStudents,
        override,
      });

      const endDisplay = formatVietnamDateKeyDisplay(response.term.endDate);
      if (response.extendedCourseLinksCount > 0) {
        const count = response.extendedCourseLinksCount;
        toast.success(
          `Extended class through ${endDisplay} and updated ${count} linked ${count === 1 ? 'course' : 'courses'}.`,
        );
      } else {
        toast.success(`Extended class through ${endDisplay}.`);
      }

      onExtended();
      onClose();
    } catch (err) {
      if (isClassScheduleWorkerError(err) && err.code === 'SHARED_CONFLICT') {
        operationIdRef.current = createOperationId('extend');
        setSharedConflict(err.conflicts ?? (err.conflict ? [err.conflict] : []));
        setError(err.message);
        return;
      }
      if (isClassScheduleWorkerError(err) && err.status === 409) {
        operationIdRef.current = createOperationId('extend');
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not extend the class term.';
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await submitExtension(false);
  };

  const handleClose = useCallback(() => {
    if (busy) return;
    setDatePickerOpen(false);
    onClose();
  }, [busy, onClose]);

  const resolvedName = detail?.name || className || 'Class';
  const currentEndLabel = detail?.term ? formatVietnamDateKeyDisplay(detail.term.endDate) : '—';

  return (
    <NativeDialog
      opened={open}
      onClose={handleClose}
      title="Extend Class Term"
      subtitle={detail?.term ? `${resolvedName} · Current end ${currentEndLabel}` : resolvedName}
      size="sm"
      busy={busy}
      closeOnBackdropClick={!datePickerOpen}
      className="teacher-modal-dialog"
      footerEndAligned
      footer={
        <div className="teacher-confirm-dialog__actions">
          <button
            type="button"
            className="teacher-confirm-dialog__btn"
            disabled={busy}
            onClick={handleClose}
          >
            Cancel
          </button>
          {sharedConflict ? (
            <button
              type="button"
              className="teacher-confirm-dialog__btn is-primary"
              disabled={busy}
              onClick={() => void submitExtension(true)}
            >
              {busy ? 'Extending...' : 'Extend anyway'}
            </button>
          ) : (
            <button
              type="submit"
              form={formId}
              className="teacher-confirm-dialog__btn is-primary"
              disabled={loading || Boolean(loadError) || !planPreview?.ok || busy}
            >
              {busy ? 'Extending...' : 'Extend Term'}
            </button>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="tc-reuse-loading">Loading class term...</div>
      ) : loadError ? (
        <div className="tc-dialog-alert" role="alert">
          <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      ) : !detail?.term ? (
        <div className="tc-dialog-alert" role="alert">
          <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
          <span>This class does not have a schedule term yet. Set up its timetable first.</span>
        </div>
      ) : (
        <form id={formId} className="tc-create-form" onSubmit={handleSubmit} noValidate>
          {error ? (
            <div className={sharedConflict ? 'tc-reuse-conflict-banner' : 'tc-dialog-alert'} role="alert">
              {sharedConflict ? (
                <>
                  <div className="tc-reuse-conflict-banner__head">
                    <IconAlertTriangle size={15} stroke={1.9} aria-hidden="true" />
                    <strong>Student timetable conflict</strong>
                  </div>
                  <p className="tc-reuse-conflict-banner__detail">{error}</p>
                </>
              ) : (
                <>
                  <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
                  <span>{error}</span>
                </>
              )}
            </div>
          ) : null}

          <div className="tc-sched-editor__section csa-extend-section">
            <div className="tc-sched-editor__head">
              <span className="tc-sched-editor__label">Extend by</span>
            </div>

            <div className="csa-extend-presets" role="group" aria-label="Extension presets">
              {MONTH_PRESET_OPTIONS.map((option) => {
                const selected = presetKind === option.kind;
                return (
                  <button
                    key={option.kind}
                    type="button"
                    className={`csa-extend-preset-btn${selected ? ' is-selected' : ''}`}
                    aria-pressed={selected}
                    disabled={busy}
                    onClick={() => handleSelectPreset(option.kind)}
                  >
                    {option.label}
                  </button>
                );
              })}

              <div
                className={`csa-extend-sessions-chip${presetKind === 'n_sessions' ? ' is-selected' : ''}${busy ? ' is-disabled' : ''}`}
                data-testid="tc-extend-sessions-chip"
                onClick={() => {
                  if (busy) return;
                  if (presetKind !== 'n_sessions') {
                    handleSelectPreset('n_sessions');
                  }
                  sessionsInputRef.current?.focus();
                }}
              >
                <span className="csa-extend-sessions-chip__affix" aria-hidden="true">+</span>
                <input
                  ref={sessionsInputRef}
                  id={sessionsId}
                  type="number"
                  min={1}
                  max={CLASS_SCHEDULE_MAX_OCCURRENCES}
                  step={1}
                  inputMode="numeric"
                  aria-label="Added sessions"
                  className="csa-extend-sessions-input tc-tabular"
                  data-testid="tc-extend-sessions-input"
                  value={Number.isNaN(sessionCount) ? '' : sessionCount}
                  disabled={busy}
                  onFocus={() => {
                    if (presetKind !== 'n_sessions') {
                      handleSelectPreset('n_sessions');
                    }
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (presetKind !== 'n_sessions') {
                      handleSelectPreset('n_sessions');
                    }
                  }}
                  onChange={(event) => {
                    const raw = event.currentTarget.value;
                    setPresetKind('n_sessions');
                    setDatePickerOpen(false);
                    setSessionCount(raw === '' ? Number.NaN : Number(raw));
                    setError(null);
                    setSharedConflict(null);
                    operationIdRef.current = createOperationId('extend');
                  }}
                />
                <label htmlFor={sessionsId} className="csa-extend-sessions-chip__affix">
                  sessions
                </label>
              </div>
            </div>

            <div className="csa-extend-preview-wrap">
              {planPreview?.ok ? (
                <button
                  ref={triggerBtnRef}
                  type="button"
                  className={`csa-extend-preview-btn${presetKind === 'custom' ? ' is-custom' : ''}${datePickerOpen ? ' is-open' : ''}`}
                  data-testid="tc-extend-preview"
                  aria-expanded={datePickerOpen}
                  aria-controls={popoverId}
                  style={triggerStyle}
                  disabled={busy}
                  onClick={handleToggleDatePicker}
                >
                  <IconCalendarPlus size={16} stroke={1.85} aria-hidden="true" className="csa-extend-preview-btn__icon" />
                  <span className="csa-extend-preview-btn__copy">
                    <span className="csa-extend-preview-btn__date">
                      New end date: {formatVietnamDateKeyDisplay(planPreview.term.endDate)}
                    </span>
                    <span className="csa-extend-preview-btn__meta tc-tabular">
                      +{planPreview.addedSessionCount}{' '}
                      {planPreview.addedSessionCount === 1 ? 'session' : 'sessions'} ·{' '}
                      {planPreview.totalRegularCount} total
                    </span>
                  </span>
                  <span className="csa-extend-preview-btn__cue">
                    <span>Pick date</span>
                    <IconCalendar size={14} stroke={1.85} aria-hidden="true" />
                  </span>
                </button>
              ) : planPreview ? (
                <button
                  ref={triggerBtnRef}
                  type="button"
                  className={`csa-extend-preview-btn is-error${datePickerOpen ? ' is-open' : ''}`}
                  role="status"
                  data-testid="tc-extend-preview-error"
                  aria-expanded={datePickerOpen}
                  aria-controls={popoverId}
                  style={triggerStyle}
                  disabled={busy}
                  onClick={handleToggleDatePicker}
                >
                  <IconAlertCircle size={16} stroke={1.85} aria-hidden="true" className="csa-extend-preview-btn__icon" />
                  <span className="csa-extend-preview-btn__copy">
                    <span className="csa-extend-preview-btn__date">{planPreview.message}</span>
                  </span>
                  <span className="csa-extend-preview-btn__cue">
                    <span>Pick date</span>
                    <IconCalendar size={14} stroke={1.85} aria-hidden="true" />
                  </span>
                </button>
              ) : null}

              {datePickerOpen ? (
                <div
                  ref={popoverRef}
                  id={popoverId}
                  {...({ popover: 'manual' } as Record<string, string>)}
                  className="csa-extend-cal-popover is-open"
                  data-testid="tc-extend-date-popover"
                  style={popoverStyle}
                >
                  <div className="csa-extend-cal__rail">
                    <span className="csa-extend-cal__month" data-testid="tc-extend-cal-month">
                      {formatMonthHeading(calendarMonthAnchor)}
                    </span>
                    <div className="csa-extend-cal__nav-group">
                      <button
                        type="button"
                        className="csa-extend-cal__nav-btn"
                        aria-label="Previous month"
                        onClick={() => setCalendarMonthAnchor((prev) => shiftVietnamMonth(prev, -1))}
                      >
                        <IconChevronLeft size={15} stroke={1.9} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="csa-extend-cal__nav-btn"
                        aria-label="Next month"
                        onClick={() => setCalendarMonthAnchor((prev) => shiftVietnamMonth(prev, 1))}
                      >
                        <IconChevronRight size={15} stroke={1.9} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="csa-extend-cal__plate">
                    <div className="csa-extend-cal__weekdays" aria-hidden="true">
                      {CALENDAR_WEEKDAYS.map((dayLabel) => (
                        <span key={dayLabel} className="csa-extend-cal__weekday">
                          {dayLabel}
                        </span>
                      ))}
                    </div>

                    <div
                      className="csa-extend-cal__grid"
                      role="grid"
                      aria-label="Choose new term end date"
                      onKeyDown={handleGridKeyDown}
                    >
                      {monthRows.map((week, rowIndex) => (
                        <div key={`week-${calendarMonthAnchor}-${rowIndex}`} role="row" className="csa-extend-cal__row">
                          {week.map((cell) => {
                            const isDisabled = cell.dayKey <= currentTermEndDate;
                            const isCurrentEnd = cell.dayKey === currentTermEndDate;
                            const isSelected = Boolean(datePickerValue && cell.dayKey === datePickerValue && !isDisabled);
                            const isInRange = Boolean(
                              datePickerValue
                              && cell.dayKey > currentTermEndDate
                              && cell.dayKey < datePickerValue,
                            );
                            const hasClassDot =
                              !isDisabled && slotWeekdaySet.has(getVietnamWeekday(cell.dayKey));
                            const isTabStop = !isDisabled && cell.dayKey === activeFocusDayKey;

                            const cellClasses = [
                              'csa-extend-cal__day',
                              !cell.isCurrentMonth ? 'is-outside' : '',
                              isCurrentEnd ? 'is-current-end' : '',
                              isInRange ? 'is-in-range' : '',
                              isSelected ? 'is-selected' : '',
                              cell.isToday ? 'is-today' : '',
                            ]
                              .filter(Boolean)
                              .join(' ');

                            return (
                              <div key={cell.dayKey} role="gridcell" className="csa-extend-cal__cell">
                                <button
                                  ref={(node) => {
                                    if (node) {
                                      dayButtonRefs.current.set(cell.dayKey, node);
                                    } else {
                                      dayButtonRefs.current.delete(cell.dayKey);
                                    }
                                  }}
                                  type="button"
                                  className={cellClasses}
                                  data-testid={`tc-extend-day-${cell.dayKey}`}
                                  data-day-key={cell.dayKey}
                                  disabled={isDisabled}
                                  aria-selected={isSelected}
                                  aria-label={formatVietnamDateKeyDisplay(cell.dayKey)}
                                  title={isCurrentEnd ? 'Current term end' : undefined}
                                  tabIndex={isTabStop ? 0 : -1}
                                  onFocus={() => {
                                    if (!isDisabled) {
                                      setFocusedDayKey(cell.dayKey);
                                    }
                                  }}
                                  onClick={() => handlePickCalendarDate(cell.dayKey)}
                                >
                                  <span className="csa-extend-cal__day-num tc-tabular">
                                    {cell.dayNumber}
                                  </span>
                                  <span
                                    className={`csa-extend-cal__dot${hasClassDot ? ' is-visible' : ''}`}
                                    aria-hidden="true"
                                  />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="csa-extend-cal__footer">
                    <span className="csa-extend-cal__hint">After {currentEndLabel}</span>
                    <button
                      type="button"
                      className="csa-extend-cal__close"
                      onClick={() => closeDatePicker(true)}
                    >
                      Close
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="tc-toggle-group">
            {expiringLinkedCoursesCount > 0 ? (
              <label className="tc-toggle-row" data-testid="tc-extend-linked-courses-toggle">
                <input
                  type="checkbox"
                  checked={extendLinkedCourses}
                  disabled={busy}
                  onChange={(event) => {
                    setExtendLinkedCourses(event.currentTarget.checked);
                    operationIdRef.current = createOperationId('extend');
                  }}
                />
                <span>
                  <strong>
                    Also extend {expiringLinkedCoursesCount} linked{' '}
                    {expiringLinkedCoursesCount === 1 ? 'course' : 'courses'}
                  </strong>
                  <small>Aligns expiring course access to the new term end date.</small>
                </span>
              </label>
            ) : null}

            <label className="tc-toggle-row">
              <input
                type="checkbox"
                checked={notifyStudents}
                disabled={busy}
                onChange={(event) => {
                  setNotifyStudents(event.currentTarget.checked);
                  operationIdRef.current = createOperationId('extend');
                }}
              />
              <span>
                <strong>Notify students</strong>
                <small>Sends an in-app schedule update to enrolled students.</small>
              </span>
            </label>
          </div>
        </form>
      )}
    </NativeDialog>
  );
};

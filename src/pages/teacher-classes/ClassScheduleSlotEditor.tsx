import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  IconAlertCircle,
  IconCalendarEvent,
  IconCopy,
  IconMapPin,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import type { ClassScheduleSlot, Weekday } from '../../types/class.types';
import {
  buildClassScheduleSummary,
  CLASS_SCHEDULE_MAX_OCCURRENCES,
  CLASS_SCHEDULE_MAX_SLOTS,
  computeTermEndDateFromPreset,
  type ClassTermPresetInput,
  type ComputeTermEndDateOptions,
  type ComputeTermEndDateResult,
} from '../../services/classSchedule.domain';
import { vietnamDateKeyFromMs } from '../../services/teacherSchedule.domain';
import './ClassScheduleAttendanceTab.css';

export type TermPresetKind = '1_month' | '3_months' | 'n_sessions' | 'custom';

export interface ClassTermEditorState {
  startDate: string;
  presetKind: TermPresetKind;
  sessionCount: number;
  customEndDate: string;
}

const WEEKDAY_BUTTONS: ReadonlyArray<{
  day: Weekday;
  short: string;
  letter: string;
  full: string;
}> = [
  { day: 1, short: 'Mon', letter: 'M', full: 'Monday' },
  { day: 2, short: 'Tue', letter: 'T', full: 'Tuesday' },
  { day: 3, short: 'Wed', letter: 'W', full: 'Wednesday' },
  { day: 4, short: 'Thu', letter: 'T', full: 'Thursday' },
  { day: 5, short: 'Fri', letter: 'F', full: 'Friday' },
  { day: 6, short: 'Sat', letter: 'S', full: 'Saturday' },
  { day: 0, short: 'Sun', letter: 'S', full: 'Sunday' },
];

const DURATION_OPTIONS = [30, 45, 60, 75, 90, 105, 120, 150, 180] as const;

const PRESET_OPTIONS: ReadonlyArray<{ kind: TermPresetKind; label: string }> = [
  { kind: '1_month', label: '1 mo' },
  { kind: '3_months', label: '3 mo' },
  { kind: 'n_sessions', label: 'N sessions' },
  { kind: 'custom', label: 'Custom' },
];

export function minuteToTimeString(minute: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.trunc(minute)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function timeStringToMinute(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/u.exec(value.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function formatVietnamDateKeyDisplay(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateKey);
  if (!match) return dateKey;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return dateKey;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function createDefaultScheduleSlot(slotNumber = 1): ClassScheduleSlot {
  return {
    slotId: `slot-${slotNumber}`,
    weekdays: slotNumber === 1 ? [1, 3, 5] : [6],
    startMinute: slotNumber === 1 ? 1080 : 540, // 18:00 or 09:00
    durationMinutes: 90,
  };
}

export function createDefaultTermEditorState(nowMs = Date.now()): ClassTermEditorState {
  const todayKey = vietnamDateKeyFromMs(nowMs);
  return {
    startDate: todayKey,
    presetKind: '3_months',
    sessionCount: 24,
    customEndDate: '',
  };
}

export function buildPresetInput(state: ClassTermEditorState): ClassTermPresetInput {
  switch (state.presetKind) {
    case '1_month':
      return { kind: '1_month' };
    case '3_months':
      return { kind: '3_months' };
    case 'n_sessions':
      return { kind: 'n_sessions', count: state.sessionCount };
    case 'custom':
      return { kind: 'custom', endDate: state.customEndDate };
  }
}

export function resolveTermPreview(
  termState: ClassTermEditorState,
  slots: ClassScheduleSlot[],
  options: ComputeTermEndDateOptions = {},
): ComputeTermEndDateResult {
  return computeTermEndDateFromPreset(
    termState.startDate,
    slots,
    buildPresetInput(termState),
    options,
  );
}

function nextUniqueSlotId(existing: readonly ClassScheduleSlot[]): string {
  const used = new Set(existing.map((s) => s.slotId));
  let idx = existing.length + 1;
  while (used.has(`slot-${idx}`)) {
    idx += 1;
  }
  return `slot-${idx}`;
}

function pickDuplicateWeekdays(
  source: ClassScheduleSlot,
  allSlots: readonly ClassScheduleSlot[],
): Weekday[] {
  const used = new Set<Weekday>();
  for (const slot of allSlots) {
    for (const day of slot.weekdays) {
      used.add(day);
    }
  }
  const preferredOrder: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];
  const unused = preferredOrder.find((day) => !used.has(day));
  if (unused !== undefined) {
    return [unused];
  }
  return source.weekdays.length > 0 ? [...source.weekdays] : [6];
}

export interface ClassScheduleSlotEditorProps {
  readonly slots: ClassScheduleSlot[];
  readonly onSlotsChange: (nextSlots: ClassScheduleSlot[]) => void;
  readonly termState: ClassTermEditorState;
  readonly onTermStateChange: (nextTerm: ClassTermEditorState) => void;
  readonly disabled?: boolean;
  readonly requireFutureOrTodayStart?: boolean;
  readonly showTermEditor?: boolean;
  readonly compact?: boolean;
  readonly todayKey?: string;
}

export const ClassScheduleSlotEditor: React.FC<ClassScheduleSlotEditorProps> = ({
  slots,
  onSlotsChange,
  termState,
  onTermStateChange,
  disabled = false,
  requireFutureOrTodayStart = true,
  showTermEditor = true,
  compact = false,
  todayKey: todayKeyProp,
}) => {
  const idPrefix = useId();
  const todayKey = todayKeyProp ?? vietnamDateKeyFromMs(Date.now());
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const bulkToolbarRef = useRef<HTMLDivElement | null>(null);

  const [expandedMetaSlotIds, setExpandedMetaSlotIds] = useState<Record<string, boolean>>({});
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);
  const [bulkRoomOpen, setBulkRoomOpen] = useState(false);
  const [bulkLocation, setBulkLocation] = useState('');
  const [bulkMeetingUrl, setBulkMeetingUrl] = useState('');
  const [bulkStatusMessage, setBulkStatusMessage] = useState('');

  const effectiveSelectedIds = useMemo(() => {
    if (slots.length < 2) return [];
    const validIds = new Set(slots.map((slot) => slot.slotId));
    return selectedSlotIds.filter((id) => validIds.has(id));
  }, [selectedSlotIds, slots]);

  const selectedSlotIdSet = useMemo(
    () => new Set(effectiveSelectedIds),
    [effectiveSelectedIds],
  );

  const selectedCount = effectiveSelectedIds.length;
  const allSelected = slots.length >= 2 && selectedCount === slots.length;
  const isIndeterminate = selectedCount > 0 && selectedCount < slots.length;

  // Prune stale selected slot IDs when slots change and close drawer when nothing is selected
  useEffect(() => {
    const validIds = new Set(slots.map((slot) => slot.slotId));
    setSelectedSlotIds((prev) => {
      if (slots.length < 2) {
        return prev.length === 0 ? prev : [];
      }
      const pruned = prev.filter((id) => validIds.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [slots]);

  useEffect(() => {
    if (selectedCount === 0 && bulkRoomOpen) {
      setBulkRoomOpen(false);
    }
  }, [bulkRoomOpen, selectedCount]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = isIndeterminate;
    }
  }, [isIndeterminate, slots.length]);

  // Roving-tabindex keyboard fallback for role="toolbar" gated on native focusgroup support
  useEffect(() => {
    if (selectedCount === 0) return undefined;
    if (typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype) {
      return undefined;
    }
    const bar = bulkToolbarRef.current;
    if (!bar) return undefined;

    const getToolbarItems = (): HTMLElement[] =>
      Array.from(bar.querySelectorAll<HTMLElement>('select, button'));

    const items = getToolbarItems();
    if (items.length === 0) return undefined;
    const currentIndex = items.findIndex((item) => item === document.activeElement);
    const initialActive = currentIndex >= 0 ? currentIndex : 0;
    items.forEach((item, idx) => {
      item.tabIndex = idx === initialActive ? 0 : -1;
    });

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const currentItems = getToolbarItems();
      if (!currentItems.includes(target)) return;
      currentItems.forEach((item) => {
        item.tabIndex = item === target ? 0 : -1;
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const currentItems = getToolbarItems();
      if (currentItems.length === 0) return;
      const activeIdx = currentItems.findIndex((item) => item === document.activeElement);
      if (activeIdx < 0) return;

      const isRtl =
        typeof window !== 'undefined' && window.getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number | null = null;

      if (event.key === 'ArrowRight') {
        const delta = isRtl ? -1 : 1;
        nextIdx = (activeIdx + delta + currentItems.length) % currentItems.length;
      } else if (event.key === 'ArrowLeft') {
        const delta = isRtl ? 1 : -1;
        nextIdx = (activeIdx + delta + currentItems.length) % currentItems.length;
      } else if (event.key === 'Home') {
        nextIdx = 0;
      } else if (event.key === 'End') {
        nextIdx = currentItems.length - 1;
      }

      if (nextIdx === null) return;
      event.preventDefault();
      currentItems.forEach((item, idx) => {
        item.tabIndex = idx === nextIdx ? 0 : -1;
      });
      currentItems[nextIdx]?.focus();
    };

    bar.addEventListener('focusin', handleFocusIn);
    bar.addEventListener('keydown', handleKeyDown);
    return () => {
      bar.removeEventListener('focusin', handleFocusIn);
      bar.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedCount]);

  const termPreview = useMemo(
    () =>
      resolveTermPreview(termState, slots, {
        requireFutureOrTodayStart,
        todayKey,
      }),
    [requireFutureOrTodayStart, slots, termState, todayKey],
  );

  const summaryLabel = useMemo(() => {
    const validForSummary = slots.filter((slot) => slot.weekdays.length > 0);
    if (validForSummary.length === 0) return '';
    return buildClassScheduleSummary(validForSummary).label;
  }, [slots]);

  const updateSlot = (index: number, patch: Partial<ClassScheduleSlot>) => {
    const next = slots.map((slot, idx) => (idx === index ? { ...slot, ...patch } : slot));
    onSlotsChange(next);
  };

  const toggleWeekday = (slotIndex: number, day: Weekday) => {
    const target = slots[slotIndex];
    if (!target) return;
    const exists = target.weekdays.includes(day);
    const nextWeekdays = exists
      ? target.weekdays.filter((d) => d !== day)
      : [...target.weekdays, day].sort((a, b) => a - b);
    updateSlot(slotIndex, { weekdays: nextWeekdays });
  };

  const handleAddSlot = () => {
    if (slots.length >= CLASS_SCHEDULE_MAX_SLOTS) return;
    const slotId = nextUniqueSlotId(slots);
    onSlotsChange([
      ...slots,
      {
        slotId,
        weekdays: [6],
        startMinute: 540,
        durationMinutes: 90,
      },
    ]);
  };

  const handleDuplicateSlot = (slotIndex: number) => {
    if (slots.length >= CLASS_SCHEDULE_MAX_SLOTS) return;
    const source = slots[slotIndex];
    if (!source) return;
    const slotId = nextUniqueSlotId(slots);
    const cloned: ClassScheduleSlot = {
      slotId,
      weekdays: pickDuplicateWeekdays(source, slots),
      startMinute: source.startMinute,
      durationMinutes: source.durationMinutes,
      ...(source.location ? { location: source.location } : {}),
      ...(source.meetingUrl ? { meetingUrl: source.meetingUrl } : {}),
    };
    const next = [...slots];
    next.splice(slotIndex + 1, 0, cloned);
    onSlotsChange(next);
  };

  const handleRemoveSlot = (slotIndex: number) => {
    if (slots.length <= 1) return;
    onSlotsChange(slots.filter((_, idx) => idx !== slotIndex));
  };

  const handleToggleSlotSelected = (slotId: string) => {
    setSelectedSlotIds((prev) =>
      prev.includes(slotId) ? prev.filter((id) => id !== slotId) : [...prev, slotId],
    );
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedSlotIds([]);
      setBulkRoomOpen(false);
    } else {
      setSelectedSlotIds(slots.map((slot) => slot.slotId));
    }
  };

  const handleClearSelection = () => {
    setSelectedSlotIds([]);
    setBulkRoomOpen(false);
  };

  const handleBulkDurationChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const parsed = Number(event.currentTarget.value);
    if (!Number.isInteger(parsed) || parsed <= 0 || selectedCount === 0) return;
    onSlotsChange(
      slots.map((slot) =>
        selectedSlotIdSet.has(slot.slotId) ? { ...slot, durationMinutes: parsed } : slot,
      ),
    );
    setBulkStatusMessage(
      `Set ${selectedCount} selected ${selectedCount === 1 ? 'time' : 'times'} to ${parsed} min.`,
    );
  };

  const handleToggleBulkRoom = () => {
    if (bulkRoomOpen) {
      setBulkRoomOpen(false);
      return;
    }
    const seed =
      slots.find(
        (slot) =>
          selectedSlotIdSet.has(slot.slotId)
          && Boolean(slot.location?.trim() || slot.meetingUrl?.trim()),
      ) ?? null;
    setBulkLocation(seed?.location ?? '');
    setBulkMeetingUrl(seed?.meetingUrl ?? '');
    setBulkRoomOpen(true);
  };

  const handleApplyBulkRoom = () => {
    if (selectedCount === 0) return;
    const nextLocation = bulkLocation.trim();
    const nextMeetingUrl = bulkMeetingUrl.trim();
    onSlotsChange(
      slots.map((slot) =>
        selectedSlotIdSet.has(slot.slotId)
          ? { ...slot, location: nextLocation, meetingUrl: nextMeetingUrl }
          : slot,
      ),
    );
    setBulkRoomOpen(false);
    setBulkStatusMessage(
      `Updated room and link for ${selectedCount} selected ${selectedCount === 1 ? 'time' : 'times'}.`,
    );
  };

  const bulkDeleteBlocked = disabled || selectedCount >= slots.length;

  const handleBulkDelete = () => {
    if (disabled || selectedCount === 0) return;
    if (selectedCount >= slots.length) {
      setBulkStatusMessage('Keep at least 1 meeting time.');
      return;
    }
    const remaining = slots.filter((slot) => !selectedSlotIdSet.has(slot.slotId));
    if (remaining.length === 0) {
      setBulkStatusMessage('Keep at least 1 meeting time.');
      return;
    }
    onSlotsChange(remaining);
    setSelectedSlotIds([]);
    setBulkRoomOpen(false);
    setBulkStatusMessage(
      `Deleted ${selectedCount} meeting ${selectedCount === 1 ? 'time' : 'times'}.`,
    );
  };

  const handleSelectPreset = (kind: TermPresetKind) => {
    if (kind === 'custom' && !termState.customEndDate && termPreview.ok) {
      onTermStateChange({
        ...termState,
        presetKind: 'custom',
        customEndDate: termPreview.endDate,
      });
      return;
    }
    onTermStateChange({ ...termState, presetKind: kind });
  };

  return (
    <div className={`tc-sched-editor${compact ? ' is-compact' : ''}`}>
      <div className="tc-sched-editor__section">
        <div className="tc-sched-editor__head">
          <span className="tc-sched-editor__label">Weekly meeting times</span>
          {slots.length < CLASS_SCHEDULE_MAX_SLOTS ? (
            <button
              type="button"
              className="tc-sched-add-btn"
              disabled={disabled}
              onClick={handleAddSlot}
            >
              <IconPlus size={14} stroke={2} aria-hidden="true" />
              <span>Add another time</span>
            </button>
          ) : null}
        </div>
        {slots.length === 1 ? (
          <p className="tc-sched-editor__hint">
            Add another time if this class meets at different hours on other days (for example, Mon/Wed 18:00 and Sat 09:00).
          </p>
        ) : null}

        <div className="tc-slot-deck" data-testid="tc-slot-deck">
          {slots.length >= 2 ? (
            <div className="tc-slot-deck__rail" data-testid="tc-slot-deck-rail">
              <div className="tc-slot-deck__select-group">
                <label className="tc-slot-deck__select-all">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    className="tc-slot-checkbox"
                    data-testid="tc-slot-select-all"
                    aria-label="Select all meeting times"
                    checked={allSelected}
                    disabled={disabled}
                    onChange={handleToggleSelectAll}
                  />
                  <span className="tc-slot-deck__select-label">
                    {selectedCount > 0
                      ? `${selectedCount} of ${slots.length} selected`
                      : 'Select times to bulk edit'}
                  </span>
                </label>
                {selectedCount > 0 ? (
                  <button
                    type="button"
                    className="tc-slot-deck__clear-btn"
                    disabled={disabled}
                    onClick={handleClearSelection}
                  >
                    Clear
                  </button>
                ) : null}
              </div>

              {selectedCount > 0 ? (
                <div
                  ref={bulkToolbarRef}
                  className="tc-slot-bulk-bar"
                  role="toolbar"
                  aria-label="Selected time group actions"
                  data-testid="tc-slot-bulk-bar"
                  {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
                >
                  <select
                    className="tc-slot-bulk-select"
                    data-testid="tc-bulk-duration-select"
                    aria-label="Set duration for selected times"
                    value=""
                    disabled={disabled}
                    onChange={handleBulkDurationChange}
                  >
                    <option value="" disabled>
                      Set duration…
                    </option>
                    {DURATION_OPTIONS.map((minutes) => (
                      <option key={minutes} value={String(minutes)}>
                        {minutes} min
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    className={`tc-slot-bulk-btn${bulkRoomOpen ? ' is-open' : ''}`}
                    data-testid="tc-bulk-room-toggle"
                    aria-expanded={bulkRoomOpen}
                    disabled={disabled}
                    onClick={handleToggleBulkRoom}
                  >
                    <IconMapPin size={14} stroke={1.85} aria-hidden="true" />
                    <span>Room / Link</span>
                  </button>

                  <button
                    type="button"
                    className={`tc-slot-bulk-btn is-danger${bulkDeleteBlocked ? ' is-blocked' : ''}`}
                    data-testid="tc-bulk-delete"
                    aria-disabled={bulkDeleteBlocked ? 'true' : undefined}
                    title={
                      selectedCount >= slots.length
                        ? 'Keep at least 1 meeting time'
                        : `Delete ${selectedCount} selected ${selectedCount === 1 ? 'time' : 'times'}`
                    }
                    onClick={handleBulkDelete}
                  >
                    <IconTrash size={14} stroke={1.85} aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {slots.length >= 2 && bulkRoomOpen && selectedCount > 0 ? (
            <div className="tc-bulk-room-drawer" data-testid="tc-bulk-room-drawer">
              <div className="tc-bulk-room-drawer__fields">
                <div className="tc-slot-meta-field">
                  <label htmlFor={`${idPrefix}-bulk-loc`}>Location</label>
                  <input
                    id={`${idPrefix}-bulk-loc`}
                    type="text"
                    maxLength={200}
                    placeholder="Room 204"
                    value={bulkLocation}
                    disabled={disabled}
                    onChange={(event) => setBulkLocation(event.currentTarget.value)}
                  />
                </div>
                <div className="tc-slot-meta-field">
                  <label htmlFor={`${idPrefix}-bulk-url`}>Meeting URL</label>
                  <input
                    id={`${idPrefix}-bulk-url`}
                    type="url"
                    maxLength={500}
                    placeholder="https://meet.google.com/..."
                    value={bulkMeetingUrl}
                    disabled={disabled}
                    onChange={(event) => setBulkMeetingUrl(event.currentTarget.value)}
                  />
                </div>
              </div>
              <div className="tc-bulk-room-drawer__actions">
                <button
                  type="button"
                  className="tc-bulk-room-drawer__apply"
                  data-testid="tc-bulk-room-apply"
                  disabled={disabled}
                  onClick={handleApplyBulkRoom}
                >
                  Apply to {selectedCount} selected
                </button>
                <button
                  type="button"
                  className="tc-bulk-room-drawer__cancel"
                  disabled={disabled}
                  onClick={() => setBulkRoomOpen(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}

          <div className="tc-slot-list">
            {slots.map((slot, index) => {
              const startInputId = `${idPrefix}-start-${index}`;
              const durationSelectId = `${idPrefix}-dur-${index}`;
              const locationId = `${idPrefix}-loc-${index}`;
              const meetingUrlId = `${idPrefix}-url-${index}`;
              const trimmedLoc = slot.location?.trim() ?? '';
              const trimmedUrl = slot.meetingUrl?.trim() ?? '';
              const hasMetaValue = Boolean(trimmedLoc || trimmedUrl);
              const showMeta = Boolean(expandedMetaSlotIds[slot.slotId]);
              const isSelected = selectedSlotIdSet.has(slot.slotId);
              const roomChipLabel = trimmedLoc
                ? trimmedLoc
                : trimmedUrl
                  ? 'Meeting link'
                  : 'Room / Link';
              const durationInPreset = DURATION_OPTIONS.includes(
                slot.durationMinutes as (typeof DURATION_OPTIONS)[number],
              );

              return (
                <div
                  key={slot.slotId}
                  className={`tc-slot-card${isSelected ? ' is-selected' : ''}`}
                  data-testid={`tc-schedule-slot-${index}`}
                >
                  <div className="tc-slot-card__strip">
                    <div className="tc-slot-card__lead">
                      {slots.length >= 2 ? (
                        <input
                          type="checkbox"
                          className="tc-slot-checkbox"
                          data-testid={`tc-slot-select-${index}`}
                          aria-label={`Select time ${index + 1}`}
                          checked={isSelected}
                          disabled={disabled}
                          onChange={() => handleToggleSlotSelected(slot.slotId)}
                        />
                      ) : null}
                      <span className="tc-slot-card__group-label">Time {index + 1}</span>
                    </div>

                    <div className="tc-slot-card__line1">
                      <span className="tc-slot-field-label">Days</span>
                      <div
                        className="tc-weekday-grid"
                        role="group"
                        aria-label={`Weekdays for time ${index + 1}`}
                      >
                        {WEEKDAY_BUTTONS.map(({ day, short, letter, full }) => {
                          const pressed = slot.weekdays.includes(day);
                          return (
                            <button
                              key={day}
                              type="button"
                              className={`tc-weekday-btn${pressed ? ' is-selected' : ''}`}
                              aria-pressed={pressed}
                              aria-label={full}
                              title={full}
                              disabled={disabled}
                              onClick={() => toggleWeekday(index, day)}
                            >
                              {compact ? letter : short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="tc-slot-card__line2">
                      <div className="tc-slot-time-field tc-slot-time-field--start">
                        <label htmlFor={startInputId}>Start</label>
                        <input
                          id={startInputId}
                          type="time"
                          value={minuteToTimeString(slot.startMinute)}
                          disabled={disabled}
                          onChange={(event) => {
                            const mins = timeStringToMinute(event.currentTarget.value);
                            if (mins !== null) {
                              updateSlot(index, { startMinute: mins });
                            }
                          }}
                        />
                      </div>

                      <div className="tc-slot-time-field tc-slot-time-field--duration">
                        <label htmlFor={durationSelectId}>Duration</label>
                        <select
                          id={durationSelectId}
                          value={String(slot.durationMinutes)}
                          disabled={disabled}
                          onChange={(event) => {
                            const parsed = Number(event.currentTarget.value);
                            if (Number.isInteger(parsed) && parsed > 0) {
                              updateSlot(index, { durationMinutes: parsed });
                            }
                          }}
                        >
                          {!durationInPreset ? (
                            <option value={String(slot.durationMinutes)}>
                              {slot.durationMinutes} min
                            </option>
                          ) : null}
                          {DURATION_OPTIONS.map((minutes) => (
                            <option key={minutes} value={String(minutes)}>
                              {minutes} min
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="tc-slot-card__controls">
                        <button
                          type="button"
                          className={`tc-slot-meta-toggle${showMeta ? ' is-open' : ''}${hasMetaValue ? ' has-value' : ''}`}
                          aria-expanded={showMeta}
                          title={hasMetaValue ? [trimmedLoc, trimmedUrl].filter(Boolean).join(' · ') : 'Room or meeting link'}
                          disabled={disabled}
                          onClick={() =>
                            setExpandedMetaSlotIds((prev) => ({
                              ...prev,
                              [slot.slotId]: !showMeta,
                            }))
                          }
                        >
                          <IconMapPin size={14} stroke={1.8} aria-hidden="true" />
                          <span className="tc-slot-meta-toggle__label">{roomChipLabel}</span>
                          {hasMetaValue ? (
                            <span className="tc-slot-meta-toggle__dot" aria-hidden="true" />
                          ) : null}
                        </button>
                      </div>
                    </div>

                    <div className="tc-slot-card__group-actions">
                      {slots.length < CLASS_SCHEDULE_MAX_SLOTS ? (
                        <button
                          type="button"
                          className="tc-slot-head-btn"
                          aria-label={`Duplicate time ${index + 1}`}
                          disabled={disabled}
                          onClick={() => handleDuplicateSlot(index)}
                        >
                          <IconCopy size={13} stroke={1.85} aria-hidden="true" />
                          <span>Duplicate</span>
                        </button>
                      ) : null}
                      {slots.length > 1 ? (
                        <button
                          type="button"
                          className="tc-slot-head-btn is-danger"
                          aria-label={`Delete time ${index + 1}`}
                          disabled={disabled}
                          onClick={() => handleRemoveSlot(index)}
                        >
                          <IconTrash size={13} stroke={1.85} aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {showMeta ? (
                    <div className="tc-slot-card__meta">
                      <div className="tc-slot-meta-field">
                        <label htmlFor={locationId}>Location (optional)</label>
                        <input
                          id={locationId}
                          type="text"
                          maxLength={200}
                          placeholder="Room 204"
                          value={slot.location ?? ''}
                          disabled={disabled}
                          onChange={(event) =>
                            updateSlot(index, { location: event.currentTarget.value })
                          }
                        />
                      </div>
                      <div className="tc-slot-meta-field">
                        <label htmlFor={meetingUrlId}>Meeting URL (optional)</label>
                        <input
                          id={meetingUrlId}
                          type="url"
                          maxLength={500}
                          placeholder="https://meet.google.com/..."
                          value={slot.meetingUrl ?? ''}
                          disabled={disabled}
                          onChange={(event) =>
                            updateSlot(index, { meetingUrl: event.currentTarget.value })
                          }
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <p className="tc-sr-only" role="status" aria-live="polite">
          {bulkStatusMessage}
        </p>
      </div>

      {showTermEditor ? (
        <div className="tc-sched-editor__section">
          <div className="tc-sched-editor__head">
            <span className="tc-sched-editor__label">Term window</span>
          </div>

          <div className="tc-term-controls">
            <div className="tc-term-date-field">
              <label htmlFor={`${idPrefix}-term-start`}>Start date</label>
              <input
                id={`${idPrefix}-term-start`}
                type="date"
                min={requireFutureOrTodayStart ? todayKey : undefined}
                value={termState.startDate}
                disabled={disabled}
                onChange={(event) =>
                  onTermStateChange({
                    ...termState,
                    startDate: event.currentTarget.value,
                  })
                }
              />
            </div>

            <div className="tc-term-presets" role="group" aria-label="Term length presets">
              {PRESET_OPTIONS.map((option) => {
                const selected = termState.presetKind === option.kind;
                return (
                  <button
                    key={option.kind}
                    type="button"
                    className={`tc-preset-btn${selected ? ' is-selected' : ''}`}
                    aria-pressed={selected}
                    disabled={disabled}
                    onClick={() => handleSelectPreset(option.kind)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {termState.presetKind === 'n_sessions' ? (
            <div className="tc-term-extra-field">
              <label htmlFor={`${idPrefix}-term-sessions`}>Number of sessions</label>
              <input
                id={`${idPrefix}-term-sessions`}
                type="number"
                min={1}
                max={CLASS_SCHEDULE_MAX_OCCURRENCES}
                step={1}
                value={Number.isNaN(termState.sessionCount) ? '' : termState.sessionCount}
                disabled={disabled}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  onTermStateChange({
                    ...termState,
                    sessionCount: raw === '' ? Number.NaN : Number(raw),
                  });
                }}
              />
            </div>
          ) : null}

          {termState.presetKind === 'custom' ? (
            <div className="tc-term-extra-field">
              <label htmlFor={`${idPrefix}-term-end`}>End date</label>
              <input
                id={`${idPrefix}-term-end`}
                type="date"
                min={termState.startDate || todayKey}
                value={termState.customEndDate}
                disabled={disabled}
                onChange={(event) =>
                  onTermStateChange({
                    ...termState,
                    customEndDate: event.currentTarget.value,
                  })
                }
              />
            </div>
          ) : null}

          {termPreview.ok ? (
            <div className="tc-schedule-preview" data-testid="tc-schedule-preview">
              <IconCalendarEvent size={15} stroke={1.85} aria-hidden="true" />
              <div className="tc-schedule-preview__copy">
                {summaryLabel ? <span className="tc-schedule-preview__cadence">{summaryLabel}</span> : null}
                <span className="tc-schedule-preview__term tc-tabular">
                  {formatVietnamDateKeyDisplay(termPreview.startDate)} –{' '}
                  {formatVietnamDateKeyDisplay(termPreview.endDate)} ·{' '}
                  <strong>
                    {termPreview.plannedSessionCount}{' '}
                    {termPreview.plannedSessionCount === 1 ? 'session' : 'sessions'}
                  </strong>
                </span>
              </div>
            </div>
          ) : (
            <div
              className="tc-schedule-preview is-error"
              role="status"
              data-testid="tc-schedule-preview-error"
            >
              <IconAlertCircle size={15} stroke={1.85} aria-hidden="true" />
              <span>{termPreview.message}</span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};

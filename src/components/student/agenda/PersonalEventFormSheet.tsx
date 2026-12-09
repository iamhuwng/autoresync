import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StudentOverlaySurface } from '../ui';
import { toast } from '../../modern';
import {
  AgendaApiError,
  MAX_DURATION_MINUTES,
  MAX_RECURRENCE_OCCURRENCES,
  MIN_DURATION_MINUTES,
  addDaysToVietnamDate,
  createEvent,
  dayOfWeekForVietnamDate,
  deleteEvent,
  expandClientRecurrenceDates,
  findClientOverlapPreview,
  formatMinuteAs24h,
  formatOverlapConflictMessage,
  getVietnamTodayDateKey,
  parseTimeInputToMinute,
  updateEvent,
  type AgendaEditScope,
  type AgendaEventType,
  type LinkedMaterialRef,
  type PersonalAgendaEvent,
  type PersonalAgendaOccurrence,
  type RecurrenceFrequency,
  type RecurrenceRule,
  type ReminderLeadMinutes,
  type ReminderPreferences,
} from '../../../services/studentAgenda.service';
import {
  loadAuthorizedStudentCatalogue,
  searchAuthorizedMaterials,
  type StudentMaterialSearchItem,
} from '../../../services/studentMaterialSearch.service';
import {
  AGENDA_EVENT_TYPE_OPTIONS,
  DURATION_PRESET_OPTIONS,
  EDIT_SCOPE_OPTIONS,
  RECURRENCE_FREQUENCY_OPTIONS,
  REMINDER_LEAD_OPTIONS,
  WEEKDAY_CHIPS,
  mapSearchItemToMaterialRefKind,
} from './agendaUiModel';
import './studentAgenda.css';

export interface PersonalEventFormSheetProps {
  open: boolean;
  isMobile: boolean;
  studentId: string;
  remindersEnabled: boolean;
  reminderPreferences: ReminderPreferences;
  existingOccurrences: readonly PersonalAgendaOccurrence[];
  initialDate?: string;
  initialStartMinute?: number | null;
  editingEvent?: PersonalAgendaEvent | null;
  editingOccurrence?: PersonalAgendaOccurrence | null;
  returnFocusTo?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
  onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

const PRESET_DURATIONS = new Set<number>(DURATION_PRESET_OPTIONS.map((opt) => opt.value));

function defaultEndDateForFrequency(startDate: string, frequency: RecurrenceFrequency): string {
  const days = frequency === 'daily' ? 13 : 28;
  return addDaysToVietnamDate(startDate, days) ?? startDate;
}

/**
 * Create & Edit Personal Event Sheet (PRD 0064 Stream P — AG-3..AG-7, NT-2, NT-3, PR-4).
 *
 * Matches approved mockups:
 * - `event-edit-375.png` (Title, Event type, Date + Start time, Duration, Repeat, In-app reminder, Study material)
 * - `event-repeat-375.png` (Selected weekdays Mon–Sun chips + mandatory finite bound)
 * - `event-conflict-375.png` (Inline terracotta overlap conflict alert preserving all inputs)
 */
export const PersonalEventFormSheet: React.FC<PersonalEventFormSheetProps> = ({
  open,
  isMobile,
  studentId,
  remindersEnabled,
  reminderPreferences,
  existingOccurrences,
  initialDate,
  initialStartMinute,
  editingEvent,
  editingOccurrence,
  returnFocusTo,
  onClose,
  onSaved,
  onDeleted,
  onTrackAction,
}) => {
  const isEdit = Boolean(editingEvent && editingOccurrence);
  const isRecurringSeries = Boolean(editingEvent && editingEvent.recurrence.frequency !== 'none');

  const [title, setTitle] = useState('');
  const [eventType, setEventType] = useState<AgendaEventType>('study');
  const [localDate, setLocalDate] = useState(() => initialDate || getVietnamTodayDateKey());
  const [startTimeText, setStartTimeText] = useState('16:00');
  const [durationPreset, setDurationPreset] = useState<string>('60');
  const [customDurationText, setCustomDurationText] = useState('45');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('none');
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]);
  const [boundMode, setBoundMode] = useState<'count' | 'until'>('count');
  const [maxOccurrencesText, setMaxOccurrencesText] = useState('8');
  const [endDate, setEndDate] = useState('');
  const [reminderLead, setReminderLead] = useState<ReminderLeadMinutes | null>(null);
  const [notes, setNotes] = useState('');
  const [editScope, setEditScope] = useState<AgendaEditScope>('this_occurrence');

  // Linked material state (authorized public materials/books only via studentMaterialSearch.service.ts)
  const [catalogue, setCatalogue] = useState<readonly StudentMaterialSearchItem[]>([]);
  const [catalogueLoaded, setCatalogueLoaded] = useState(false);
  const [materialFilter, setMaterialFilter] = useState('');
  const [selectedMaterialKey, setSelectedMaterialKey] = useState<string>('');
  const [keepUnavailableAttachment, setKeepUnavailableAttachment] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteScope, setDeleteScope] = useState<AgendaEditScope>('this_occurrence');

  const initializedSessionKeyRef = useRef<string | null>(null);
  const reminderTouchedRef = useRef(false);
  const reminderDefaultRef = useRef<ReminderLeadMinutes | null>(
    remindersEnabled && reminderPreferences.enabled
      ? reminderPreferences.personalEventLeadMinutes
      : null,
  );
  reminderDefaultRef.current =
    remindersEnabled && reminderPreferences.enabled
      ? reminderPreferences.personalEventLeadMinutes
      : null;

  const sessionKey = open
    ? editingEvent && editingOccurrence
      ? `edit:${editingEvent.eventId}:${editingOccurrence.occurrenceId}`
      : `create:${initialDate || ''}:${initialStartMinute ?? 'default'}`
    : null;

  // Initialize form ONLY when opening or switching create/edit target — never wipe an unsaved draft on background agenda refreshes
  useEffect(() => {
    if (!open || !sessionKey) {
      initializedSessionKeyRef.current = null;
      reminderTouchedRef.current = false;
      return;
    }
    if (initializedSessionKeyRef.current === sessionKey) {
      return;
    }
    initializedSessionKeyRef.current = sessionKey;
    reminderTouchedRef.current = false;

    setConflictMessage(null);
    setFormError(null);
    setConfirmingDelete(false);
    setMaterialFilter('');

    if (editingEvent && editingOccurrence) {
      setTitle(editingOccurrence.title);
      setEventType(editingOccurrence.eventType);
      setLocalDate(editingOccurrence.localDate);
      setStartTimeText(formatMinuteAs24h(editingOccurrence.startMinute));
      if (PRESET_DURATIONS.has(editingOccurrence.durationMinutes)) {
        setDurationPreset(String(editingOccurrence.durationMinutes));
      } else {
        setDurationPreset('custom');
        setCustomDurationText(String(editingOccurrence.durationMinutes));
      }
      setFrequency(editingEvent.recurrence.frequency);
      setWeekdays(
        editingEvent.recurrence.weekdays && editingEvent.recurrence.weekdays.length > 0
          ? [...editingEvent.recurrence.weekdays]
          : [dayOfWeekForVietnamDate(editingOccurrence.localDate)],
      );
      if (editingEvent.recurrence.endDate) {
        setBoundMode('until');
        setEndDate(editingEvent.recurrence.endDate);
        setMaxOccurrencesText(String(editingEvent.recurrence.maxOccurrences ?? 8));
      } else {
        setBoundMode('count');
        setMaxOccurrencesText(String(editingEvent.recurrence.maxOccurrences ?? 8));
        setEndDate(defaultEndDateForFrequency(editingOccurrence.localDate, editingEvent.recurrence.frequency));
      }
      setReminderLead(editingOccurrence.reminderLeadMinutes);
      setNotes(editingOccurrence.notes ?? '');
      setEditScope('this_occurrence');
      setDeleteScope('this_occurrence');
      if (editingOccurrence.linkedMaterial) {
        setSelectedMaterialKey(
          `${editingOccurrence.linkedMaterial.materialRefKind}::${editingOccurrence.linkedMaterial.materialId}`,
        );
      } else {
        setSelectedMaterialKey('');
      }
      setKeepUnavailableAttachment(false);
    } else {
      const targetDate = initialDate || getVietnamTodayDateKey();
      const clampedStartMinute =
        typeof initialStartMinute === 'number' && Number.isFinite(initialStartMinute)
          ? Math.max(0, Math.min(23 * 60 + 45, Math.round(initialStartMinute)))
          : null;
      setTitle('');
      setEventType('study');
      setLocalDate(targetDate);
      setStartTimeText(clampedStartMinute !== null ? formatMinuteAs24h(clampedStartMinute) : '16:00');
      setDurationPreset('60');
      setCustomDurationText('45');
      setFrequency('none');
      setWeekdays([dayOfWeekForVietnamDate(targetDate)]);
      setBoundMode('count');
      setMaxOccurrencesText('8');
      setEndDate(defaultEndDateForFrequency(targetDate, 'weekly'));
      setReminderLead(reminderDefaultRef.current);
      setNotes('');
      setEditScope('this_occurrence');
      setDeleteScope('this_occurrence');
      setSelectedMaterialKey('');
      setKeepUnavailableAttachment(false);
    }
  }, [editingEvent, editingOccurrence, initialDate, initialStartMinute, open, sessionKey]);

  // If reminder defaults finish loading while a brand-new draft has not touched the reminder selector, sync ONLY reminderLead without wiping any draft field
  useEffect(() => {
    if (!open || isEdit || reminderTouchedRef.current) return;
    setReminderLead(
      remindersEnabled && reminderPreferences.enabled
        ? reminderPreferences.personalEventLeadMinutes
        : null,
    );
  }, [
    isEdit,
    open,
    reminderPreferences.enabled,
    reminderPreferences.personalEventLeadMinutes,
    remindersEnabled,
  ]);

  // Load authorized public materials for optional attachment picker
  useEffect(() => {
    if (!open || !studentId) return undefined;
    let cancelled = false;
    setCatalogueLoaded(false);
    void loadAuthorizedStudentCatalogue(studentId)
      .then((items) => {
        if (!cancelled) {
          setCatalogue(items);
          setCatalogueLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCatalogue([]);
          setCatalogueLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, studentId]);

  // Detect if existing linked material was revoked/removed after linking (AG-7)
  const existingLinkedKey = editingOccurrence?.linkedMaterial
    ? `${editingOccurrence.linkedMaterial.materialRefKind}::${editingOccurrence.linkedMaterial.materialId}`
    : null;

  const isExistingLinkedAuthorized = useMemo(() => {
    if (!existingLinkedKey || !editingOccurrence?.linkedMaterial) return true;
    if (!catalogueLoaded) return true;
    return catalogue.some(
      (item) =>
        item.materialId === editingOccurrence.linkedMaterial!.materialId
        && mapSearchItemToMaterialRefKind(item) === editingOccurrence.linkedMaterial!.materialRefKind,
    );
  }, [catalogue, catalogueLoaded, editingOccurrence, existingLinkedKey]);

  useEffect(() => {
    if (isEdit && existingLinkedKey && catalogueLoaded && !isExistingLinkedAuthorized) {
      setKeepUnavailableAttachment(selectedMaterialKey === existingLinkedKey);
    } else {
      setKeepUnavailableAttachment(false);
    }
  }, [catalogueLoaded, existingLinkedKey, isEdit, isExistingLinkedAuthorized, selectedMaterialKey]);

  const filteredMaterials = useMemo(() => {
    if (!materialFilter.trim()) return catalogue.slice(0, 60);
    const result = searchAuthorizedMaterials(catalogue, { query: materialFilter, sort: 'best_match' });
    return result.items.slice(0, 40);
  }, [catalogue, materialFilter]);

  const resolvedDurationMinutes = useMemo(() => {
    if (durationPreset === 'custom') {
      const parsed = Number.parseInt(customDurationText, 10);
      return Number.isSafeInteger(parsed) ? parsed : 0;
    }
    return Number.parseInt(durationPreset, 10) || 60;
  }, [customDurationText, durationPreset]);

  const resolvedStartMinute = useMemo(
    () => parseTimeInputToMinute(startTimeText),
    [startTimeText],
  );

  const builtRecurrence = useMemo<RecurrenceRule>(() => {
    if (frequency === 'none') {
      return { frequency: 'none' };
    }
    const base: RecurrenceRule = {
      frequency,
      ...(frequency === 'weekdays' ? { weekdays: [...weekdays].sort((a, b) => a - b) } : {}),
    };
    if (boundMode === 'until') {
      return { ...base, endDate: endDate.trim() };
    }
    const count = Number.parseInt(maxOccurrencesText, 10);
    return { ...base, maxOccurrences: Number.isSafeInteger(count) ? count : 0 };
  }, [boundMode, endDate, frequency, maxOccurrencesText, weekdays]);

  // Immediate client-side overlap preview (never blocks authoritative Worker check!)
  const overlapPreviewMessage = useMemo(() => {
    if (resolvedStartMinute === null) return null;
    const excludeIds = new Set<string>();
    if (isEdit && editingOccurrence && editingEvent) {
      if (editScope === 'this_occurrence') {
        excludeIds.add(editingOccurrence.occurrenceId);
      } else if (editScope === 'this_and_future') {
        for (const occ of existingOccurrences) {
          if (occ.eventId === editingEvent.eventId && occ.startAtMs >= editingOccurrence.startAtMs) {
            excludeIds.add(occ.occurrenceId);
          }
        }
      } else {
        const nowMs = Date.now();
        for (const occ of existingOccurrences) {
          if (occ.eventId === editingEvent.eventId && occ.startAtMs >= nowMs) {
            excludeIds.add(occ.occurrenceId);
          }
        }
      }
    }
    const effectiveRecurrence: RecurrenceRule =
      isEdit && editScope === 'this_occurrence' ? { frequency: 'none' } : builtRecurrence;
    const conflict = findClientOverlapPreview({
      localDate,
      startMinute: resolvedStartMinute,
      durationMinutes: resolvedDurationMinutes,
      recurrence: effectiveRecurrence,
      existingOccurrences,
      excludeOccurrenceIds: excludeIds,
    });
    return conflict ? formatOverlapConflictMessage(conflict) : null;
  }, [
    builtRecurrence,
    editScope,
    editingEvent,
    editingOccurrence,
    existingOccurrences,
    isEdit,
    localDate,
    resolvedDurationMinutes,
    resolvedStartMinute,
  ]);

  const toggleWeekday = (dayIndex: number) => {
    setConflictMessage(null);
    setWeekdays((prev) => {
      if (prev.includes(dayIndex)) {
        if (prev.length === 1) return prev; // keep at least 1 weekday selected
        return prev.filter((d) => d !== dayIndex);
      }
      return [...prev, dayIndex].sort((a, b) => a - b);
    });
  };

  const resolveLinkedMaterialForSubmit = (): LinkedMaterialRef | null | undefined => {
    if (!selectedMaterialKey) return null;
    if (keepUnavailableAttachment && existingLinkedKey === selectedMaterialKey) {
      // Leave existing unavailable link unchanged unless student explicitly removes/replaces it
      return undefined;
    }
    const matched = catalogue.find(
      (item) => `${mapSearchItemToMaterialRefKind(item)}::${item.materialId}` === selectedMaterialKey,
    );
    if (matched) {
      return {
        materialRefKind: mapSearchItemToMaterialRefKind(matched),
        materialId: matched.materialId,
        displayFallbackLabel: matched.title,
      };
    }
    if (editingOccurrence?.linkedMaterial && existingLinkedKey === selectedMaterialKey) {
      return editingOccurrence.linkedMaterial;
    }
    return null;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);
    setConflictMessage(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Please enter an event title.');
      return;
    }
    if (resolvedStartMinute === null) {
      setFormError('Please enter a valid start time.');
      return;
    }
    if (
      !Number.isSafeInteger(resolvedDurationMinutes)
      || resolvedDurationMinutes < MIN_DURATION_MINUTES
      || resolvedDurationMinutes > MAX_DURATION_MINUTES
    ) {
      setFormError(`Duration must be between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes.`);
      return;
    }

    const shouldValidateRecurrence = !isEdit || editScope !== 'this_occurrence';
    if (shouldValidateRecurrence && builtRecurrence.frequency !== 'none') {
      const check = expandClientRecurrenceDates(localDate, builtRecurrence);
      if (!check.ok) {
        setFormError(check.message);
        return;
      }
    }

    const linkedMaterial = resolveLinkedMaterialForSubmit();
    setSubmitting(true);

    try {
      if (isEdit && editingEvent && editingOccurrence) {
        const effectiveScope = isRecurringSeries ? editScope : 'this_occurrence';
        const isBulkSeriesEdit = effectiveScope !== 'this_occurrence';
        const timeChanged = resolvedStartMinute !== editingOccurrence.startMinute;
        const durationChanged = resolvedDurationMinutes !== editingOccurrence.durationMinutes;
        const dateChanged = localDate !== editingOccurrence.localDate;
        const reminderChanged = reminderLead !== editingOccurrence.reminderLeadMinutes;
        const prevRec = editingEvent.recurrence;
        const prevWeekdays = [...(prevRec.weekdays ?? [])].sort((a, b) => a - b).join(',');
        const nextWeekdays = [...(builtRecurrence.weekdays ?? [])].sort((a, b) => a - b).join(',');
        const recurrenceChanged =
          builtRecurrence.frequency !== prevRec.frequency
          || (builtRecurrence.endDate ?? '') !== (prevRec.endDate ?? '')
          || (builtRecurrence.maxOccurrences ?? 0) !== (prevRec.maxOccurrences ?? 0)
          || prevWeekdays !== nextWeekdays;

        const updatePayload: Parameters<typeof updateEvent>[2] = {
          scope: effectiveScope,
          occurrenceId: editingOccurrence.occurrenceId,
          occurrenceDate: editingOccurrence.localDate,
          title: trimmedTitle,
          eventType,
          notes: notes.trim() ? notes.trim() : null,
          ...(!isBulkSeriesEdit || timeChanged ? { startMinute: resolvedStartMinute } : {}),
          ...(!isBulkSeriesEdit || durationChanged ? { durationMinutes: resolvedDurationMinutes } : {}),
          ...(!isBulkSeriesEdit || dateChanged ? { localDate } : {}),
          ...(isBulkSeriesEdit && recurrenceChanged ? { recurrence: builtRecurrence } : {}),
          ...(linkedMaterial !== undefined ? { linkedMaterial } : {}),
          ...(remindersEnabled && (!isBulkSeriesEdit || reminderChanged)
            ? { reminderLeadMinutes: reminderLead }
            : {}),
        };
        const res = await updateEvent(studentId, editingEvent.eventId, updatePayload);
        onTrackAction?.('updatePersonalEvent', {
          scope: updatePayload.scope,
          eventType,
          hasReminder: Boolean(remindersEnabled && reminderLead !== null),
        });
        toast.success(
          res.unaffectedPastCount > 0
            ? `Saved "${trimmedTitle}". Past occurrences were kept unchanged.`
            : `Saved "${trimmedTitle}".`,
        );
        onSaved();
        onClose();
      } else {
        const res = await createEvent(studentId, {
          title: trimmedTitle,
          eventType,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          localDate,
          startMinute: resolvedStartMinute,
          durationMinutes: resolvedDurationMinutes,
          recurrence: builtRecurrence,
          ...(linkedMaterial ? { linkedMaterial } : {}),
          reminderLeadMinutes: remindersEnabled ? reminderLead : null,
        });
        onTrackAction?.('createPersonalEvent', {
          eventType,
          frequency: builtRecurrence.frequency,
          occurrenceCount: res.occurrences.length,
          hasReminder: Boolean(remindersEnabled && reminderLead !== null),
          hasLinkedMaterial: Boolean(linkedMaterial),
        });
        toast.success(
          res.occurrences.length > 1
            ? `Added "${trimmedTitle}" (${res.occurrences.length} dates) to your agenda.`
            : `Added "${trimmedTitle}" to your agenda.`,
        );
        onSaved();
        onClose();
      }
    } catch (err) {
      if (err instanceof AgendaApiError && err.code === 'OVERLAP_CONFLICT') {
        setConflictMessage(err.message);
        toast.error(err.message);
      } else {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Could not save event. Please try again.';
        setFormError(msg);
        toast.error(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!editingEvent || !editingOccurrence || submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const scope = isRecurringSeries ? deleteScope : 'this_occurrence';
      const res = await deleteEvent(studentId, editingEvent.eventId, {
        scope,
        occurrenceId: editingOccurrence.occurrenceId,
        occurrenceDate: editingOccurrence.localDate,
      });
      onTrackAction?.('deletePersonalEvent', {
        scope,
        deletedCount: res.deletedOccurrenceIds.length,
      });
      toast.success(
        res.preservedPastCount > 0
          ? `Removed ${res.deletedOccurrenceIds.length} upcoming occurrence${res.deletedOccurrenceIds.length === 1 ? '' : 's'}. Past occurrences were kept.`
          : `Deleted "${editingOccurrence.title}".`,
      );
      onDeleted?.();
      onSaved();
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not delete event. Please try again.';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const showRecurrenceControls = !isEdit || editScope !== 'this_occurrence';
  const activeConflictBanner = conflictMessage;

  return (
    <StudentOverlaySurface
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      variant={isMobile ? 'bottom-sheet' : 'dialog'}
      title={isEdit ? 'Edit event' : 'New personal event'}
      returnFocusTo={returnFocusTo}
      testId="personal-event-form-sheet"
      footer={
        confirmingDelete ? (
          <div className="student-agenda-form__footer-stack">
            <button
              type="button"
              className="student-btn student-btn--danger"
              style={{ width: '100%' }}
              disabled={submitting}
              onClick={() => {
                void handleConfirmDelete();
              }}
              data-testid="agenda-event-confirm-delete-btn"
            >
              {submitting ? 'Deleting…' : 'Confirm delete'}
            </button>
            <button
              type="button"
              className="student-btn"
              style={{ width: '100%' }}
              disabled={submitting}
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="student-agenda-form__footer-stack">
            <button
              type="submit"
              form="student-personal-event-form"
              className="student-btn student-btn--primary"
              style={{ width: '100%' }}
              disabled={submitting}
              data-testid="agenda-event-submit-btn"
            >
              {submitting
                ? 'Saving…'
                : isEdit
                  ? 'Save changes'
                  : 'Add to agenda'}
            </button>
            {isEdit && (
              <button
                type="button"
                className="student-agenda-form__delete-link"
                disabled={submitting}
                onClick={() => setConfirmingDelete(true)}
                data-testid="agenda-event-delete-trigger"
              >
                Delete event
              </button>
            )}
          </div>
        )
      }
    >
      {confirmingDelete ? (
        <div className="student-agenda-form" data-testid="agenda-event-delete-confirm">
          <p className="student-agenda-form__helper" style={{ fontSize: '0.9rem', color: '#333C32' }}>
            Remove <strong>{editingOccurrence?.title}</strong> from your personal agenda?
          </p>
          {isRecurringSeries && (
            <fieldset className="student-agenda-form__scope-group" style={{ border: '1px solid #E1DBCF' }}>
              <legend className="student-field__label">Which occurrences to delete?</legend>
              {EDIT_SCOPE_OPTIONS.map((opt) => (
                <label key={opt.value} className="student-agenda-form__scope-option">
                  <input
                    type="radio"
                    name="delete-scope"
                    value={opt.value}
                    checked={deleteScope === opt.value}
                    onChange={() => setDeleteScope(opt.value)}
                  />
                  <span>
                    <strong>{opt.label}</strong>
                    <br />
                    <small style={{ color: '#6B665B' }}>{opt.description}</small>
                  </span>
                </label>
              ))}
              <p className="student-agenda-form__helper">Past occurrences are never changed.</p>
            </fieldset>
          )}
          {formError && (
            <div className="student-agenda-form__conflict" role="alert">
              {formError}
            </div>
          )}
        </div>
      ) : (
        <form
          id="student-personal-event-form"
          className="student-agenda-form"
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          noValidate
        >
          {isEdit && isRecurringSeries && (
            <fieldset className="student-agenda-form__scope-group" data-testid="agenda-edit-scope-group">
              <legend className="student-field__label">Apply changes to</legend>
              {EDIT_SCOPE_OPTIONS.map((opt) => (
                <label key={opt.value} className="student-agenda-form__scope-option">
                  <input
                    type="radio"
                    name="edit-scope"
                    value={opt.value}
                    checked={editScope === opt.value}
                    onChange={() => {
                      setEditScope(opt.value);
                      setConflictMessage(null);
                    }}
                  />
                  <span>
                    <strong>{opt.label}</strong>
                    <br />
                    <small style={{ color: '#6B665B' }}>{opt.description}</small>
                  </span>
                </label>
              ))}
              <p className="student-agenda-form__helper">Past occurrences are never changed.</p>
            </fieldset>
          )}

          <div className="student-field">
            <label htmlFor="agenda-event-title" className="student-field__label">
              Title
            </label>
            <input
              id="agenda-event-title"
              type="text"
              className="student-field__input"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setFormError(null);
              }}
              placeholder="e.g., Personal reading"
              maxLength={140}
              required
              disabled={submitting}
            />
          </div>

          <div className="student-field">
            <label htmlFor="agenda-event-type" className="student-field__label">
              Event type
            </label>
            <select
              id="agenda-event-type"
              className="student-field__select"
              value={eventType}
              onChange={(e) => setEventType(e.target.value as AgendaEventType)}
              disabled={submitting}
            >
              {AGENDA_EVENT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="student-agenda-form__two-col">
            <div className="student-field">
              <label htmlFor="agenda-event-date" className="student-field__label">
                Date
              </label>
              <input
                id="agenda-event-date"
                type="date"
                className="student-field__input"
                value={localDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setLocalDate(nextDate);
                  setConflictMessage(null);
                  setFormError(null);
                  if (endDate && nextDate && endDate < nextDate) {
                    setEndDate(defaultEndDateForFrequency(nextDate, frequency));
                  }
                }}
                required
                disabled={submitting}
              />
            </div>

            <div className="student-field">
              <label htmlFor="agenda-event-start-time" className="student-field__label">
                Start time
              </label>
              <input
                id="agenda-event-start-time"
                type="time"
                className="student-field__input"
                value={startTimeText}
                onChange={(e) => {
                  setStartTimeText(e.target.value);
                  setConflictMessage(null);
                  setFormError(null);
                }}
                required
                disabled={submitting}
              />
            </div>
          </div>

          <div className="student-field">
            <label htmlFor="agenda-event-duration" className="student-field__label">
              Duration
            </label>
            <select
              id="agenda-event-duration"
              className="student-field__select"
              value={durationPreset}
              onChange={(e) => {
                setDurationPreset(e.target.value);
                setConflictMessage(null);
              }}
              disabled={submitting}
            >
              {DURATION_PRESET_OPTIONS.map((opt) => (
                <option key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </option>
              ))}
              <option value="custom">Custom duration…</option>
            </select>
            {durationPreset === 'custom' && (
              <input
                id="agenda-event-custom-duration"
                type="number"
                className="student-field__input"
                min={MIN_DURATION_MINUTES}
                max={MAX_DURATION_MINUTES}
                value={customDurationText}
                onChange={(e) => {
                  setCustomDurationText(e.target.value);
                  setConflictMessage(null);
                }}
                aria-label="Custom duration in minutes"
                placeholder="Minutes (1–720)"
                disabled={submitting}
              />
            )}
          </div>

          {showRecurrenceControls && (
            <div className="student-field">
              <label htmlFor="agenda-event-repeat" className="student-field__label">
                Repeat
              </label>
              <select
                id="agenda-event-repeat"
                className="student-field__select"
                value={frequency}
                onChange={(e) => {
                  const nextFreq = e.target.value as RecurrenceFrequency;
                  setFrequency(nextFreq);
                  setConflictMessage(null);
                  setFormError(null);
                  if (nextFreq !== 'none' && !endDate) {
                    setEndDate(defaultEndDateForFrequency(localDate, nextFreq));
                  }
                }}
                disabled={submitting}
              >
                {RECURRENCE_FREQUENCY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {frequency === 'weekdays' && (
                <div
                  className="student-agenda-form__weekdays"
                  role="group"
                  aria-label="Repeat weekdays"
                  data-testid="agenda-weekday-chips"
                >
                  {WEEKDAY_CHIPS.map((chip) => {
                    const active = weekdays.includes(chip.dayIndex);
                    return (
                      <button
                        key={chip.dayIndex}
                        type="button"
                        aria-pressed={active}
                        aria-label={chip.fullLabel}
                        className={`student-agenda-form__weekday-chip ${active ? 'student-agenda-form__weekday-chip--active' : ''}`}
                        onClick={() => toggleWeekday(chip.dayIndex)}
                        disabled={submitting}
                      >
                        {chip.shortLabel}
                      </button>
                    );
                  })}
                </div>
              )}

              {frequency !== 'none' && (
                <div className="student-agenda-form__two-col" style={{ marginTop: 6 }}>
                  <div className="student-field">
                    <label htmlFor="agenda-event-bound-mode" className="student-field__label">
                      Repeat ends
                    </label>
                    <select
                      id="agenda-event-bound-mode"
                      className="student-field__select"
                      value={boundMode}
                      onChange={(e) => {
                        const mode = e.target.value as 'count' | 'until';
                        setBoundMode(mode);
                        if (mode === 'until' && !endDate) {
                          setEndDate(defaultEndDateForFrequency(localDate, frequency));
                        }
                      }}
                      disabled={submitting}
                    >
                      <option value="count">After occurrences</option>
                      <option value="until">Repeat until date</option>
                    </select>
                  </div>

                  {boundMode === 'count' ? (
                    <div className="student-field">
                      <label htmlFor="agenda-event-max-occurrences" className="student-field__label">
                        Occurrences (max {MAX_RECURRENCE_OCCURRENCES})
                      </label>
                      <input
                        id="agenda-event-max-occurrences"
                        type="number"
                        className="student-field__input"
                        min={1}
                        max={MAX_RECURRENCE_OCCURRENCES}
                        value={maxOccurrencesText}
                        onChange={(e) => {
                          setMaxOccurrencesText(e.target.value);
                          setConflictMessage(null);
                          setFormError(null);
                        }}
                        disabled={submitting}
                      />
                    </div>
                  ) : (
                    <div className="student-field">
                      <label htmlFor="agenda-event-end-date" className="student-field__label">
                        Repeat until
                      </label>
                      <input
                        id="agenda-event-end-date"
                        type="date"
                        className="student-field__input"
                        min={localDate}
                        value={endDate}
                        onChange={(e) => {
                          setEndDate(e.target.value);
                          setConflictMessage(null);
                          setFormError(null);
                        }}
                        disabled={submitting}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* PR-4 / ST-4: In-app reminder control ONLY when remindersEnabled === true */}
          {remindersEnabled && (
            <div className="student-field" data-testid="agenda-event-reminder-field">
              <label htmlFor="agenda-event-reminder" className="student-field__label">
                In-app reminder
              </label>
              <select
                id="agenda-event-reminder"
                className="student-field__select"
                value={reminderLead === null ? 'none' : String(reminderLead)}
                onChange={(e) => {
                  const val = e.target.value;
                  reminderTouchedRef.current = true;
                  setReminderLead(val === 'none' ? null : (Number(val) as ReminderLeadMinutes));
                }}
                disabled={submitting}
              >
                {REMINDER_LEAD_OPTIONS.map((opt) => (
                  <option key={String(opt.value)} value={opt.value === null ? 'none' : String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="student-field">
            <label htmlFor="agenda-event-material" className="student-field__label">
              Study material (optional)
            </label>
            {catalogue.length > 8 && (
              <input
                type="search"
                className="student-field__input"
                placeholder="Filter accessible materials…"
                aria-label="Filter study materials"
                value={materialFilter}
                onChange={(e) => setMaterialFilter(e.target.value)}
                disabled={submitting}
                style={{ minHeight: 40, fontSize: '0.86rem' }}
              />
            )}
            <select
              id="agenda-event-material"
              className="student-field__select"
              value={selectedMaterialKey}
              onChange={(e) => {
                setSelectedMaterialKey(e.target.value);
                if (e.target.value !== existingLinkedKey) {
                  setKeepUnavailableAttachment(false);
                }
              }}
              disabled={submitting}
            >
              <option value="">No attachment</option>
              {keepUnavailableAttachment && existingLinkedKey && (
                <option value={existingLinkedKey}>Unavailable attachment (no longer accessible)</option>
              )}
              {filteredMaterials.map((item) => {
                const key = `${mapSearchItemToMaterialRefKind(item)}::${item.materialId}`;
                return (
                  <option key={key} value={key}>
                    {item.title}
                  </option>
                );
              })}
            </select>
          </div>

          <p className="student-agenda-form__helper">
            Vietnam local time (UTC+7). Personal events cannot overlap each other; homework deadlines never block time slots.
          </p>

          {!activeConflictBanner && overlapPreviewMessage && (
            <div
              className="student-agenda-form__preview-warn"
              role="status"
              data-testid="agenda-event-overlap-preview"
            >
              {overlapPreviewMessage}
            </div>
          )}

          {activeConflictBanner && (
            <div
              className="student-agenda-form__conflict"
              role="alert"
              data-testid="agenda-event-conflict-alert"
            >
              {activeConflictBanner}
            </div>
          )}

          {formError && (
            <div
              className="student-agenda-form__conflict"
              role="alert"
              data-testid="agenda-event-form-error"
            >
              {formError}
            </div>
          )}
        </form>
      )}
    </StudentOverlaySurface>
  );
};

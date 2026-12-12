import React, { useState } from 'react';
import { toast } from '../../modern';
import {
  getCachedStudentAgenda,
  setObligationReminder,
  type AcademicObligationReminder,
  type ReminderLeadMinutes,
} from '../../../services/studentAgenda.service';
import { REMINDER_LEAD_OPTIONS } from './agendaUiModel';
import './studentAgenda.css';

export interface ObligationReminderControlProps {
  studentId: string;
  homeworkId: string;
  homeworkTitle: string;
  effectiveDueDateMs: number | null | undefined;
  isActionable: boolean;
  remindersEnabled: boolean;
  currentReminder?: AcademicObligationReminder | null;
  defaultLeadMinutes?: ReminderLeadMinutes | null;
  onSaved?: () => void;
  onTrackAction?: (metadata: Record<string, unknown>) => void;
}

/**
 * Compact per-homework Personal Study Reminder selector (PRD 0064 Stream P — NT-2, ST-4, PR-4).
 *
 * Strictly hidden (`return null`) unless `remindersEnabled === true` AND the homework obligation
 * is active/upcoming with a valid due date.
 * Clearly labeled as personal in-app study reminder, distinct from teacher 24h Deadline reminders.
 */
export const ObligationReminderControl: React.FC<ObligationReminderControlProps> = ({
  studentId,
  homeworkId,
  homeworkTitle,
  effectiveDueDateMs,
  isActionable,
  remindersEnabled,
  currentReminder,
  defaultLeadMinutes,
  onSaved,
  onTrackAction,
}) => {
  const [saving, setSaving] = useState(false);

  if (!remindersEnabled || !isActionable || !effectiveDueDateMs || !studentId || !homeworkId) {
    return null;
  }

  const cachedPrefs = getCachedStudentAgenda(studentId)?.reminderPreferences;
  const resolvedDefaultLead: ReminderLeadMinutes | null =
    defaultLeadMinutes !== undefined
      ? defaultLeadMinutes
      : cachedPrefs?.enabled && cachedPrefs.academicObligationLeadMinutes !== null
        ? cachedPrefs.academicObligationLeadMinutes
        : null;

  const currentValue =
    currentReminder && currentReminder.enabled
      ? String(currentReminder.leadMinutes)
      : 'none';

  const applyLeadMinutes = async (leadMinutes: ReminderLeadMinutes) => {
    setSaving(true);
    try {
      await setObligationReminder(studentId, homeworkId, {
        enabled: true,
        leadMinutes,
        dueAtMs: effectiveDueDateMs,
        title: homeworkTitle,
      });
      onTrackAction?.({ homeworkId, enabled: true, leadMinutes });
      const label =
        REMINDER_LEAD_OPTIONS.find((opt) => opt.value === leadMinutes)?.label.toLowerCase()
        ?? `${leadMinutes} minutes before`;
      toast.success(`Personal study reminder set (${label}) for "${homeworkTitle}".`);
      onSaved?.();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not update personal study reminder.';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleChange = async (event: React.ChangeEvent<HTMLSelectElement>) => {
    const raw = event.target.value;
    if (raw !== 'none') {
      await applyLeadMinutes(Number(raw) as ReminderLeadMinutes);
      return;
    }
    setSaving(true);
    try {
      await setObligationReminder(studentId, homeworkId, {
        enabled: false,
        dueAtMs: effectiveDueDateMs,
        title: homeworkTitle,
      });
      onTrackAction?.({ homeworkId, enabled: false });
      toast.success(`Turned off personal study reminder for "${homeworkTitle}".`);
      onSaved?.();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not update personal study reminder.';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const defaultLabel =
    resolvedDefaultLead !== null
      ? REMINDER_LEAD_OPTIONS.find((opt) => opt.value === resolvedDefaultLead)?.label.toLowerCase()
        ?? `${resolvedDefaultLead} minutes before`
      : null;

  return (
    <div
      className="student-obligation-reminder"
      data-testid="homework-obligation-reminder-control"
    >
      <div className="student-obligation-reminder__row">
        <label
          htmlFor={`hw-study-reminder-${homeworkId}`}
          className="student-obligation-reminder__label"
        >
          Personal study reminder (in-app only)
        </label>
        <select
          id={`hw-study-reminder-${homeworkId}`}
          className="student-obligation-reminder__select"
          value={currentValue}
          onChange={(e) => {
            void handleChange(e);
          }}
          disabled={saving}
          aria-label="Personal study reminder (in-app only)"
        >
          {REMINDER_LEAD_OPTIONS.map((opt) => (
            <option
              key={String(opt.value)}
              value={opt.value === null ? 'none' : String(opt.value)}
            >
              {opt.label}
            </option>
          ))}
        </select>
        {currentValue === 'none' && resolvedDefaultLead !== null && defaultLabel ? (
          <button
            type="button"
            className="student-agenda-page__nav-btn"
            data-testid="homework-obligation-apply-default-btn"
            disabled={saving}
            onClick={() => {
              void applyLeadMinutes(resolvedDefaultLead);
            }}
          >
            Use default ({defaultLabel})
          </button>
        ) : null}
      </div>
      <p className="student-obligation-reminder__helper">
        Optional personal reminder in your in-app inbox — separate from teacher 24h deadline reminders.
      </p>
    </div>
  );
};

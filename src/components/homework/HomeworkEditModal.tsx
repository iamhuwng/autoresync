/**
 * HomeworkEditModal — Simplified Edit Modal with Opt-In External Notifications
 *
 * Uses HomeworkModalShell + DateTimeCalendar + ScheduleQuickPresets +
 * AntiCheatConfigSection + ExternalNotificationPlanPanel (NO Mantine).
 * Announcements use the shared toast system.
 */

import { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { HomeworkModalShell } from './HomeworkModalShell';
import { ScheduleQuickPresets } from './ScheduleQuickPresets';
import { AntiCheatConfigSection } from './AntiCheatConfigSection';
import { IntegrityModeSelector, type HomeworkIntegrityModeValue } from './integrity/IntegrityModeSelector';
import { homeworkServerAuthorityEnabled } from '../../services/homeworkAttemptClient';
import { DateTimeCalendar } from '../common/DateTimeCalendar';
import { useHomeworkTags } from '../../hooks/useHomeworkTags';
import { updateHomework, clearSubsumedOverrides } from '../../services/homeworkManager';
import { getContextDefaults, resolvePreset } from '../../utils/antiCheatPresets';
import { toast } from '../modern/ToastNotification';
import { ExternalNotificationPlanPanel } from '../notifications/external/ExternalNotificationPlanPanel';
import { dispatchExternalNotificationSafely } from '../notifications/external/externalNotificationUiHelpers';
import { useExternalNotificationClassRoster } from '../notifications/external/useExternalNotificationClassRoster';
import type {
  HomeworkFlowKind,
  NotificationAudienceInput,
  ResolvedNotificationPlan,
} from '../../services/externalNotifications';
import type { AntiCheatConfig } from '../../types/integrity.types';
import type {
  HomeworkAssignment,
  HomeworkConfig,
  HomeworkScheduling,
  HomeworkStatus,
  HomeworkTarget,
} from '../../types/homework.types';
import './HomeworkEditModal.css';
import { resolveTagChipStyle } from './homeworkTagColors';
import { parsePositiveIntegerDraft, validateHomeworkSchedule } from './homeworkValidation';

interface HomeworkEditModalProps {
  isOpen: boolean;
  homework: HomeworkAssignment | null;
  onClose: () => void;
  onSuccess: () => void;
}

const MAX_CHANGE_SUMMARY_LENGTH = 280;

function tsToDate(ts: number | undefined): Date | null {
  return typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts) : null;
}

function formatStatusBadge(status: HomeworkStatus): { label: string; className: string } {
  switch (status) {
    case 'draft':
      return { label: 'Draft', className: 'hw-badge' };
    case 'scheduled':
      return { label: 'Scheduled', className: 'hw-badge hw-badge--accent' };
    case 'active':
      return { label: 'Active', className: 'hw-badge hw-badge--success' };
    case 'past_due':
      return { label: 'Past Due', className: 'hw-badge hw-badge--warning' };
    case 'closed':
      return { label: 'Closed', className: 'hw-badge' };
    default:
      return { label: String(status), className: 'hw-badge' };
  }
}

function formatTargetChip(target: HomeworkTarget): string | null {
  switch (target.type) {
    case 'class':
      return `Class: ${target.className || target.classId}`;
    case 'group':
      return `Group: ${target.groupName || target.groupId}`;
    case 'students': {
      const count = target.studentIds.length;
      return `${count} ${count === 1 ? 'student' : 'students'}`;
    }
    case 'course':
      return `Course: ${target.courseName || target.courseId}`;
    default:
      return null;
  }
}

function buildEditNotificationAudience(
  target: HomeworkTarget,
  classStudentIds: readonly string[] | undefined,
): NotificationAudienceInput {
  switch (target.type) {
    case 'class':
      return {
        kind: 'class',
        classId: target.classId,
        className: target.className || target.classId,
        studentIds: classStudentIds ?? [],
      };
    case 'group':
      if (target.groupId) {
        return {
          kind: 'saved_group',
          groupId: target.groupId,
          groupName: target.groupName || target.groupId,
          persistedStudentIds: target.studentIds,
          selectedStudentIds: target.studentIds,
        };
      }
      return {
        kind: 'students',
        studentIds: target.studentIds,
      };
    case 'students':
      return {
        kind: 'students',
        studentIds: target.studentIds,
      };
    case 'course':
      return {
        kind: 'course',
        courseId: target.courseId,
        courseName: target.courseName,
      };
  }
}

export function HomeworkEditModal({
  isOpen,
  homework,
  onClose,
  onSuccess,
}: HomeworkEditModalProps) {
  const { user } = useAuth();
  const { tags: availableTags } = useHomeworkTags();

  const titleId = useId();
  const descId = useId();
  const timerId = useId();
  const attemptsId = useId();
  const feedbackId = useId();
  const lateId = useId();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [availableFrom, setAvailableFrom] = useState<Date | null>(null);
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [timerMinutes, setTimerMinutes] = useState<string>('');
  const [maxAttempts, setMaxAttempts] = useState<string>('');
  const [feedbackTiming, setFeedbackTiming] = useState<HomeworkConfig['feedbackTiming']>('after_completion');
  const [lateSubmissionAllowed, setLateSubmissionAllowed] = useState(false);
  const [antiCheatConfig, setAntiCheatConfig] = useState<AntiCheatConfig>(() => ({
    ...resolvePreset('none'),
    ...getContextDefaults('homework'),
  }));
  const [antiCheatTouched, setAntiCheatTouched] = useState(false);
  const [integrityMode, setIntegrityMode] = useState<HomeworkIntegrityModeValue>('monitored');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const [moreSettingsOpen, setMoreSettingsOpen] = useState(false);
  const [openSessionId, setOpenSessionId] = useState(0);
  const notificationPlanRef = useRef<ResolvedNotificationPlan | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const classTargetId =
    isOpen && homework?.target.type === 'class' ? homework.target.classId : undefined;
  const classStudentIds = useExternalNotificationClassRoster(classTargetId, user?.uid);

  const populateForm = useCallback((hw: HomeworkAssignment) => {
    setTitle(hw.title || hw.materialTitle || '');
    setDescription(hw.description || '');
    setAvailableFrom(tsToDate(hw.scheduling.availableFrom));
    setDueDate(tsToDate(hw.scheduling.dueDate));
    setTimerMinutes(hw.config.timerMinutes != null ? String(hw.config.timerMinutes) : '');
    setMaxAttempts(hw.config.maxAttempts != null ? String(hw.config.maxAttempts) : '');
    setFeedbackTiming(hw.config.feedbackTiming);
    setLateSubmissionAllowed(hw.config.lateSubmissionAllowed);
    setAntiCheatConfig(
      hw.config.antiCheatConfig ?? {
        ...resolvePreset('none'),
        ...getContextDefaults('homework'),
      },
    );
    setAntiCheatTouched(false);
    setIntegrityMode(hw.integrityMode ?? 'open');
    setSelectedTags(hw.tags ?? []);
    setMoreSettingsOpen(false);
    setError(null);
    notificationPlanRef.current = null;
  }, []);

  useEffect(() => {
    if (homework && isOpen) {
      populateForm(homework);
      setOpenSessionId((prev) => prev + 1);
    }
  }, [homework, isOpen, populateForm]);

  const isWriting = homework?.materialSkill === 'writing';

  const { changes, secondaryChangesCount, changeSummaryText } = useMemo(() => {
    if (!homework) {
      return { changes: [], secondaryChangesCount: 0, changeSummaryText: '' };
    }
    const nextChanges: Array<{ label: string; value: string; secondary?: boolean }> = [];
    const origTitle = homework.title || homework.materialTitle || '';
    if (title !== origTitle) {
      nextChanges.push({ label: 'Title', value: title.trim() || 'Reset to material title' });
    }
    if (description !== (homework.description || '')) {
      nextChanges.push({
        label: 'Instructions',
        value: description.trim() ? 'Updated' : 'Cleared',
        secondary: true,
      });
    }
    if ((dueDate?.getTime() ?? null) !== (homework.scheduling.dueDate ?? null) && dueDate) {
      nextChanges.push({
        label: 'Due date',
        value: dueDate.toLocaleDateString('en-US', {
          timeZone: 'Asia/Ho_Chi_Minh',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
    }
    if ((availableFrom?.getTime() ?? null) !== (homework.scheduling.availableFrom ?? null)) {
      nextChanges.push({
        label: 'Available from',
        value: availableFrom
          ? availableFrom.toLocaleDateString('en-US', {
              timeZone: 'Asia/Ho_Chi_Minh',
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
          : 'Immediate',
      });
    }
    if (
      timerMinutes !==
      (homework.config.timerMinutes != null ? String(homework.config.timerMinutes) : '')
    ) {
      nextChanges.push({
        label: 'Time limit',
        value: timerMinutes ? `${timerMinutes} min` : 'No limit',
        secondary: true,
      });
    }
    if (
      maxAttempts !==
      (homework.config.maxAttempts != null ? String(homework.config.maxAttempts) : '')
    ) {
      nextChanges.push({
        label: 'Max attempts',
        value: maxAttempts || 'Unlimited',
        secondary: true,
      });
    }
    if (!isWriting && feedbackTiming !== homework.config.feedbackTiming) {
      nextChanges.push({
        label: 'Feedback timing',
        value: feedbackTiming.replace(/_/g, ' '),
        secondary: true,
      });
    }
    if (lateSubmissionAllowed !== homework.config.lateSubmissionAllowed) {
      nextChanges.push({
        label: 'Late submissions',
        value: lateSubmissionAllowed ? 'Allowed' : 'Blocked',
        secondary: true,
      });
    }
    if (antiCheatTouched) {
      nextChanges.push({ label: 'Integrity', value: 'Updated', secondary: true });
    }
    const origTags = homework.tags ?? [];
    if (
      selectedTags.length !== origTags.length ||
      selectedTags.some((tagId) => !origTags.includes(tagId))
    ) {
      nextChanges.push({
        label: 'Tags',
        value: `${selectedTags.length} selected`,
        secondary: true,
      });
    }

    const rawSummary = nextChanges.map((c) => `${c.label}: ${c.value}`).join('; ');
    const summaryText =
      rawSummary.length > MAX_CHANGE_SUMMARY_LENGTH
        ? `${rawSummary.slice(0, MAX_CHANGE_SUMMARY_LENGTH - 1)}…`
        : rawSummary;

    return {
      changes: nextChanges,
      secondaryChangesCount: nextChanges.filter((c) => c.secondary).length,
      changeSummaryText: summaryText,
    };
  }, [
    homework,
    title,
    description,
    dueDate,
    availableFrom,
    timerMinutes,
    maxAttempts,
    isWriting,
    feedbackTiming,
    lateSubmissionAllowed,
    antiCheatTouched,
    selectedTags,
  ]);

  const notificationAudience = useMemo(
    () => (homework ? buildEditNotificationAudience(homework.target, classStudentIds) : null),
    [homework, classStudentIds],
  );

  const homeworkFlow: HomeworkFlowKind =
    homework?.materialType === 'thcs-test' ? 'thcs' : 'standard';

  const handleSave = async () => {
    if (!homework) return;
    if ('assignmentKind' in homework && homework.assignmentKind === 'book_activity_bundle') {
      const message =
        'Book schedule updates require the trusted 33D command. No Homework field was changed.';
      setError(message);
      toast.warning(message);
      return;
    }

    const scheduleErrors = validateHomeworkSchedule({
      availableFrom,
      dueDate,
      requireFutureDueDate: false,
    }).errors;
    if (scheduleErrors.length > 0 || !dueDate) {
      setError(scheduleErrors[0] ?? 'Due date is required.');
      return;
    }

    const parsedTimer = parsePositiveIntegerDraft(timerMinutes, { label: 'Time limit' });
    const maxAttemptsMax = homework.materialType === 'thcs-test' ? 5 : undefined;
    const parsedAttempts = parsePositiveIntegerDraft(maxAttempts, {
      label: 'Max attempts',
      min: 1,
      ...(maxAttemptsMax !== undefined ? { max: maxAttemptsMax } : {}),
    });
    if (parsedTimer.error || parsedAttempts.error) {
      // Field-level inline alerts already announce these errors; open disclosure so they stay visible.
      setMoreSettingsOpen(true);
      setError(null);
      return;
    }

    const capturedPlan = notificationPlanRef.current;
    const capturedChangeSummary = changeSummaryText || undefined;
    const hasEffectiveChanges = changes.length > 0;

    setError(null);
    setSaving(true);

    try {
      const scheduling: HomeworkScheduling = {
        dueDate: dueDate.getTime(),
        ...(availableFrom ? { availableFrom: availableFrom.getTime() } : {}),
      };

      const nextConfig: HomeworkConfig = {
        ...homework.config,
        timerMinutes: parsedTimer.value,
        maxAttempts: parsedAttempts.value,
        feedbackTiming,
        lateSubmissionAllowed,
      };
      if (antiCheatTouched || homework.config.antiCheatConfig !== undefined) {
        nextConfig.antiCheatConfig = antiCheatConfig;
      }

      const updates: Partial<Omit<HomeworkAssignment, 'id' | 'createdAt' | 'createdBy'>> = {
        title,
        description,
        scheduling,
        config: nextConfig,
        integrityMode,
        tags: selectedTags,
      };

      await updateHomework(homework.id, updates);

      const originalDueDate = homework.scheduling.dueDate;
      if (dueDate.getTime() !== originalDueDate) {
        try {
          await clearSubsumedOverrides(homework.id, dueDate.getTime());
        } catch (overrideErr) {
          console.warn(
            '[HomeworkEditModal] clearSubsumedOverrides failed (non-blocking):',
            overrideErr,
          );
        }
      }

      if (hasEffectiveChanges) {
        void dispatchExternalNotificationSafely({
          homeworkId: homework.id,
          homeworkTitle: title.trim() || homework.materialTitle,
          plan: capturedPlan,
          homeworkFlow,
          eventKind: 'homework_updated',
          runType: 'update',
          changeSummary: capturedChangeSummary,
        });
      } else if (
        capturedPlan &&
        capturedPlan.effectiveDeliveryMode !== 'none' &&
        capturedPlan.sendOnAssignment
      ) {
        toast.info('No homework fields changed, so no update notification was sent.');
      }

      toast.success('Homework updated.');
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error('Failed to save homework:', err);
      const message = err?.message || 'Failed to save changes.';
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const toggleTagSelection = (tagId: string) => {
    setSelectedTags((currentTags) =>
      currentTags.includes(tagId)
        ? currentTags.filter((currentTag) => currentTag !== tagId)
        : [...currentTags, tagId],
    );
  };

  if (!isOpen || !homework) return null;

  const isBookBundle =
    'assignmentKind' in homework && homework.assignmentKind === 'book_activity_bundle';
  const isThcs = homework.materialType === 'thcs-test';
  const fieldsDisabled = saving || isBookBundle;
  const statusMeta = formatStatusBadge(homework.status);
  const targetChipLabel = formatTargetChip(homework.target);
  const timerValidation = parsePositiveIntegerDraft(timerMinutes, { label: 'Time limit' });
  const attemptsValidation = parsePositiveIntegerDraft(maxAttempts, {
    label: 'Max attempts',
    min: 1,
    ...(isThcs ? { max: 5 } : {}),
  });
  const hasSecondaryError = Boolean(timerValidation.error || attemptsValidation.error);
  const isMoreSettingsOpen = moreSettingsOpen || hasSecondaryError;

  const secondaryPreviewParts = [
    timerMinutes.trim() ? `${timerMinutes.trim()} min` : 'No limit',
    maxAttempts.trim()
      ? `${maxAttempts.trim()} ${maxAttempts.trim() === '1' ? 'attempt' : 'attempts'}`
      : 'Unlimited',
    lateSubmissionAllowed ? 'Late allowed' : null,
    description.trim() ? 'Instructions' : null,
    selectedTags.length > 0
      ? `${selectedTags.length} ${selectedTags.length === 1 ? 'tag' : 'tags'}`
      : null,
  ].filter(Boolean);
  const secondaryPreviewText = secondaryPreviewParts.join(' · ');

  const materialTypeLabel =
    homework.materialType === 'thcs-test'
      ? 'THCS-THPT'
      : homework.materialType === 'reading-passage'
        ? 'Reading Passage'
        : homework.materialType === 'reading-passage-set'
          ? 'Passage Set'
          : homework.materialType === 'test'
            ? isWriting
              ? 'IELTS Writing'
              : 'IELTS Test'
            : 'Quiz';

  return (
    <HomeworkModalShell
      isOpen={isOpen}
      onClose={onClose}
      disabledClose={saving}
      closeOnBackdropClick={false}
      title="Edit Homework"
      headerBadges={
        <div className="hw-edit-header-badges">
          <span className="hw-badge hw-badge--accent">{materialTypeLabel}</span>
          <span className={statusMeta.className}>{statusMeta.label}</span>
          {targetChipLabel ? (
            <span className="hw-edit-target-chip" title={targetChipLabel}>
              {targetChipLabel}
            </span>
          ) : null}
        </div>
      }
      size="md"
      flushBody
      overlayClassName="hw-edit-overlay"
      modalClassName="hw-edit-modal"
      footerEndAligned
      banner={
        <>
          {error ? (
            <div role="alert" className="hw-banner hw-banner--error hw-banner--flush">
              {error}
            </div>
          ) : null}
          {isBookBundle ? (
            <div role="status" className="hw-banner hw-banner--warning hw-banner--flush">
              Book schedule controls are intent-only in the Book preview. Protected updates remain disabled until 33D handles the command.
            </div>
          ) : null}
        </>
      }
      footer={
        <>
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="hw-btn hw-btn--primary"
            onClick={() => void handleSave()}
            disabled={saving || (!isBookBundle && hasSecondaryError)}
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </>
      }
    >
      {/* Primary Scannable Core: Title & Schedule */}
      <div className="hw-edit-core">
        <div className="hw-field">
          <label htmlFor={titleId} className="hw-label">
            Title
          </label>
          <input
            id={titleId}
            type="text"
            className="hw-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Custom homework title (optional)"
            disabled={fieldsDisabled}
          />
        </div>

        <section className="hw-section hw-edit-schedule">
          <div className="hw-section-header">
            <h3 className="hw-section-eyebrow">Schedule</h3>
            <ScheduleQuickPresets
              baseDate={availableFrom}
              value={dueDate}
              onSelect={setDueDate}
              disabled={fieldsDisabled}
            />
          </div>
          <div className="hw-field-grid">
            <DateTimeCalendar
              label="Available From"
              value={availableFrom}
              onChange={setAvailableFrom}
              defaultTime={{ hours: 0, minutes: 0 }}
              disabled={fieldsDisabled}
            />
            <DateTimeCalendar
              label="Due Date"
              value={dueDate}
              onChange={setDueDate}
              defaultTime={{ hours: 23, minutes: 59 }}
              required
              minDate={availableFrom ?? undefined}
              disabled={fieldsDisabled}
            />
          </div>
        </section>
      </div>

      {/* Progressive Disclosure: Secondary Settings */}
      <details
        className="hw-sd-opt hw-edit-more"
        open={isMoreSettingsOpen}
        onToggle={(event) => {
          setMoreSettingsOpen(event.currentTarget.open);
        }}
      >
        <summary>
          <span className="hw-sd-opt__title">More settings</span>
          {secondaryChangesCount > 0 ? (
            <span className="hw-sd-opt__status">
              {secondaryChangesCount} edited
            </span>
          ) : null}
          <span className="hw-sd-opt__preview hw-edit-opt-preview">
            {secondaryPreviewText}
          </span>
        </summary>

        <div className="hw-sd-opt__body">
          {/* Instructions */}
          <div className="hw-sd-opt__group">
            <div className="hw-field">
              <label htmlFor={descId} className="hw-label">
                Instructions (optional)
              </label>
              <textarea
                id={descId}
                className="hw-textarea"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional instructions for students..."
                rows={2}
                disabled={fieldsDisabled}
              />
            </div>
          </div>

          {/* Assessment Policy */}
          <div className="hw-sd-opt__group">
            <h4 className="hw-sd-opt__group-title">Assessment Policy</h4>
            <div className={isWriting ? 'hw-field-grid' : 'hw-field-grid--3'}>
              <div className="hw-field">
                <label htmlFor={timerId} className="hw-label">
                  Time Limit (min)
                </label>
                <input
                  id={timerId}
                  type="number"
                  inputMode="numeric"
                  step={1}
                  className="hw-input"
                  value={timerMinutes}
                  onChange={(e) => setTimerMinutes(e.target.value)}
                  placeholder="No limit"
                  min="1"
                  disabled={fieldsDisabled}
                  aria-invalid={Boolean(timerValidation.error)}
                  aria-describedby={timerValidation.error ? `${timerId}-error` : undefined}
                />
                {timerValidation.error ? (
                  <p id={`${timerId}-error`} role="alert" className="hw-field-error">
                    {timerValidation.error}
                  </p>
                ) : null}
              </div>
              <div className="hw-field">
                <label htmlFor={attemptsId} className="hw-label">
                  Max Attempts
                </label>
                <input
                  id={attemptsId}
                  type="number"
                  inputMode="numeric"
                  step={1}
                  className="hw-input"
                  value={maxAttempts}
                  onChange={(e) => setMaxAttempts(e.target.value)}
                  placeholder="Unlimited"
                  min="1"
                  max={isThcs ? 5 : undefined}
                  disabled={fieldsDisabled}
                  aria-invalid={Boolean(attemptsValidation.error)}
                  aria-describedby={attemptsValidation.error ? `${attemptsId}-error` : undefined}
                />
                {attemptsValidation.error ? (
                  <p id={`${attemptsId}-error`} role="alert" className="hw-field-error">
                    {attemptsValidation.error}
                  </p>
                ) : null}
              </div>
              {!isWriting ? (
                <div className="hw-field">
                  <label htmlFor={feedbackId} className="hw-label">
                    Feedback Timing
                  </label>
                  <select
                    id={feedbackId}
                    className="hw-select"
                    value={feedbackTiming}
                    onChange={(e) =>
                      setFeedbackTiming(e.target.value as HomeworkConfig['feedbackTiming'])
                    }
                    disabled={fieldsDisabled}
                  >
                    <option value="immediate">After each question</option>
                    <option value="after_completion">After completion</option>
                    <option value="after_deadline">After deadline</option>
                    <option value="never">Score only (no answers)</option>
                  </select>
                </div>
              ) : null}
            </div>

            <label htmlFor={lateId} className="hw-checkbox-row">
              <input
                id={lateId}
                type="checkbox"
                checked={lateSubmissionAllowed}
                onChange={(e) => setLateSubmissionAllowed(e.target.checked)}
                disabled={fieldsDisabled}
              />
              <span className="hw-checkbox-title">Allow late submissions</span>
            </label>
          </div>

          {/* Integrity / Anti-cheat */}
          {!isBookBundle ? (
            <div className="hw-sd-opt__group">
              <h4 className="hw-sd-opt__group-title">Integrity Mode</h4>
              <IntegrityModeSelector
                value={integrityMode}
                onChange={setIntegrityMode}
              />
            </div>
          ) : null}

          {!isBookBundle && !homeworkServerAuthorityEnabled() ? (
            <div className="hw-sd-opt__group">
              <h4 className="hw-sd-opt__group-title">Integrity &amp; Anti-Cheat</h4>
              <AntiCheatConfigSection
                embedded
                config={antiCheatConfig}
                onChange={(next) => {
                  setAntiCheatConfig(next);
                  setAntiCheatTouched(true);
                }}
              />
            </div>
          ) : null}

          {/* Tags */}
          {availableTags.length > 0 ? (
            <div className="hw-sd-opt__group">
              <h4 className="hw-sd-opt__group-title">Tags</h4>
              <div className="hw-tag-picker">
                {availableTags.map((tag) => {
                  const isSelected = selectedTags.includes(tag.id);
                  const colors = resolveTagChipStyle(tag.color, isSelected);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-label={`Toggle tag ${tag.label}`}
                      aria-pressed={isSelected}
                      className="hw-tag-chip"
                      disabled={fieldsDisabled}
                      onClick={() => toggleTagSelection(tag.id)}
                      style={{
                        border: `1px solid ${colors.border}`,
                        background: colors.background,
                        color: colors.text,
                      }}
                    >
                      {tag.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </details>

      {/* Compact Pending Changes Diff */}
      {changes.length > 0 && !isBookBundle ? (
        <div className="hw-edit-changes-wrap">
          <div className="td-change-summary" aria-label="Pending changes">
            <div className="td-change-summary__head">
              <span>Pending changes</span>
              <span>
                {changes.length} {changes.length === 1 ? 'field' : 'fields'}
              </span>
            </div>
            {changes.map((change) => (
              <div key={change.label} className="td-change-summary__row">
                <span className="td-change-summary__label">{change.label}</span>
                <span className="td-change-summary__val is-good">{change.value}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Opt-In External Change Notification Controls (Zalo / Email) */}
      {!isBookBundle ? (
        <ExternalNotificationPlanPanel
          key={`${homework.id}:${openSessionId}`}
          teacherId={user?.uid || ''}
          audience={notificationAudience}
          homeworkFlow={homeworkFlow}
          eventKind="homework_updated"
          defaultDeliveryMode="none"
          panelTitle="Notify affected recipients"
          homeworkTitle={title.trim() || homework.materialTitle || 'Homework'}
          dueAt={dueDate?.getTime() ?? null}
          scheduledAvailableFrom={availableFrom?.getTime()}
          changeSummary={changeSummaryText || undefined}
          disabled={fieldsDisabled}
          onPlanChange={(nextPlan) => {
            notificationPlanRef.current = nextPlan;
          }}
        />
      ) : null}
    </HomeworkModalShell>
  );
}

export default HomeworkEditModal;

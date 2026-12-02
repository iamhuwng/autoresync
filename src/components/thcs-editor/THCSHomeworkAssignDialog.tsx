/**
 * THCSHomeworkAssignDialog — Unified Compact THCS-THPT Homework Assignment Dialog
 *
 * Uses HomeworkModalShell when standalone and renders compact inline form sections
 * when embedded inside HomeworkCreateModal (both single and bulk flows).
 */

import { useState, useCallback, useEffect, useMemo, useId, useRef } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { createHomework, type CreateHomeworkInput } from '../../services/homeworkManager';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';
import { getClasses, getClass } from '../../services/classManager';
import { DateTimeCalendar } from '../common/DateTimeCalendar';
import { HomeworkModalShell } from '../homework/HomeworkModalShell';
import { ScheduleQuickPresets } from '../homework/ScheduleQuickPresets';
import type { HomeworkContentRef, HomeworkTarget } from '../../types/homework.types';
import type { AntiCheatConfig, AntiCheatPreset } from '../../types/integrity.types';
import { getContextDefaults, resolvePreset } from '../../utils/antiCheatPresets';
import { toast } from '../modern/ToastNotification';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { parsePositiveIntegerDraft, validateHomeworkSchedule } from '../homework/homeworkValidation';

interface THCSHomeworkAssignDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void | boolean | Promise<void | boolean>;
  testId: string;
  testTitle: string;
  versionKey?: string;
  testMetadata?: {
    timerMode?: 'strict' | 'informational' | 'none';
    duration?: number;
    gradeLevel?: number;
    examType?: string;
  };
  contentRef?: HomeworkContentRef;
  createHomeworkAssignment?: (input: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) => Promise<string>;
  preselectedTarget?: HomeworkTarget;
  onTargetConfirmed?: (target: HomeworkTarget) => void;
  skipTargetSelection?: boolean;
  nextButtonLabel?: string;
  initialSchedule?: {
    availableFrom?: Date | null;
    dueDate?: Date | null;
  };
  initialDraft?: {
    availableFrom?: Date | null;
    dueDate?: Date | null;
    instructions?: string;
    antiCheatConfig?: AntiCheatConfig;
    thcsConfig?: CreateHomeworkInput['thcsConfig'];
  };
  onConfigureNext?: (input: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) =>
    boolean | void | Promise<boolean | void>;
  onSubmitHomework?: (input: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) => Promise<void>;
  embedded?: boolean;
  onValidityChange?: (valid: boolean, blockingReason?: string | null) => void;
}

type LateSubmissionPolicy = 'accept' | 'accept-late' | 'reject' | 'penalty';
type FeedbackTimingOption = 'after-submission' | 'after-deadline' | 'manual';

function resolveInitialThcsAntiCheatPreset(config?: AntiCheatConfig): AntiCheatPreset {
  if (!config) return 'none';
  if (config.preset === 'none' || config.preset === 'standard' || config.preset === 'strict') {
    return config.preset;
  }
  if (config.requireFullscreen) return 'strict';
  if (
    config.enableAutoSubmit ||
    config.detectTabSwitch ||
    config.detectCopyPaste ||
    config.detectRightClick ||
    config.enableStudentWarnings
  ) {
    return 'standard';
  }
  return 'none';
}

export function THCSHomeworkAssignDialog({
  isOpen,
  onClose,
  onSuccess,
  testId,
  testTitle,
  versionKey,
  testMetadata,
  contentRef,
  createHomeworkAssignment,
  preselectedTarget,
  onTargetConfirmed,
  skipTargetSelection = false,
  nextButtonLabel = 'Assign Homework',
  initialSchedule,
  initialDraft,
  onConfigureNext,
  onSubmitHomework,
  embedded = false,
  onValidityChange,
}: THCSHomeworkAssignDialogProps) {
  const { user } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);

  const classSelectId = useId();
  const studentSearchId = useId();
  const timerModeId = useId();
  const penaltyId = useId();
  const maxAttemptsId = useId();
  const feedbackTimingId = useId();
  const antiCheatId = useId();
  const instructionsId = useId();

  const initialAvailableFrom = initialDraft?.availableFrom ?? initialSchedule?.availableFrom ?? null;
  const initialDueDate = initialDraft?.dueDate ?? initialSchedule?.dueDate ?? null;

  const [targetType, setTargetType] = useState<'class' | 'students'>(() =>
    preselectedTarget?.type === 'students' ? 'students' : 'class',
  );
  const [classId, setClassId] = useState(() =>
    preselectedTarget?.type === 'class' ? preselectedTarget.classId : '',
  );
  const [className, setClassName] = useState(() =>
    preselectedTarget?.type === 'class' ? preselectedTarget.className || '' : '',
  );
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>(() =>
    preselectedTarget?.type === 'students' ? [...preselectedTarget.studentIds] : [],
  );
  const [timerModeOverride, setTimerModeOverride] = useState<'strict' | 'informational' | 'none' | ''>(
    () => initialDraft?.thcsConfig?.timerModeOverride ?? '',
  );
  const [availableFrom, setAvailableFrom] = useState<Date | null>(
    () => initialAvailableFrom ?? new Date(),
  );
  const [dueDate, setDueDate] = useState<Date | null>(() => initialDueDate);
  const [latePolicy, setLatePolicy] = useState<LateSubmissionPolicy>(
    () => initialDraft?.thcsConfig?.lateSubmissionPolicy ?? 'accept-late',
  );
  const [penaltyPercentText, setPenaltyPercentText] = useState(() =>
    initialDraft?.thcsConfig?.penaltyPercent != null
      ? String(initialDraft.thcsConfig.penaltyPercent)
      : '10',
  );
  const [maxAttemptsText, setMaxAttemptsText] = useState(() =>
    initialDraft?.thcsConfig?.maxAttempts != null
      ? String(initialDraft.thcsConfig.maxAttempts)
      : '1',
  );
  const [feedbackTiming, setFeedbackTiming] = useState<FeedbackTimingOption>(
    () => initialDraft?.thcsConfig?.feedbackTiming ?? 'after-submission',
  );
  const [antiCheatPreset, setAntiCheatPreset] = useState<AntiCheatPreset>(() =>
    resolveInitialThcsAntiCheatPreset(initialDraft?.antiCheatConfig),
  );
  const [nullifyRemainingAttempts, setNullifyRemainingAttempts] = useState(() =>
    Boolean(initialDraft?.antiCheatConfig?.nullifyRemainingAttempts),
  );
  const [instructions, setInstructions] = useState(
    () => initialDraft?.thcsConfig?.instructions ?? initialDraft?.instructions ?? '',
  );
  const [pinToVersion, setPinToVersion] = useState(
    () => initialDraft?.thcsConfig?.pinToVersion ?? true,
  );
  const [submitting, setSubmitting] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const submitInFlightRef = useRef(false);

  const [loadingClasses, setLoadingClasses] = useState(false);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [studentsLoaded, setStudentsLoaded] = useState(false);
  const [rawClasses, setRawClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [classOptions, setClassOptions] = useState<{ value: string; label: string }[]>([]);
  const [studentOptions, setStudentOptions] = useState<{ value: string; label: string }[]>([]);
  const materialIdentityRef = useRef(`${testId}:${versionKey ?? ''}`);

  // Fetch classes when standalone modal opens
  useEffect(() => {
    if (!isOpen || !user?.uid || skipTargetSelection) return;
    let cancelled = false;

    const fetchClasses = async () => {
      setLoadingClasses(true);
      try {
        const classes = await getClasses(user.uid);
        if (cancelled) return;

        const normalized = classes.map((c) => ({
          id: c.id || c.classCode,
          name: c.name,
          studentCount: c.studentCount ?? 0,
        }));
        setRawClasses(normalized.map((c) => ({ id: c.id, name: c.name })));
        setClassOptions(
          normalized.map((c) => ({
            value: c.id,
            label: `${c.name} (${c.studentCount} students)`,
          })),
        );
      } catch (err) {
        console.error('[THCSHomework] Failed to fetch classes:', err);
      } finally {
        if (!cancelled) setLoadingClasses(false);
      }
    };

    void fetchClasses();
    return () => {
      cancelled = true;
    };
  }, [isOpen, skipTargetSelection, user?.uid]);

  // Lazy + parallel student fetch only when Individual Students tab is selected
  useEffect(() => {
    if (!isOpen || skipTargetSelection || targetType !== 'students' || studentsLoaded || rawClasses.length === 0) {
      return;
    }
    let cancelled = false;

    const fetchStudents = async () => {
      setLoadingStudents(true);
      try {
        const fullClasses = await Promise.all(
          rawClasses.map(async (cls) => ({ cls, full: await getClass(cls.id) })),
        );
        if (cancelled) return;

        const allStudents: { value: string; label: string }[] = [];
        const seenUids = new Set<string>();

        for (const { cls, full } of fullClasses) {
          if (!full?.students) continue;
          for (const [key, student] of Object.entries(full.students)) {
            const uid = (student as any).uid || key;
            if (seenUids.has(uid)) continue;
            seenUids.add(uid);
            const name = (student as any).name || (student as any).email || uid;
            allStudents.push({ value: uid, label: `${name} — ${cls.name}` });
          }
        }

        setStudentOptions(allStudents);
        setStudentsLoaded(true);
      } catch (err) {
        console.error('[THCSHomework] Failed to fetch students:', err);
      } finally {
        if (!cancelled) setLoadingStudents(false);
      }
    };

    void fetchStudents();
    return () => {
      cancelled = true;
    };
  }, [isOpen, rawClasses, skipTargetSelection, studentsLoaded, targetType]);

  useEffect(() => {
    if (!isOpen || !preselectedTarget) return;

    if (preselectedTarget.type === 'class') {
      setTargetType('class');
      setClassId(preselectedTarget.classId);
      setClassName(preselectedTarget.className || '');
      setSelectedStudentIds([]);
      return;
    }

    if (preselectedTarget.type !== 'students') return;

    setTargetType('students');
    setSelectedStudentIds([...preselectedTarget.studentIds]);
    setClassId('');
    setClassName('');
  }, [isOpen, preselectedTarget]);

  const resetForm = useCallback(() => {
    if (preselectedTarget?.type === 'class') {
      setTargetType('class');
      setClassId(preselectedTarget.classId);
      setClassName(preselectedTarget.className || '');
      setSelectedStudentIds([]);
    } else if (preselectedTarget?.type === 'students') {
      setTargetType('students');
      setSelectedStudentIds([...preselectedTarget.studentIds]);
      setClassId('');
      setClassName('');
    } else {
      setTargetType('class');
      setClassId('');
      setClassName('');
      setSelectedStudentIds([]);
    }
    setTimerModeOverride(initialDraft?.thcsConfig?.timerModeOverride ?? '');
    setAvailableFrom(initialAvailableFrom ?? new Date());
    setDueDate(initialDueDate);
    setLatePolicy(initialDraft?.thcsConfig?.lateSubmissionPolicy ?? 'accept-late');
    setPenaltyPercentText(
      initialDraft?.thcsConfig?.penaltyPercent != null
        ? String(initialDraft.thcsConfig.penaltyPercent)
        : '10',
    );
    setMaxAttemptsText(
      initialDraft?.thcsConfig?.maxAttempts != null
        ? String(initialDraft.thcsConfig.maxAttempts)
        : '1',
    );
    setFeedbackTiming(initialDraft?.thcsConfig?.feedbackTiming ?? 'after-submission');
    setAntiCheatPreset(resolveInitialThcsAntiCheatPreset(initialDraft?.antiCheatConfig));
    setNullifyRemainingAttempts(Boolean(initialDraft?.antiCheatConfig?.nullifyRemainingAttempts));
    setInstructions(initialDraft?.thcsConfig?.instructions ?? initialDraft?.instructions ?? '');
    setPinToVersion(initialDraft?.thcsConfig?.pinToVersion ?? true);
    setStudentSearch('');
    setStudentsLoaded(false);
    setValidationError(null);
  }, [initialAvailableFrom, initialDraft, initialDueDate, preselectedTarget]);

  // Embedded instances remain mounted while the parent moves between Config
  // and Review. Reset only when the material identity changes.
  useEffect(() => {
    const identity = `${testId}:${versionKey ?? ''}`;
    if (materialIdentityRef.current === identity) return;
    materialIdentityRef.current = identity;
    resetForm();
  }, [resetForm, testId, versionKey]);

  const filteredStudentOptions = useMemo(() => {
    if (!studentSearch.trim()) return studentOptions;
    const query = studentSearch.toLowerCase();
    return studentOptions.filter((option) => option.label.toLowerCase().includes(query));
  }, [studentOptions, studentSearch]);

  const parsedMaxAttempts = parsePositiveIntegerDraft(maxAttemptsText, {
    label: 'Max attempts',
    min: 1,
    max: 5,
  });
  const parsedPenaltyPercent = parsePositiveIntegerDraft(penaltyPercentText, {
    label: 'Penalty percentage',
    min: 1,
    max: 100,
  });
  const timerDurationValidation = testMetadata?.duration === undefined
    ? { value: 45, error: null as string | null }
    : parsePositiveIntegerDraft(testMetadata.duration, { label: 'Timer duration' });

  const scheduleValidation = validateHomeworkSchedule({
    availableFrom,
    dueDate,
    requireFutureDueDate: true,
  });

  const getValidationErrors = (): string[] => {
    const errors: string[] = [];
    errors.push(...scheduleValidation.errors);
    if (targetType === 'class' && !classId.trim()) {
      errors.push('Please select a class.');
    }
    if (targetType === 'students' && selectedStudentIds.length === 0) {
      errors.push('Please select at least one student.');
    }
    if (parsedMaxAttempts.error) errors.push(parsedMaxAttempts.error);
    if ((timerModeOverride || testMetadata?.timerMode || 'strict') !== 'none' && timerDurationValidation.error) {
      errors.push(timerDurationValidation.error);
    }
    if (latePolicy === 'penalty' && parsedPenaltyPercent.error) errors.push(parsedPenaltyPercent.error);
    return errors;
  };

  // Only show a live red banner for actual invalid entered schedule values (never untouched empty Due Date).
  // Numeric fields display their own inline field-level alerts right beneath their inputs.
  const inlineScheduleError = scheduleValidation.activeErrors[0] ?? null;

  const getSelectedTarget = (): HomeworkTarget | null => {
    if (targetType === 'class' && classId.trim()) {
      return {
        type: 'class',
        classId: classId.trim(),
        ...(className.trim() ? { className: className.trim() } : {}),
      };
    }

    if (targetType === 'students' && selectedStudentIds.length > 0) {
      const preselectedStudentNames =
        preselectedTarget?.type === 'students' ? preselectedTarget.studentNames || [] : [];
      const studentNames = selectedStudentIds.map((id, index) => {
        const option = studentOptions.find((o) => o.value === id);
        return option ? option.label.split(' — ')[0] || id : preselectedStudentNames[index] || id;
      });
      return { type: 'students', studentIds: selectedStudentIds, studentNames };
    }

    return null;
  };

  const validationErrors = getValidationErrors();
  const configValid = validationErrors.length === 0;
  const firstBlockingReason = validationErrors[0] ?? null;
  const scheduleMinDate = scheduleValidation.minDate;
  useEffect(() => {
    onValidityChange?.(configValid, firstBlockingReason);
  }, [configValid, firstBlockingReason, onValidityChange]);

  const handleSubmit = async () => {
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    const errors = getValidationErrors();
    if (errors.length > 0) {
      const message = errors.join(' ');
      setValidationError(message);
      toast.error(message);
      submitInFlightRef.current = false;
      return;
    }

    if (!user?.uid || !dueDate || parsedMaxAttempts.value === null) {
      submitInFlightRef.current = false;
      return;
    }

    setValidationError(null);
    setSubmitting(true);
    try {
      const selectedTarget = getSelectedTarget();
      if (!selectedTarget) return;

      const effectiveTimerMode = timerModeOverride || testMetadata?.timerMode || 'strict';
      const resolvedTimerMinutes =
        effectiveTimerMode === 'none' ? null : timerDurationValidation.value;

      const homeworkInput: CreateHomeworkInput = {
        materialId: testId,
        materialTitle: testTitle,
        materialType: 'thcs-test',
        materialSkill: 'reading',
        teacherId: user.uid,
        target: selectedTarget,
        config: {
          timerMinutes: resolvedTimerMinutes,
          maxAttempts: parsedMaxAttempts.value,
          feedbackTiming:
            feedbackTiming === 'after-submission'
              ? 'after_completion'
              : feedbackTiming === 'after-deadline'
                ? 'after_deadline'
                : 'never',
          lateSubmissionAllowed: latePolicy !== 'reject',
        },
        availableFrom: availableFrom || undefined,
        dueDate,
        instructions: instructions || '',
        title: testTitle,
        antiCheatConfig:
          antiCheatPreset === 'none'
            ? undefined
            : {
                ...resolvePreset(antiCheatPreset),
                ...getContextDefaults('homework'),
                nullifyRemainingAttempts,
              },
        thcsConfig: {
          ...(timerModeOverride ? { timerModeOverride } : {}),
          lateSubmissionPolicy: latePolicy,
          ...(latePolicy === 'penalty' && parsedPenaltyPercent.value !== null
            ? { penaltyPercent: parsedPenaltyPercent.value }
            : {}),
          maxAttempts: parsedMaxAttempts.value,
          feedbackTiming,
          ...(instructions ? { instructions } : {}),
          ...(versionKey ? { versionKey } : {}),
          pinToVersion,
        },
      };

      const assignmentInput = { ...homeworkInput, contentRef };
      if (onTargetConfirmed && !preselectedTarget) {
        onTargetConfirmed(selectedTarget);
      }

      if (onConfigureNext) {
        const handled = await onConfigureNext(assignmentInput);
        if (handled) {
          return;
        }
      }

      if (onSubmitHomework) {
        await onSubmitHomework(assignmentInput);
      } else {
        const homeworkId = createHomeworkAssignment
          ? await createHomeworkAssignment(assignmentInput)
          : await createHomework(homeworkInput);

        trackAction('assignHomework', { homeworkId, materialType: 'thcs-test' });
        void notifyCommittedEvent({ eventKind: 'thcs-homework-assigned', homeworkId }).catch((err) =>
          console.warn('[THCSHomework] Notification failed:', err),
        );
        toast.success('Homework assigned.');
      }

      const shouldClose = (await onSuccess?.()) !== false;
      if (shouldClose) {
        resetForm();
        onClose();
      }
    } catch (error) {
      console.error('[THCSHomework] Error creating homework:', error);
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Failed to assign homework. Please try again.';
      setValidationError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
      submitInFlightRef.current = false;
    }
  };

  const toggleStudentSelection = (studentId: string) => {
    setSelectedStudentIds((current) =>
      current.includes(studentId)
        ? current.filter((id) => id !== studentId)
        : [...current, studentId],
    );
  };

  const handleRequestClose = () => {
    if (submitting) return;
    resetForm();
    onClose();
  };

  if (!isOpen) return null;

  const targetSummary =
    targetType === 'class'
      ? className || (classId ? 'Class selected' : 'No class selected')
      : `${selectedStudentIds.length} student${selectedStudentIds.length === 1 ? '' : 's'}`;

  const dueSummary = dueDate
    ? dueDate.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })
    : 'No due date';

  const activeError = validationError || inlineScheduleError;

  const formContent = (
    <>
      {embedded && activeError ? (
        <div role="alert" className="hw-banner hw-banner--error">
          {activeError}
        </div>
      ) : null}

      {!embedded ? (
        <div className="hw-context-strip">
          <div className="hw-context-strip-main">
            <h3 className="hw-context-strip-title">{testTitle}</h3>
            <div className="hw-context-strip-meta">
              <span className="hw-badge hw-badge--accent">THCS-THPT</span>
              {testMetadata?.gradeLevel ? <span className="hw-badge">Grade {testMetadata.gradeLevel}</span> : null}
              {testMetadata?.duration ? <span className="hw-badge">{testMetadata.duration} min</span> : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Target section (hidden when embedded in HomeworkCreateModal, which owns Target) */}
      {!embedded ? (
        <section className="hw-section">
          <div className="hw-section-header">
            <h3 className="hw-section-eyebrow">
              {skipTargetSelection ? 'Target Students (shared)' : 'Target Students'}
            </h3>
            {skipTargetSelection ? (
              <span className="hw-badge hw-badge--accent">
                {targetType === 'class'
                  ? `Class: ${className || classId}`
                  : `${selectedStudentIds.length} students`}
              </span>
            ) : null}
          </div>

          {!skipTargetSelection ? (
            <>
              <div className="hw-segmented" role="group" aria-label="Target type">
                <button
                  type="button"
                  className={`hw-segmented-btn${targetType === 'class' ? ' is-active' : ''}`}
                  aria-pressed={targetType === 'class'}
                  onClick={() => setTargetType('class')}
                >
                  Class
                </button>
                <button
                  type="button"
                  className={`hw-segmented-btn${targetType === 'students' ? ' is-active' : ''}`}
                  aria-pressed={targetType === 'students'}
                  onClick={() => setTargetType('students')}
                >
                  Individual Students
                </button>
              </div>

              {targetType === 'class' ? (
                <div className="hw-field">
                  <label htmlFor={classSelectId} className="hw-label">
                    Select Class <span className="hw-required" aria-hidden="true">*</span>
                  </label>
                  <select
                    id={classSelectId}
                    className="hw-select"
                    value={classId}
                    onChange={(event) => {
                      const value = event.target.value;
                      setClassId(value);
                      const selected = classOptions.find((option) => option.value === value);
                      setClassName(selected?.label?.split(' (')[0] || '');
                    }}
                    disabled={loadingClasses}
                  >
                    <option value="">{loadingClasses ? 'Loading classes...' : 'Select a class'}</option>
                    {classOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="hw-field">
                  <div className="hw-label-row">
                    <label htmlFor={studentSearchId} className="hw-label">
                      Search Students
                    </label>
                    <span className="hw-hint">{selectedStudentIds.length} selected</span>
                  </div>
                  <input
                    id={studentSearchId}
                    type="search"
                    className="hw-input"
                    placeholder={loadingStudents ? 'Loading students...' : 'Search by name or class...'}
                    value={studentSearch}
                    onChange={(event) => setStudentSearch(event.target.value)}
                    disabled={loadingStudents}
                  />
                  <div
                    style={{
                      borderRadius: 'var(--hw-radius-section, 8px)',
                      border: '1px solid #d7dee8',
                      borderColor: 'var(--hw-border, #d7dee8)',
                      maxHeight: '180px',
                      overflowY: 'auto',
                      padding: '0.35rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.3rem',
                    }}
                  >
                    {filteredStudentOptions.length > 0 ? (
                      filteredStudentOptions.map((option) => {
                        const checked = selectedStudentIds.includes(option.value);
                        return (
                          <label key={option.value} className="hw-checkbox-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleStudentSelection(option.value)}
                            />
                            <span className="hw-checkbox-title">{option.label}</span>
                          </label>
                        );
                      })
                    ) : (
                      <p className="hw-hint" style={{ padding: '0.65rem', textAlign: 'center' }}>
                        {loadingStudents || loadingClasses ? 'Loading students...' : 'No students found.'}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
      ) : null}

      {/* Schedule section with 1-click presets */}
      <section className="hw-section">
        <div className="hw-section-header">
          <h3 className="hw-section-eyebrow">Schedule</h3>
          <ScheduleQuickPresets
            baseDate={availableFrom}
            value={dueDate}
            onSelect={setDueDate}
            disabled={submitting}
          />
        </div>
        <div className="hw-field-grid">
          <DateTimeCalendar
            label="Available From"
            value={availableFrom}
            onChange={setAvailableFrom}
            defaultTime={{ hours: 0, minutes: 0 }}
          />
          <DateTimeCalendar
            label="Due Date"
            value={dueDate}
            onChange={setDueDate}
            required
            defaultTime={{ hours: 23, minutes: 59 }}
            minDate={scheduleMinDate}
          />
        </div>
      </section>

      {/* Compact Assessment Policy & Integrity */}
      <section className="hw-section">
        <h3 className="hw-section-eyebrow">Policy &amp; Integrity</h3>

        <div className="hw-field-grid">
          <div className="hw-field">
            <label htmlFor={timerModeId} className="hw-label">
              Timer Mode
            </label>
            <select
              id={timerModeId}
              className="hw-select"
              value={timerModeOverride}
              onChange={(event) =>
                setTimerModeOverride(event.target.value as 'strict' | 'informational' | 'none' | '')
              }
            >
              <option value="">{`Test default (${testMetadata?.timerMode || 'strict'})`}</option>
              <option value="strict">Strict — auto-submit at 0:00</option>
              <option value="informational">Informational — no auto-submit</option>
              <option value="none">No timer</option>
            </select>
          </div>

          <div className="hw-field">
            <label htmlFor={feedbackTimingId} className="hw-label">
              Feedback Timing
            </label>
            <select
              id={feedbackTimingId}
              className="hw-select"
              value={feedbackTiming}
              onChange={(event) => setFeedbackTiming(event.target.value as FeedbackTimingOption)}
            >
              <option value="after-submission">After submission (immediate)</option>
              <option value="after-deadline">After deadline</option>
              <option value="manual">Manual release by teacher</option>
            </select>
          </div>

          <div className="hw-field">
            <label htmlFor={maxAttemptsId} className="hw-label">
              Max Attempts (1–5)
            </label>
            <input
              id={maxAttemptsId}
              type="number"
              step="1"
              className="hw-input"
              value={maxAttemptsText}
              onChange={(event) => setMaxAttemptsText(event.target.value)}
              min={1}
              max={5}
              aria-invalid={Boolean(parsedMaxAttempts.error)}
              aria-describedby={parsedMaxAttempts.error ? `${maxAttemptsId}-error` : undefined}
            />
            {parsedMaxAttempts.error ? <p id={`${maxAttemptsId}-error`} role="alert" className="hw-field-error">{parsedMaxAttempts.error}</p> : null}
          </div>

          <div className="hw-field">
            <label htmlFor={antiCheatId} className="hw-label">
              Anti-Cheat Preset
            </label>
            <select
              id={antiCheatId}
              className="hw-select"
              value={antiCheatPreset}
              onChange={(event) => setAntiCheatPreset(event.target.value as AntiCheatPreset)}
            >
              <option value="none">None</option>
              <option value="standard">Standard (logging &amp; monitoring)</option>
              <option value="strict">Strict (fullscreen + auto-submit)</option>
            </select>
          </div>
        </div>

        {antiCheatPreset !== 'none' ? (
          <label className="hw-checkbox-row">
            <input
              type="checkbox"
              checked={nullifyRemainingAttempts}
              onChange={(event) => setNullifyRemainingAttempts(event.currentTarget.checked)}
            />
            <span className="hw-checkbox-title">
              Lock remaining attempts if anti-cheat auto-submit triggers.
            </span>
          </label>
        ) : null}

        <fieldset className="hw-fieldset">
          <legend>Late Submission Policy</legend>
          <div className="hw-radio-grid--2">
            {(
              [
                ['accept-late', 'Accept (mark as Late)', 'Flagged for teacher review'],
                ['reject', 'Reject after deadline', 'Block late submissions'],
                ['penalty', 'Accept with penalty', 'Deduct percentage from score'],
                ['accept', 'Accept without penalty', 'No late badge or deduction'],
              ] as Array<[LateSubmissionPolicy, string, string]>
            ).map(([value, title, desc]) => (
              <label
                key={value}
                className={`hw-radio-option${latePolicy === value ? ' hw-radio-option--selected' : ''}`}
              >
                <input
                  type="radio"
                  name="latePolicy"
                  value={value}
                  checked={latePolicy === value}
                  onChange={() => setLatePolicy(value)}
                />
                <span className="hw-radio-copy">
                  <span className="hw-radio-title">{title}</span>
                  <span className="hw-radio-hint">{desc}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {latePolicy === 'penalty' ? (
          <div className="hw-field">
            <label htmlFor={penaltyId} className="hw-label">
              Penalty Percentage (%)
            </label>
            <input
              id={penaltyId}
              type="number"
              step="1"
              className="hw-input"
              value={penaltyPercentText}
              onChange={(event) => setPenaltyPercentText(event.target.value)}
              min={1}
              max={100}
              aria-invalid={Boolean(parsedPenaltyPercent.error)}
              aria-describedby={parsedPenaltyPercent.error ? `${penaltyId}-error` : undefined}
            />
            {parsedPenaltyPercent.error ? <p id={`${penaltyId}-error`} role="alert" className="hw-field-error">{parsedPenaltyPercent.error}</p> : null}
            <p className="hw-hint">Deducted from final score (for example: 10% turns 8.0 into 7.2).</p>
          </div>
        ) : null}
      </section>

      {/* Instructions & Version Pinning */}
      <section className="hw-section">
        <h3 className="hw-section-eyebrow">Instructions &amp; Version</h3>
        <div className="hw-field">
          <label htmlFor={instructionsId} className="hw-label">
            Instructions for Students (optional)
          </label>
          <textarea
            id={instructionsId}
            className="hw-textarea"
            placeholder="Special instructions or notes for this assignment..."
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            rows={2}
          />
        </div>

        <label className="hw-checkbox-row">
          <input
            type="checkbox"
            checked={pinToVersion}
            onChange={(event) => setPinToVersion(event.target.checked)}
          />
          <span className="hw-checkbox-text">
            <span className="hw-checkbox-title">Pin to current version</span>
            <span className="hw-checkbox-desc">
              {versionKey
                ? `Students will see version: ${versionKey}`
                : 'Locks this assignment to the current published revision.'}
            </span>
          </span>
        </label>
      </section>
    </>
  );

  if (embedded) {
    return (
      <form
        id="thcs-homework-config"
        className="hw-embedded-form"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {formContent}
      </form>
    );
  }

  return (
    <HomeworkModalShell
      isOpen={isOpen}
      onClose={handleRequestClose}
      disabledClose={submitting}
      closeOnBackdropClick={false}
      title="Assign THCS Homework"
      ariaLabel="Assign THCS Homework"
      size="lg"
      zIndex={2200}
      usePortal
      banner={
        activeError ? (
          <div role="alert" className="hw-banner hw-banner--error hw-banner--flush">
            {activeError}
          </div>
        ) : null
      }
      footer={
        <>
          <div className="hw-modal-footer-meta">
            <button
              type="button"
              className="hw-btn hw-btn--secondary"
              onClick={handleRequestClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <span className="hw-footer-summary">
              {targetSummary} · Due: {dueSummary}
            </span>
          </div>
          <div className="hw-modal-footer-actions">
            <button
              type="button"
              className="hw-btn hw-btn--primary"
              onClick={() => void handleSubmit()}
              disabled={submitting}
            >
              {submitting ? 'Assigning...' : nextButtonLabel}
            </button>
          </div>
        </>
      }
    >
      {formContent}
    </HomeworkModalShell>
  );
}

export default THCSHomeworkAssignDialog;

/**
 * THCSHomeworkAssignDialog — Unified Compact THCS-THPT Homework Assignment Dialog
 *
 * Uses HomeworkModalShell when standalone and renders compact inline form sections
 * when embedded inside HomeworkCreateModal (both single and bulk flows).
 */

import { useState, useCallback, useEffect, useMemo, useId, useRef, type ReactNode } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { createHomework, type CreateHomeworkInput } from '../../services/homeworkManager';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';
import { getClasses, getClass } from '../../services/classManager';
import {
  ScheduleRangeCalendar,
  createDefaultStartDate,
  formatScheduleDuration,
} from '../common/ScheduleRangeCalendar';
import { HomeworkModalShell } from '../homework/HomeworkModalShell';
import type { HomeworkContentRef, HomeworkTarget } from '../../types/homework.types';
import type { AntiCheatConfig, AntiCheatPreset } from '../../types/integrity.types';
import { getContextDefaults, resolvePreset } from '../../utils/antiCheatPresets';
import { toast } from '../modern/ToastNotification';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { parsePositiveIntegerDraft, validateHomeworkSchedule } from '../homework/homeworkValidation';
import {
  ExternalNotificationPlanPanel,
  buildNotificationAudience,
  dispatchExternalNotificationSafely,
  useExternalNotificationClassRoster,
} from '../notifications/external';
import type { ResolvedNotificationPlan } from '../../services/externalNotifications';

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
  audienceSlot?: ReactNode;
  onValidityChange?: (valid: boolean, blockingReason?: string | null) => void;
  onScheduleSummaryChange?: (summary: { availableFrom: Date | null; dueDate: Date | null }) => void;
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
  audienceSlot,
  onValidityChange,
  onScheduleSummaryChange,
}: THCSHomeworkAssignDialogProps) {
  const { user } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: !embedded });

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
    () => initialAvailableFrom ?? createDefaultStartDate(),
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
  const [optionalOpen, setOptionalOpen] = useState(false);
  const submitInFlightRef = useRef(false);
  const externalNotificationPlanRef = useRef<ResolvedNotificationPlan | null>(null);
  const notificationClassStudentIds = useExternalNotificationClassRoster(
    isOpen && !embedded && targetType === 'class' ? classId : undefined,
    user?.uid,
  );
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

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
    setAvailableFrom(initialAvailableFrom ?? createDefaultStartDate());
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
    setOptionalOpen(false);
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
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

  const rawParsedMaxAttempts = parsePositiveIntegerDraft(maxAttemptsText, {
    label: 'Max attempts',
    min: 1,
    max: 5,
  });
  const parsedMaxAttempts =
    maxAttemptsText.trim() === ''
      ? { value: null, error: 'Max attempts is required (1–5).' }
      : rawParsedMaxAttempts;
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
  const hasOptionalError = Boolean(
    parsedMaxAttempts.error || (latePolicy === 'penalty' && parsedPenaltyPercent.error),
  );

  useEffect(() => {
    if (hasOptionalError) {
      setOptionalOpen(true);
    }
  }, [hasOptionalError]);

  const scheduleMinDate = scheduleValidation.minDate;
  useEffect(() => {
    onValidityChange?.(configValid, firstBlockingReason);
  }, [configValid, firstBlockingReason, onValidityChange]);

  useEffect(() => {
    onScheduleSummaryChange?.({ availableFrom, dueDate });
  }, [availableFrom, dueDate, onScheduleSummaryChange]);

  const handleSubmit = async () => {
    const capturedPlan = externalNotificationPlanRef.current;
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
        void dispatchExternalNotificationSafely({
          homeworkId,
          homeworkTitle: testTitle,
          plan: capturedPlan,
          homeworkFlow: 'thcs',
        });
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
    ? dueDate.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : 'No due date';

  const durationLabel =
    availableFrom && dueDate ? formatScheduleDuration(availableFrom, dueDate) : null;

  const activeError = validationError || inlineScheduleError;

  const effectiveTimerLabel =
    timerModeOverride === 'none'
      ? 'No timer'
      : timerModeOverride === 'informational'
        ? 'Informational timer'
        : timerModeOverride === 'strict'
          ? 'Strict timer'
          : `${testMetadata?.timerMode || 'strict'} timer`;

  const lateShortLabel =
    latePolicy === 'reject'
      ? 'Hard deadline'
      : latePolicy === 'penalty'
        ? `Penalty -${penaltyPercentText || 10}%`
        : latePolicy === 'accept'
          ? 'Late accepted'
          : 'Mark late';

  const optionalSummary = [
    effectiveTimerLabel.charAt(0).toUpperCase() + effectiveTimerLabel.slice(1),
    `${maxAttemptsText || 1} att.`,
    lateShortLabel,
    `Anti-cheat: ${antiCheatPreset}`,
    instructions.trim() ? 'Note added' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const standaloneAudienceContent = !skipTargetSelection ? (
    <div className="hw-sd-roster-col">
      <div className="hw-sd-radio-row" role="radiogroup" aria-label="Target type">
        <label className={`hw-sd-radio${targetType === 'class' ? ' is-on' : ''}`}>
          <input
            type="radio"
            name="thcs-target-type"
            checked={targetType === 'class'}
            onChange={() => setTargetType('class')}
          />
          <span>Class</span>
        </label>
        <label className={`hw-sd-radio${targetType === 'students' ? ' is-on' : ''}`}>
          <input
            type="radio"
            name="thcs-target-type"
            checked={targetType === 'students'}
            onChange={() => setTargetType('students')}
          />
          <span>
            Students
            {selectedStudentIds.length > 0 ? (
              <>
                {' '}
                <span className="hw-sd-tab-count">{selectedStudentIds.length}</span>
              </>
            ) : null}
          </span>
        </label>
      </div>

      {targetType === 'class' ? (
        <div className="hw-field">
          <label htmlFor={classSelectId} className="hw-label">
            Class <span className="hw-required" aria-hidden="true">*</span>
          </label>
          <select
            id={classSelectId}
            className="hw-sd-line-select"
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
        <div className="sgs-inline">
          <div className="hw-sd-search-line">
            <svg
              className="hw-sd-search-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <label htmlFor={studentSearchId} className="hw-sr-only">
              Search Students
            </label>
            <input
              id={studentSearchId}
              type="search"
              className="hw-sd-search-input"
              placeholder={loadingStudents ? 'Loading students...' : 'Search by name or class'}
              value={studentSearch}
              onChange={(event) => setStudentSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                }
              }}
            />
          </div>
          <div className="sgs-inline-roster">
            {filteredStudentOptions.length > 0 ? (
              filteredStudentOptions.map((option) => {
                const checked = selectedStudentIds.includes(option.value);
                return (
                  <label
                    key={option.value}
                    className={`hw-sd-row${checked ? ' is-checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleStudentSelection(option.value)}
                    />
                    <span className="hw-sd-row__name">{option.label}</span>
                  </label>
                );
              })
            ) : (
              <p className="sgs-inline-empty">
                {loadingStudents || loadingClasses ? 'Loading students...' : 'No students found.'}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  ) : null;

  const leftAudiencePane = embedded ? audienceSlot ?? null : standaloneAudienceContent;

  const scheduleBlock = (
    <ScheduleRangeCalendar
      startDate={availableFrom}
      dueDate={dueDate}
      onStartDateChange={setAvailableFrom}
      onDueDateChange={setDueDate}
      minDate={scheduleMinDate}
      disabled={submitting}
      layout={leftAudiencePane ? 'stacked' : 'side-by-side'}
    />
  );

  const optionalSettingsDisclosure = (
    <details
      className="hw-sd-opt"
      open={optionalOpen}
      onToggle={(event) => {
        const detailsEl = event.currentTarget;
        const nextOpen = detailsEl.open;
        setOptionalOpen(nextOpen);
        if (scrollTimerRef.current !== null) {
          window.clearTimeout(scrollTimerRef.current);
          scrollTimerRef.current = null;
        }
        if (nextOpen) {
          const prefersReducedMotion =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          const scrollSummary = () => {
            scrollTimerRef.current = null;
            if (detailsEl.isConnected && detailsEl.open) {
              detailsEl.querySelector('summary')?.scrollIntoView({
                behavior: prefersReducedMotion ? 'auto' : 'smooth',
                block: 'start',
              });
            }
          };
          if (prefersReducedMotion) {
            scrollSummary();
          } else {
            scrollTimerRef.current = window.setTimeout(scrollSummary, 230);
          }
        }
      }}
    >
      <summary>
        <span className="hw-sd-opt__dot" aria-hidden="true" />
        <span className="hw-sd-opt__title">Optional settings</span>
        <span className="hw-sd-opt__preview">{optionalSummary}</span>
      </summary>
      <div className="hw-sd-opt__body">
        <div className="hw-sd-opt__group">
          <h4 className="hw-sd-opt__group-title">Assessment Policy</h4>
          <div className="hw-field-grid--3">
            <div className="hw-field">
              <label htmlFor={timerModeId} className="hw-label">
                Timer Mode
              </label>
              <select
                id={timerModeId}
                className="hw-sd-line-select"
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
                className="hw-sd-line-select"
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
                className="hw-sd-line-input"
                value={maxAttemptsText}
                onChange={(event) => setMaxAttemptsText(event.target.value)}
                min={1}
                max={5}
                aria-invalid={Boolean(parsedMaxAttempts.error)}
                aria-describedby={parsedMaxAttempts.error ? `${maxAttemptsId}-error` : undefined}
              />
              {parsedMaxAttempts.error ? (
                <p id={`${maxAttemptsId}-error`} role="alert" className="hw-field-error">
                  {parsedMaxAttempts.error}
                </p>
              ) : null}
            </div>
          </div>

          <fieldset className="hw-fieldset">
            <legend>Late Submission Policy</legend>
            <div className="hw-sd-radio-grid">
              {(
                [
                  ['accept-late', 'Accept (mark as Late)'],
                  ['reject', 'Reject after deadline'],
                  ['penalty', 'Accept with penalty'],
                  ['accept', 'Accept without penalty'],
                ] as Array<[LateSubmissionPolicy, string]>
              ).map(([value, title]) => (
                <label
                  key={value}
                  className={`hw-sd-row${latePolicy === value ? ' is-checked' : ''}`}
                >
                  <input
                    type="radio"
                    name="latePolicy"
                    value={value}
                    checked={latePolicy === value}
                    onChange={() => setLatePolicy(value)}
                  />
                  <span className="hw-sd-row__name">{title}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {latePolicy === 'penalty' ? (
            <div className="hw-field" style={{ maxWidth: '220px' }}>
              <label htmlFor={penaltyId} className="hw-label">
                Penalty Percentage (%)
              </label>
              <input
                id={penaltyId}
                type="number"
                step="1"
                className="hw-sd-line-input"
                value={penaltyPercentText}
                onChange={(event) => setPenaltyPercentText(event.target.value)}
                min={1}
                max={100}
                aria-invalid={Boolean(parsedPenaltyPercent.error)}
                aria-describedby={parsedPenaltyPercent.error ? `${penaltyId}-error` : undefined}
              />
              {parsedPenaltyPercent.error ? (
                <p id={`${penaltyId}-error`} role="alert" className="hw-field-error">
                  {parsedPenaltyPercent.error}
                </p>
              ) : null}
              <p className="hw-hint">Deducted from final score (for example: 10% turns 8.0 into 7.2).</p>
            </div>
          ) : null}
        </div>

        <div className="hw-sd-opt__group">
          <h4 className="hw-sd-opt__group-title">Integrity &amp; Anti-Cheat</h4>
          <div className="hw-field" style={{ maxWidth: '300px' }}>
            <label htmlFor={antiCheatId} className="hw-label">
              Anti-Cheat Preset
            </label>
            <select
              id={antiCheatId}
              className="hw-sd-line-select"
              value={antiCheatPreset}
              onChange={(event) => setAntiCheatPreset(event.target.value as AntiCheatPreset)}
            >
              <option value="none">None</option>
              <option value="standard">Standard (logging &amp; monitoring)</option>
              <option value="strict">Strict (fullscreen + auto-submit)</option>
            </select>
          </div>

          {antiCheatPreset !== 'none' ? (
            <label className="hw-sd-row" style={{ marginInlineStart: '-8px' }}>
              <input
                type="checkbox"
                checked={nullifyRemainingAttempts}
                onChange={(event) => setNullifyRemainingAttempts(event.currentTarget.checked)}
              />
              <span className="hw-sd-row__name">
                Lock remaining attempts if anti-cheat auto-submit triggers.
              </span>
            </label>
          ) : null}
        </div>

        <div className="hw-sd-opt__group">
          <h4 className="hw-sd-opt__group-title">Instructions &amp; Version</h4>
          <div className="hw-field">
            <label htmlFor={instructionsId} className="hw-label">
              Instructions for Students (optional)
            </label>
            <textarea
              id={instructionsId}
              className="hw-sd-line-textarea"
              placeholder="Special instructions or notes for this assignment..."
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              rows={2}
            />
          </div>

          <label className="hw-sd-row" style={{ marginInlineStart: '-8px' }}>
            <input
              type="checkbox"
              checked={pinToVersion}
              onChange={(event) => setPinToVersion(event.target.checked)}
            />
            <span className="hw-sd-row__name">
              Pin to current version
              {versionKey ? ` (${versionKey})` : ''}
            </span>
          </label>
        </div>
      </div>
    </details>
  );

  const formContent = (
    <>
      {embedded && activeError ? (
        <div role="alert" className="hw-banner hw-banner--error hw-banner--flush">
          {activeError}
        </div>
      ) : null}

      {leftAudiencePane ? (
        <div className="hw-split-desk">
          <section className="hw-split-desk__left" aria-label="Assign to">
            {leftAudiencePane}
          </section>
          <section className="hw-split-desk__right" aria-label="Schedule">
            {scheduleBlock}
          </section>
        </div>
      ) : (
        <div className="hw-split-desk-locked">
          {!embedded && skipTargetSelection ? (
            <p className="hw-split-desk-locked__target">
              Target Students (shared):{' '}
              <strong>
                {targetType === 'class'
                  ? `Class: ${className || classId}`
                  : `${selectedStudentIds.length} students`}
              </strong>
            </p>
          ) : null}
          {scheduleBlock}
        </div>
      )}

      {!embedded ? (
        <ExternalNotificationPlanPanel
          teacherId={user?.uid || ''}
          audience={buildNotificationAudience({
            targetType,
            selectedClass: classId
              ? { id: classId, name: className || classId, studentIds: notificationClassStudentIds }
              : null,
            selectedStudents: selectedStudentIds,
          })}
          homeworkFlow="thcs"
          homeworkTitle={testTitle}
          dueAt={dueDate?.getTime() ?? null}
          scheduledAvailableFrom={availableFrom?.getTime()}
          onPlanChange={(nextPlan) => {
            externalNotificationPlanRef.current = nextPlan;
          }}
        />
      ) : null}

      {optionalSettingsDisclosure}
    </>
  );

  if (embedded) {
    return (
      <form
        id="thcs-homework-config"
        className="hw-embedded-form hw-embedded-form--split"
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            event.target instanceof HTMLInputElement &&
            event.target.type === 'search'
          ) {
            event.preventDefault();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {formContent}
      </form>
    );
  }

  const standaloneTrailing = [
    testMetadata?.gradeLevel ? `Grade ${testMetadata.gradeLevel}` : null,
    testMetadata?.duration ? `${testMetadata.duration} min` : null,
    'Assign homework',
  ].filter(Boolean);

  const standaloneSubtitle = (
    <>
      <span className="hw-sd-meta-dot" aria-hidden="true" />
      <span className="hw-sd-meta-type">THCS-THPT</span>
      {standaloneTrailing.map((part, index) => (
        <span key={`${part}-${index}`}>· {part}</span>
      ))}
    </>
  );

  return (
    <HomeworkModalShell
      isOpen={isOpen}
      onClose={handleRequestClose}
      disabledClose={submitting}
      closeOnBackdropClick={false}
      title={testTitle}
      subtitle={standaloneSubtitle}
      ariaLabel="Assign THCS Homework"
      size="lg"
      flushBody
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
            <span className="hw-footer-summary">
              <strong>{targetSummary}</strong> · Due: {dueSummary}
              {durationLabel ? ` (${durationLabel})` : ''}
            </span>
          </div>
          <div className="hw-modal-footer-actions">
            <button
              type="button"
              className="hw-btn hw-btn--ghost"
              onClick={handleRequestClose}
              disabled={submitting}
            >
              Cancel
            </button>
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

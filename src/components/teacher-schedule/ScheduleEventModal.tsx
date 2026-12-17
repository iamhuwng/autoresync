import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
    IconAlertTriangle,
    IconCalendar,
    IconCalendarOff,
    IconClock,
    IconLock,
    IconMapPin,
    IconRepeat,
    IconTrash,
    IconUsers,
} from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';
import { toast } from '../teacher-ui';
import {
    SCHEDULE_RECURRENCE_SCOPES,
    addVietnamDays,
    createTeacherScheduleEvent,
    updateTeacherScheduleEvent,
    type ScheduleEditScope,
    type ScheduleRecurrence,
    type ScheduleTarget,
    type TeacherScheduleEvent,
    type TeacherScheduleOccurrence,
} from '../../services/teacherSchedule.service';
import {
    createOperationId,
    isClassScheduleWorkerError,
    runClassException,
} from '../../services/classScheduleAttendance.service';
import type { ClassStatus } from '../../types/class.types';
import {
    DURATION_OPTIONS,
    SCHEDULE_SCOPE_META,
    WEEKDAY_OPTIONS,
    extractScheduleError,
    formatMinute,
    formatRecurrenceSummary,
    formatTimeRange,
    formatVietnamDate,
    getScopedAffectedOccurrences,
    getTargetKey,
    getTargetLabel,
    isAssignedTarget,
    isOccurrencePast,
    isValidLocalDate,
    normalizeScheduleTargets,
    parseTimeInputToMinute,
    previewFiniteRecurrenceDates,
    type CreateTeacherScheduleEventRequest,
    type ScheduleWriteResponse,
} from './scheduleUtils';
import './ScheduleEventModal.css';

export interface ScheduleEventModalProps {
    readonly open: boolean;
    readonly mode: 'create' | 'edit';
    readonly initialDate: string;
    readonly targets?: readonly ScheduleTarget[];
    readonly occurrence?: TeacherScheduleOccurrence | null;
    readonly event?: TeacherScheduleEvent | null;
    readonly allOccurrences?: readonly TeacherScheduleOccurrence[];
    readonly onClose: () => void;
    readonly onSaved: () => void | Promise<void>;
    readonly onSelectOccurrence?: (occurrence: TeacherScheduleOccurrence) => void;
    readonly onOpenClassSchedule?: (
        classId: string,
        occurrenceId: string,
        view: 'roll-call' | 'timetable',
    ) => void;
    readonly classStatusById?: Readonly<Record<string, ClassStatus>>;
    readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
    readonly nowMs?: number;
}

type ModalStep = 'form' | 'confirm_edit' | 'confirm_cancel' | 'class_summary' | 'confirm_day_off';
type EndConditionMode = 'count' | 'until';

export const ScheduleEventModal: React.FC<ScheduleEventModalProps> = (props) => {
    if (!props.open) return null;
    const modalKey =
        props.mode === 'create'
            ? `create:${props.initialDate}`
            : `edit:${props.occurrence?.occurrenceId ?? 'none'}:${props.event?.updatedAtMs ?? 0}`;
    return <ScheduleEventModalInner key={modalKey} {...props} />;
};

const ScheduleEventModalInner: React.FC<ScheduleEventModalProps> = ({
    mode,
    initialDate,
    targets,
    occurrence,
    event,
    allOccurrences = [],
    onClose,
    onSaved,
    onSelectOccurrence,
    onOpenClassSchedule,
    classStatusById,
    onTrackAction,
    nowMs,
}) => {
    const idPrefix = useId();
    const resolvedNowMs = nowMs ?? Date.now();
    const confirmBackButtonRef = useRef<HTMLButtonElement | null>(null);
    const dayOffTriggerRef = useRef<HTMLButtonElement | null>(null);
    const restoreDayOffFocusRef = useRef(false);
    const dayOffOpIdRef = useRef<string>(createOperationId('exc'));

    const normalizedTargets = useMemo(() => normalizeScheduleTargets(targets), [targets]);
    const targetByKey = useMemo(() => {
        const map = new Map<string, ScheduleTarget>();
        for (const item of normalizedTargets) {
            map.set(getTargetKey(item), item);
        }
        return map;
    }, [normalizedTargets]);

    const groupedTargets = useMemo(() => ({
        classes: normalizedTargets.filter((t) => t.kind === 'class'),
        savedGroups: normalizedTargets.filter((t) => t.kind === 'saved_group'),
        students: normalizedTargets.filter((t) => t.kind === 'student'),
    }), [normalizedTargets]);

    const isEdit = mode === 'edit' && Boolean(occurrence);
    const classScheduleMeta = isEdit ? (event?.classSchedule ?? occurrence?.classSchedule ?? null) : null;
    const isClassOwned = isEdit && Boolean(classScheduleMeta);
    const resolvedTarget: ScheduleTarget = isEdit
        ? (event?.target ?? occurrence?.target ?? { kind: 'private' })
        : { kind: 'private' };
    const ownedClassId =
        classScheduleMeta?.classId ?? (resolvedTarget.kind === 'class' ? resolvedTarget.id : null);
    const ownedClassStatus = ownedClassId ? classStatusById?.[ownedClassId] : undefined;
    const isOwnedClassArchived =
        ownedClassStatus === 'archived' || ownedClassStatus === 'deleted';
    const isClassOccurrenceCanceled = Boolean(
        occurrence?.canceled || occurrence?.exceptionKind === 'off',
    );
    const isAdhocClassSession =
        classScheduleMeta?.occurrenceKind === 'extra' || classScheduleMeta?.occurrenceKind === 'makeup';
    const canRunInlineClassException =
        isClassOwned && Boolean(ownedClassId) && !isClassOccurrenceCanceled && !isOwnedClassArchived;
    const resolvedRecurrence: ScheduleRecurrence = isEdit
        ? (event?.recurrence ?? { frequency: 'none' })
        : { frequency: 'none' };
    const isRecurring = isEdit && resolvedRecurrence.frequency !== 'none';
    const isPast = isEdit && occurrence ? isOccurrencePast(occurrence, resolvedNowMs) : false;

    const initialDuration = isEdit && occurrence ? occurrence.durationMinutes : 60;
    const durationChoices = useMemo(() => {
        if (DURATION_OPTIONS.some((opt) => opt.value === initialDuration)) {
            return DURATION_OPTIONS;
        }
        return [...DURATION_OPTIONS, { value: initialDuration, label: `${initialDuration} minutes` }].sort(
            (a, b) => a.value - b.value,
        );
    }, [initialDuration]);

    // Form state
    const [title, setTitle] = useState(() => (isEdit ? (occurrence?.title ?? event?.title ?? '') : ''));
    const [localDate, setLocalDate] = useState(() => (isEdit && occurrence ? occurrence.localDate : initialDate));
    const [startTimeText, setStartTimeText] = useState(() =>
        formatMinute(isEdit && occurrence ? occurrence.startMinute : 9 * 60),
    );
    const [durationMinutes, setDurationMinutes] = useState<number>(initialDuration);
    const [targetKey, setTargetKey] = useState<string>(() =>
        isEdit ? getTargetKey(resolvedTarget) : 'private',
    );
    const [frequency, setFrequency] = useState<ScheduleRecurrence['frequency']>('none');
    const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
    const [endMode, setEndMode] = useState<EndConditionMode>('count');
    const [maxOccurrences, setMaxOccurrences] = useState<string>('8');
    const [endDate, setEndDate] = useState<string>(() => addVietnamDays(initialDate, 28));
    // Notify defaults ON for assigned targets only; private events never notify students.
    const [notifyStudents, setNotifyStudents] = useState<boolean>(() =>
        isEdit ? isAssignedTarget(resolvedTarget) : false,
    );

    // Edit / cancel scope & confirmation state
    const [step, setStep] = useState<ModalStep>(() => (isClassOwned ? 'class_summary' : 'form'));
    const [editScope, setEditScope] = useState<ScheduleEditScope>('this_occurrence');
    const [cancelScope, setCancelScope] = useState<ScheduleEditScope>('this_occurrence');
    const [cancelNotifyStudents, setCancelNotifyStudents] = useState<boolean>(() =>
        isEdit ? isAssignedTarget(resolvedTarget) : false,
    );

    // Inline class exception (day_off / cancel_adhoc) state
    const [dayOffReason, setDayOffReason] = useState('');
    const [dayOffNotifyStudents, setDayOffNotifyStudents] = useState<boolean>(() => !isPast);
    const [dayOffHasAttendanceError, setDayOffHasAttendanceError] = useState(false);

    // Submit / validation / conflict state
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [conflict, setConflict] = useState<{
        readonly operation: 'create' | 'edit' | 'cancel';
        readonly message: string;
    } | null>(null);

    useEffect(() => {
        if (step === 'confirm_cancel' || step === 'confirm_edit' || step === 'confirm_day_off') {
            confirmBackButtonRef.current?.focus();
            return;
        }
        if (step === 'class_summary' && restoreDayOffFocusRef.current) {
            restoreDayOffFocusRef.current = false;
            dayOffTriggerRef.current?.focus();
        }
    }, [step]);

    const activeCreateTarget: ScheduleTarget = targetByKey.get(targetKey) ?? { kind: 'private' };
    const showNotifyToggle = isEdit ? isAssignedTarget(resolvedTarget) : isAssignedTarget(activeCreateTarget);

    const clearTransientErrors = () => {
        setFormError(null);
        setConflict(null);
    };

    const handleTargetChange = (nextKey: string) => {
        const prevAssigned = isAssignedTarget(activeCreateTarget);
        const nextTarget = targetByKey.get(nextKey) ?? { kind: 'private' };
        const nextAssigned = isAssignedTarget(nextTarget);
        setTargetKey(nextKey);
        if (!nextAssigned) {
            setNotifyStudents(false);
        } else if (!prevAssigned && nextAssigned) {
            setNotifyStudents(true);
        }
        clearTransientErrors();
    };

    const toggleWeekday = (dayValue: number) => {
        setWeekdays((prev) =>
            prev.includes(dayValue)
                ? prev.filter((d) => d !== dayValue)
                : [...prev, dayValue].sort((a, b) => a - b),
        );
        clearTransientErrors();
    };

    const builtRecurrence = useMemo<ScheduleRecurrence>(() => {
        if (frequency === 'none') return { frequency: 'none' };
        const base: ScheduleRecurrence = {
            frequency,
            ...(frequency === 'weekdays' ? { weekdays } : {}),
        };
        if (endMode === 'count') {
            const parsedCount = Number.parseInt(maxOccurrences, 10);
            if (Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 180) {
                return { ...base, maxOccurrences: parsedCount };
            }
            return base;
        }
        if (isValidLocalDate(endDate)) {
            return { ...base, endDate };
        }
        return base;
    }, [frequency, weekdays, endMode, maxOccurrences, endDate]);

    const createPreviewDates = useMemo(() => {
        if (isEdit || frequency === 'none') return [];
        return previewFiniteRecurrenceDates(localDate, builtRecurrence, resolvedNowMs);
    }, [isEdit, frequency, localDate, builtRecurrence, resolvedNowMs]);

    const editScopeCounts = useMemo(() => {
        if (!isEdit || !occurrence) {
            return {
                this_occurrence: { affected: [], frozenPastCount: 0 },
                this_and_future: { affected: [], frozenPastCount: 0 },
                all_upcoming: { affected: [], frozenPastCount: 0 },
            };
        }
        return {
            this_occurrence: getScopedAffectedOccurrences(allOccurrences, occurrence, 'this_occurrence', resolvedNowMs),
            this_and_future: getScopedAffectedOccurrences(allOccurrences, occurrence, 'this_and_future', resolvedNowMs),
            all_upcoming: getScopedAffectedOccurrences(allOccurrences, occurrence, 'all_upcoming', resolvedNowMs),
        };
    }, [isEdit, occurrence, allOccurrences, resolvedNowMs]);

    const nextUpcomingInSeries = useMemo(() => {
        if (!isEdit || !occurrence) return null;
        return (
            allOccurrences
                .filter((occ) => occ.eventId === occurrence.eventId && !isOccurrencePast(occ, resolvedNowMs))
                .sort((a, b) => a.startAtMs - b.startAtMs)[0] ?? null
        );
    }, [isEdit, occurrence, allOccurrences, resolvedNowMs]);

    const validateFields = (): {
        readonly trimmedTitle: string;
        readonly startMinute: number;
    } | null => {
        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
            setFormError('Enter an event title.');
            return null;
        }
        if (trimmedTitle.length > 140) {
            setFormError('Event title must be 140 characters or fewer.');
            return null;
        }
        if (!isValidLocalDate(localDate)) {
            setFormError('Choose a valid date.');
            return null;
        }
        const startMinute = parseTimeInputToMinute(startTimeText);
        if (startMinute === null) {
            setFormError('Choose a valid start time.');
            return null;
        }
        if (!Number.isInteger(durationMinutes) || durationMinutes <= 0 || durationMinutes > 720) {
            setFormError('Choose a valid duration.');
            return null;
        }

        if (!isEdit && frequency !== 'none') {
            if (frequency === 'weekdays' && weekdays.length === 0) {
                setFormError('Select at least one weekday for this repeating schedule.');
                return null;
            }
            if (endMode === 'count') {
                const count = Number.parseInt(maxOccurrences, 10);
                if (!Number.isInteger(count) || count < 2 || count > 180) {
                    setFormError('Enter between 2 and 180 occurrences for a repeating schedule.');
                    return null;
                }
            } else {
                if (!isValidLocalDate(endDate) || endDate < localDate) {
                    setFormError('Choose an end date on or after the start date.');
                    return null;
                }
            }
            if (createPreviewDates.length === 0) {
                setFormError('This repeat rule does not match any dates within the selected range.');
                return null;
            }
        }

        return { trimmedTitle, startMinute };
    };

    const announceWriteOutcome = (actionVerb: 'created' | 'updated' | 'canceled', response: ScheduleWriteResponse) => {
        if (response?.notificationFailed) {
            toast.warning(`Scheduled event ${actionVerb}, but student notifications could not be sent.`);
            return;
        }
        toast.success(`Scheduled event ${actionVerb}.`);
    };

    const submitCreate = async (override = false) => {
        const valid = validateFields();
        if (!valid) return;
        setSaving(true);
        setFormError(null);
        try {
            if (override) {
                onTrackAction?.('overrideScheduleConflict', { operation: 'create' });
            } else {
                onTrackAction?.('createScheduleEvent');
            }
            const payload: CreateTeacherScheduleEventRequest = {
                title: valid.trimmedTitle,
                localDate,
                startMinute: valid.startMinute,
                durationMinutes,
                target: activeCreateTarget,
                recurrence: builtRecurrence,
                notifyStudents: isAssignedTarget(activeCreateTarget) ? notifyStudents : false,
                ...(override ? { override: true } : {}),
            };
            const response = (await createTeacherScheduleEvent(payload)) as ScheduleWriteResponse;
            announceWriteOutcome('created', response);
            setConflict(null);
            await onSaved();
            onClose();
        } catch (err) {
            const info = extractScheduleError(err);
            if (info.isSharedConflict && !override) {
                setConflict({ operation: 'create', message: info.message });
            } else {
                setFormError(info.message);
                toast.error(info.message);
            }
        } finally {
            setSaving(false);
        }
    };

    const submitEdit = async (override = false) => {
        if (!occurrence || !event) {
            setFormError('Event details are unavailable. Refresh and try again.');
            return;
        }
        const valid = validateFields();
        if (!valid) return;
        setSaving(true);
        setFormError(null);
        try {
            const resolvedScope: ScheduleEditScope = isRecurring ? editScope : 'this_occurrence';
            onTrackAction?.(override ? 'overrideScheduleConflict' : 'editScheduleEvent', {
                eventId: event.eventId,
                occurrenceId: occurrence.occurrenceId,
                scope: resolvedScope,
                ...(override ? { operation: 'edit' } : {}),
            });
            const patchInput: Record<string, unknown> = {
                occurrenceId: occurrence.occurrenceId,
                scope: resolvedScope,
                expectedUpdatedAtMs: event.updatedAtMs,
                notifyStudents: isAssignedTarget(resolvedTarget) ? notifyStudents : false,
                title: valid.trimmedTitle,
                localDate,
                startMinute: valid.startMinute,
                durationMinutes,
                ...(override ? { override: true } : {}),
            };
            const response = (await updateTeacherScheduleEvent(event.eventId, patchInput)) as ScheduleWriteResponse;
            announceWriteOutcome('updated', response);
            setConflict(null);
            await onSaved();
            onClose();
        } catch (err) {
            const info = extractScheduleError(err);
            if (info.isSharedConflict && !override) {
                setConflict({ operation: 'edit', message: info.message });
            } else {
                setFormError(info.message);
                toast.error(info.message);
            }
        } finally {
            setSaving(false);
        }
    };

    const submitCancel = async (override = false) => {
        if (!occurrence || !event) {
            setFormError('Event details are unavailable. Refresh and try again.');
            return;
        }
        setSaving(true);
        setFormError(null);
        try {
            const resolvedScope: ScheduleEditScope = isRecurring ? cancelScope : 'this_occurrence';
            onTrackAction?.(override ? 'overrideScheduleConflict' : 'cancelScheduleEvent', {
                eventId: event.eventId,
                occurrenceId: occurrence.occurrenceId,
                scope: resolvedScope,
                ...(override ? { operation: 'cancel' } : {}),
            });
            const patchInput: Record<string, unknown> = {
                occurrenceId: occurrence.occurrenceId,
                scope: resolvedScope,
                expectedUpdatedAtMs: event.updatedAtMs,
                notifyStudents: isAssignedTarget(resolvedTarget) ? cancelNotifyStudents : false,
                canceled: true,
                ...(override ? { override: true } : {}),
            };
            const response = (await updateTeacherScheduleEvent(event.eventId, patchInput)) as ScheduleWriteResponse;
            announceWriteOutcome('canceled', response);
            setConflict(null);
            await onSaved();
            onClose();
        } catch (err) {
            const info = extractScheduleError(err);
            if (info.isSharedConflict && !override) {
                setConflict({ operation: 'cancel', message: info.message });
            } else {
                setFormError(info.message);
                toast.error(info.message);
            }
        } finally {
            setSaving(false);
        }
    };

    const submitClassDayOff = async () => {
        if (!occurrence || !ownedClassId) return;
        setSaving(true);
        setFormError(null);
        setDayOffHasAttendanceError(false);
        try {
            const action = isAdhocClassSession ? 'cancel_adhoc' : 'day_off';
            onTrackAction?.(action === 'cancel_adhoc' ? 'cancelClassSession' : 'markClassDayOff', {
                classId: ownedClassId,
                occurrenceId: occurrence.occurrenceId,
            });
            await runClassException(ownedClassId, {
                operationId: dayOffOpIdRef.current,
                action,
                occurrenceId: occurrence.occurrenceId,
                reason: !isAdhocClassSession && dayOffReason.trim() ? dayOffReason.trim() : undefined,
                notifyStudents: dayOffNotifyStudents,
            });
            toast.success(
                isAdhocClassSession ? 'Class session canceled.' : 'Session marked as Day off.',
            );
            await onSaved();
            onClose();
        } catch (err) {
            if (isClassScheduleWorkerError(err) && err.code === 'SESSION_HAS_ATTENDANCE') {
                dayOffOpIdRef.current = createOperationId('exc');
                setDayOffHasAttendanceError(true);
                setFormError(err.message);
                return;
            }
            if (isClassScheduleWorkerError(err) && err.status === 409) {
                dayOffOpIdRef.current = createOperationId('exc');
            }
            const info = extractScheduleError(err);
            setFormError(info.message);
            toast.error(info.message);
        } finally {
            setSaving(false);
        }
    };

    const handleFormSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!isEdit) {
            void submitCreate(false);
            return;
        }
        const valid = validateFields();
        if (!valid) return;
        if (isRecurring) {
            setConflict(null);
            setStep('confirm_edit');
            return;
        }
        void submitEdit(false);
    };

    const dialogTitle = !isEdit
        ? 'New scheduled event'
        : isClassOwned
            ? step === 'confirm_day_off'
                ? isAdhocClassSession
                    ? 'Cancel class session'
                    : 'Mark Day off'
                : occurrence?.title ?? event?.title ?? 'Class session'
            : isPast
                ? occurrence?.title ?? 'Past occurrence'
                : step === 'confirm_cancel'
                    ? 'Confirm cancellation'
                    : step === 'confirm_edit'
                        ? 'Confirm schedule update'
                        : 'Edit scheduled event';

    const activeAffected =
        step === 'confirm_cancel'
            ? editScopeCounts[isRecurring ? cancelScope : 'this_occurrence']
            : editScopeCounts[isRecurring ? editScope : 'this_occurrence'];

    return (
        <NativeDialog
            opened
            onClose={onClose}
            title={dialogTitle}
            size="md"
            busy={saving}
            className="teacher-modal-dialog teacher-schedule-modal"
        >
            {isClassOwned && occurrence && step === 'class_summary' ? (
                <div className="teacher-schedule-modal__readonly" data-testid="schedule-modal-class-summary">
                    <div className="teacher-schedule-modal__class-badges">
                        <span className="teacher-schedule-modal__class-pill">
                            {classScheduleMeta?.occurrenceKind === 'extra'
                                ? 'Extra session'
                                : classScheduleMeta?.occurrenceKind === 'makeup'
                                    ? 'Make-up session'
                                    : 'Class timetable'}
                        </span>
                        {isClassOccurrenceCanceled && (
                            <span className="teacher-schedule-modal__class-pill is-off">Day off</span>
                        )}
                        {occurrence.exceptionKind === 'moved' && (
                            <span className="teacher-schedule-modal__class-pill is-moved">Moved</span>
                        )}
                        {isPast && (
                            <span className="teacher-schedule-modal__frozen-badge">
                                <IconLock size={13} aria-hidden="true" />
                                <span>Past</span>
                            </span>
                        )}
                    </div>

                    <dl className="teacher-schedule-modal__meta-list">
                        <div>
                            <dt><IconCalendar size={14} aria-hidden="true" /> Date</dt>
                            <dd>{formatVietnamDate(occurrence.localDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</dd>
                        </div>
                        <div>
                            <dt><IconClock size={14} aria-hidden="true" /> Time (Vietnam GMT+7)</dt>
                            <dd>{formatTimeRange(occurrence.startMinute, occurrence.durationMinutes)}</dd>
                        </div>
                        <div>
                            <dt><IconUsers size={14} aria-hidden="true" /> Class</dt>
                            <dd>{getTargetLabel(resolvedTarget)}</dd>
                        </div>
                        <div>
                            <dt><IconRepeat size={14} aria-hidden="true" /> Cadence</dt>
                            <dd>{formatRecurrenceSummary(resolvedRecurrence)}</dd>
                        </div>
                        {classScheduleMeta?.location && (
                            <div>
                                <dt><IconMapPin size={14} aria-hidden="true" /> Location</dt>
                                <dd>{classScheduleMeta.location}</dd>
                            </div>
                        )}
                        {occurrence.exceptionReason && (
                            <div>
                                <dt>Reason</dt>
                                <dd>{occurrence.exceptionReason}</dd>
                            </div>
                        )}
                    </dl>

                    <div className="teacher-schedule-modal__footer teacher-schedule-modal__footer--split">
                        {canRunInlineClassException ? (
                            <button
                                ref={dayOffTriggerRef}
                                type="button"
                                className="teacher-schedule-modal__btn is-danger-ghost"
                                onClick={() => {
                                    setFormError(null);
                                    setDayOffHasAttendanceError(false);
                                    setDayOffReason('');
                                    setDayOffNotifyStudents(!isPast);
                                    dayOffOpIdRef.current = createOperationId('exc');
                                    setStep('confirm_day_off');
                                }}
                            >
                                {isAdhocClassSession ? (
                                    <IconTrash size={15} aria-hidden="true" />
                                ) : (
                                    <IconCalendarOff size={15} aria-hidden="true" />
                                )}
                                <span>{isAdhocClassSession ? 'Cancel session…' : 'Mark Day off…'}</span>
                            </button>
                        ) : (
                            <span />
                        )}

                        <div className="teacher-schedule-modal__footer-right">
                            {ownedClassId && onOpenClassSchedule && (
                                <button
                                    type="button"
                                    className="teacher-schedule-modal__btn"
                                    onClick={() => {
                                        onOpenClassSchedule(ownedClassId, occurrence.occurrenceId, 'timetable');
                                        onClose();
                                    }}
                                >
                                    Open class schedule →
                                </button>
                            )}
                            {ownedClassId && onOpenClassSchedule && !isClassOccurrenceCanceled ? (
                                <button
                                    type="button"
                                    className="teacher-schedule-modal__btn is-primary"
                                    ref={setNativeDialogAutofocus}
                                    onClick={() => {
                                        onOpenClassSchedule(ownedClassId, occurrence.occurrenceId, 'roll-call');
                                        onClose();
                                    }}
                                >
                                    {isPast ? 'Take attendance →' : 'Pre-mark excused →'}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="teacher-schedule-modal__btn is-primary"
                                    ref={setNativeDialogAutofocus}
                                    onClick={onClose}
                                >
                                    Close
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            ) : isClassOwned && occurrence && step === 'confirm_day_off' ? (
                <div className="teacher-schedule-modal__confirm" data-testid="schedule-modal-confirm-day-off">
                    <div className="teacher-schedule-modal__confirm-summary">
                        <p className="teacher-schedule-modal__confirm-lead">
                            {isAdhocClassSession
                                ? `Cancel the ${classScheduleMeta?.occurrenceKind === 'makeup' ? 'make-up' : 'extra'} session for "${getTargetLabel(resolvedTarget)}" on ${formatVietnamDate(occurrence.localDate, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} (${formatTimeRange(occurrence.startMinute, occurrence.durationMinutes)})?`
                                : `Mark "${getTargetLabel(resolvedTarget)}" on ${formatVietnamDate(occurrence.localDate, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} (${formatTimeRange(occurrence.startMinute, occurrence.durationMinutes)}) as a Day off?`}
                        </p>
                    </div>

                    {!isAdhocClassSession && (
                        <div className="teacher-schedule-modal__field">
                            <label htmlFor={`${idPrefix}-dayoff-reason`}>Reason (optional)</label>
                            <input
                                id={`${idPrefix}-dayoff-reason`}
                                type="text"
                                maxLength={200}
                                placeholder="e.g. Public holiday"
                                value={dayOffReason}
                                disabled={saving}
                                onChange={(e) => {
                                    setDayOffReason(e.target.value);
                                    setFormError(null);
                                    setDayOffHasAttendanceError(false);
                                }}
                            />
                        </div>
                    )}

                    <label className="teacher-schedule-modal__checkbox">
                        <input
                            type="checkbox"
                            checked={dayOffNotifyStudents}
                            disabled={saving}
                            onChange={(e) => setDayOffNotifyStudents(e.target.checked)}
                        />
                        <span>Notify students in app</span>
                    </label>

                    {formError && (
                        <div className="teacher-schedule-modal__error teacher-schedule-modal__error--actionable" role="alert">
                            <span>{formError}</span>
                            {dayOffHasAttendanceError && ownedClassId && onOpenClassSchedule && (
                                <button
                                    type="button"
                                    className="teacher-schedule-modal__btn"
                                    onClick={() => {
                                        onOpenClassSchedule(ownedClassId, occurrence.occurrenceId, 'roll-call');
                                        onClose();
                                    }}
                                >
                                    View attendance →
                                </button>
                            )}
                        </div>
                    )}

                    <div className="teacher-schedule-modal__footer">
                        <button
                            type="button"
                            className="teacher-schedule-modal__btn"
                            ref={confirmBackButtonRef}
                            disabled={saving}
                            onClick={() => {
                                setFormError(null);
                                setDayOffHasAttendanceError(false);
                                restoreDayOffFocusRef.current = true;
                                setStep('class_summary');
                            }}
                        >
                            Back
                        </button>
                        <button
                            type="button"
                            className="teacher-schedule-modal__btn is-danger"
                            disabled={saving}
                            onClick={() => void submitClassDayOff()}
                        >
                            {saving
                                ? 'Saving…'
                                : isAdhocClassSession
                                    ? 'Confirm cancellation'
                                    : 'Confirm Day off'}
                        </button>
                    </div>
                </div>
            ) : isPast && occurrence ? (
                <div className="teacher-schedule-modal__readonly">
                    <div className="teacher-schedule-modal__frozen-badge" role="status">
                        <IconLock size={15} aria-hidden="true" />
                        <span>Past occurrence · Frozen</span>
                    </div>
                    <dl className="teacher-schedule-modal__meta-list">
                        <div>
                            <dt><IconCalendar size={14} aria-hidden="true" /> Date</dt>
                            <dd>{formatVietnamDate(occurrence.localDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</dd>
                        </div>
                        <div>
                            <dt><IconClock size={14} aria-hidden="true" /> Time (Vietnam GMT+7)</dt>
                            <dd>{formatTimeRange(occurrence.startMinute, occurrence.durationMinutes)}</dd>
                        </div>
                        <div>
                            <dt><IconUsers size={14} aria-hidden="true" /> Audience</dt>
                            <dd>{getTargetLabel(resolvedTarget)}</dd>
                        </div>
                        <div>
                            <dt><IconRepeat size={14} aria-hidden="true" /> Repeat</dt>
                            <dd>{formatRecurrenceSummary(resolvedRecurrence)}</dd>
                        </div>
                        {event?.notes?.trim() && (
                            <div>
                                <dt>Notes</dt>
                                <dd>{event.notes}</dd>
                            </div>
                        )}
                    </dl>
                    <p className="teacher-schedule-modal__frozen-note">
                        Past dates remain frozen in schedule history and cannot be edited or canceled.
                    </p>
                    <div className="teacher-schedule-modal__footer">
                        {nextUpcomingInSeries && onSelectOccurrence && (
                            <button
                                type="button"
                                className="teacher-schedule-modal__btn"
                                onClick={() => onSelectOccurrence(nextUpcomingInSeries)}
                            >
                                Open next upcoming ({formatVietnamDate(nextUpcomingInSeries.localDate, { month: 'short', day: 'numeric' })})
                            </button>
                        )}
                        <button
                            type="button"
                            className="teacher-schedule-modal__btn is-primary"
                            ref={setNativeDialogAutofocus}
                            onClick={onClose}
                        >
                            Close
                        </button>
                    </div>
                </div>
            ) : step === 'confirm_edit' || step === 'confirm_cancel' ? (
                <div className="teacher-schedule-modal__confirm">
                    {step === 'confirm_cancel' && isRecurring && (
                        <fieldset className="teacher-schedule-modal__scope-group">
                            <legend>Cancel scope</legend>
                            {SCHEDULE_RECURRENCE_SCOPES.map((scopeKey) => {
                                const info = editScopeCounts[scopeKey];
                                return (
                                    <label key={scopeKey} className="teacher-schedule-modal__scope-option">
                                        <input
                                            type="radio"
                                            name={`${idPrefix}-cancel-scope`}
                                            value={scopeKey}
                                            checked={cancelScope === scopeKey}
                                            onChange={() => {
                                                setCancelScope(scopeKey);
                                                clearTransientErrors();
                                            }}
                                        />
                                        <span>
                                            <strong>{SCHEDULE_SCOPE_META[scopeKey].label}</strong>
                                            <small>
                                                {info.affected.length} {info.affected.length === 1 ? 'date' : 'dates'}
                                            </small>
                                        </span>
                                    </label>
                                );
                            })}
                        </fieldset>
                    )}

                    <div className="teacher-schedule-modal__confirm-summary">
                        <p className="teacher-schedule-modal__confirm-lead">
                            {step === 'confirm_cancel'
                                ? `Canceling "${occurrence?.title ?? title}" affects ${activeAffected.affected.length} ${activeAffected.affected.length === 1 ? 'date' : 'dates'}:`
                                : `Updating "${title.trim()}" (${SCHEDULE_SCOPE_META[editScope].label.toLowerCase()}) affects ${activeAffected.affected.length} ${activeAffected.affected.length === 1 ? 'date' : 'dates'}:`}
                        </p>
                        <ul className="teacher-schedule-modal__affected-dates" aria-label="Affected dates">
                            {activeAffected.affected.map((item) => (
                                <li key={item.occurrenceId}>
                                    <span>
                                        {formatVietnamDate(item.localDate, {
                                            weekday: 'short',
                                            month: 'short',
                                            day: 'numeric',
                                            year: 'numeric',
                                        })}
                                    </span>
                                    <span className="teacher-schedule-modal__affected-time">
                                        {formatTimeRange(item.startMinute, item.durationMinutes)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        {activeAffected.frozenPastCount > 0 && (
                            <p className="teacher-schedule-modal__frozen-inline">
                                <IconLock size={13} aria-hidden="true" />
                                <span>
                                    {activeAffected.frozenPastCount}{' '}
                                    {activeAffected.frozenPastCount === 1 ? 'past date stays' : 'past dates stay'} frozen.
                                </span>
                            </p>
                        )}
                    </div>

                    {step === 'confirm_cancel' && showNotifyToggle && (
                        <label className="teacher-schedule-modal__checkbox">
                            <input
                                type="checkbox"
                                checked={cancelNotifyStudents}
                                onChange={(e) => setCancelNotifyStudents(e.target.checked)}
                            />
                            <span>Notify students in app</span>
                        </label>
                    )}

                    {conflict && (
                        <div className="teacher-schedule-modal__conflict" role="alert">
                            <IconAlertTriangle size={16} aria-hidden="true" />
                            <div>
                                <p>{conflict.message}</p>
                                <div className="teacher-schedule-modal__conflict-actions">
                                    <button
                                        type="button"
                                        className="teacher-schedule-modal__btn is-warning"
                                        disabled={saving}
                                        onClick={() =>
                                            void (conflict.operation === 'cancel' ? submitCancel(true) : submitEdit(true))
                                        }
                                    >
                                        {saving ? 'Saving…' : 'Continue anyway'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {formError && (
                        <p className="teacher-schedule-modal__error" role="alert">
                            {formError}
                        </p>
                    )}

                    <div className="teacher-schedule-modal__footer">
                        <button
                            type="button"
                            className="teacher-schedule-modal__btn"
                            ref={confirmBackButtonRef}
                            disabled={saving}
                            onClick={() => {
                                clearTransientErrors();
                                setStep('form');
                            }}
                        >
                            Back
                        </button>
                        <button
                            type="button"
                            className={`teacher-schedule-modal__btn ${step === 'confirm_cancel' ? 'is-danger' : 'is-primary'}`}
                            disabled={saving || activeAffected.affected.length === 0}
                            onClick={() =>
                                void (step === 'confirm_cancel' ? submitCancel(false) : submitEdit(false))
                            }
                        >
                            {saving
                                ? step === 'confirm_cancel'
                                    ? 'Canceling…'
                                    : 'Saving…'
                                : step === 'confirm_cancel'
                                    ? 'Confirm cancellation'
                                    : 'Confirm update'}
                        </button>
                    </div>
                </div>
            ) : (
                <form className="teacher-schedule-modal__form" onSubmit={handleFormSubmit} noValidate>
                    {isEdit && (
                        <div className="teacher-schedule-modal__fixed-row" aria-label="Fixed event settings">
                            <div className="teacher-schedule-modal__fixed-chip">
                                <IconUsers size={14} aria-hidden="true" />
                                <span>Audience: <strong>{getTargetLabel(resolvedTarget)}</strong></span>
                            </div>
                            <div className="teacher-schedule-modal__fixed-chip">
                                <IconRepeat size={14} aria-hidden="true" />
                                <span>Repeat: <strong>{formatRecurrenceSummary(resolvedRecurrence)}</strong></span>
                            </div>
                        </div>
                    )}

                    <div className="teacher-schedule-modal__field">
                        <label htmlFor={`${idPrefix}-title`}>Event title</label>
                        <input
                            id={`${idPrefix}-title`}
                            ref={setNativeDialogAutofocus}
                            type="text"
                            required
                            maxLength={140}
                            value={title}
                            onChange={(e) => {
                                setTitle(e.target.value);
                                clearTransientErrors();
                            }}
                        />
                    </div>

                    <div className="teacher-schedule-modal__row">
                        <div className="teacher-schedule-modal__field">
                            <label htmlFor={`${idPrefix}-date`}>Date (GMT+7)</label>
                            <input
                                id={`${idPrefix}-date`}
                                type="date"
                                required
                                value={localDate}
                                onChange={(e) => {
                                    setLocalDate(e.target.value);
                                    clearTransientErrors();
                                }}
                            />
                        </div>
                        <div className="teacher-schedule-modal__field">
                            <label htmlFor={`${idPrefix}-start`}>Start time</label>
                            <input
                                id={`${idPrefix}-start`}
                                type="time"
                                required
                                value={startTimeText}
                                onChange={(e) => {
                                    setStartTimeText(e.target.value);
                                    clearTransientErrors();
                                }}
                            />
                        </div>
                        <div className="teacher-schedule-modal__field">
                            <label htmlFor={`${idPrefix}-duration`}>Duration</label>
                            <select
                                id={`${idPrefix}-duration`}
                                value={durationMinutes}
                                onChange={(e) => {
                                    setDurationMinutes(Number(e.target.value));
                                    clearTransientErrors();
                                }}
                            >
                                {durationChoices.map((option) => (
                                    <option key={option.value} value={option.value}>
                                        {option.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {!isEdit && (
                        <>
                            <div className="teacher-schedule-modal__row teacher-schedule-modal__row--two">
                                <div className="teacher-schedule-modal__field">
                                    <label htmlFor={`${idPrefix}-audience`}>Audience</label>
                                    <select
                                        id={`${idPrefix}-audience`}
                                        value={targetKey}
                                        onChange={(e) => handleTargetChange(e.target.value)}
                                    >
                                        <optgroup label="Personal">
                                            <option value="private">Private (only me)</option>
                                        </optgroup>
                                        {groupedTargets.classes.length > 0 && (
                                            <optgroup label="Classes">
                                                {groupedTargets.classes.map((target) => (
                                                    <option key={getTargetKey(target)} value={getTargetKey(target)}>
                                                        {getTargetLabel(target)}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        {groupedTargets.savedGroups.length > 0 && (
                                            <optgroup label="Saved student groups">
                                                {groupedTargets.savedGroups.map((target) => (
                                                    <option key={getTargetKey(target)} value={getTargetKey(target)}>
                                                        {getTargetLabel(target)}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        {groupedTargets.students.length > 0 && (
                                            <optgroup label="Students">
                                                {groupedTargets.students.map((target) => (
                                                    <option key={getTargetKey(target)} value={getTargetKey(target)}>
                                                        {getTargetLabel(target)}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                    </select>
                                </div>

                                <div className="teacher-schedule-modal__field">
                                    <label htmlFor={`${idPrefix}-repeat`}>Repeat</label>
                                    <select
                                        id={`${idPrefix}-repeat`}
                                        value={frequency}
                                        onChange={(e) => {
                                            setFrequency(e.target.value as ScheduleRecurrence['frequency']);
                                            clearTransientErrors();
                                        }}
                                    >
                                        <option value="none">Does not repeat</option>
                                        <option value="daily">Daily</option>
                                        <option value="weekly">Weekly</option>
                                        <option value="weekdays">Selected weekdays</option>
                                    </select>
                                </div>
                            </div>

                            {frequency === 'weekdays' && (
                                <fieldset className="teacher-schedule-modal__weekdays">
                                    <legend>Repeat on</legend>
                                    <div className="teacher-schedule-modal__weekday-pills">
                                        {WEEKDAY_OPTIONS.map((day) => {
                                            const active = weekdays.includes(day.value);
                                            return (
                                                <button
                                                    key={day.value}
                                                    type="button"
                                                    aria-pressed={active}
                                                    aria-label={day.label}
                                                    className={`teacher-schedule-modal__weekday-btn${active ? ' is-active' : ''}`}
                                                    onClick={() => toggleWeekday(day.value)}
                                                >
                                                    {day.short}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </fieldset>
                            )}

                            {frequency !== 'none' && (
                                <div className="teacher-schedule-modal__recurrence-end">
                                    <div className="teacher-schedule-modal__row teacher-schedule-modal__row--two">
                                        <div className="teacher-schedule-modal__field">
                                            <label htmlFor={`${idPrefix}-end-mode`}>Ends</label>
                                            <select
                                                id={`${idPrefix}-end-mode`}
                                                value={endMode}
                                                onChange={(e) => {
                                                    setEndMode(e.target.value as EndConditionMode);
                                                    clearTransientErrors();
                                                }}
                                            >
                                                <option value="count">After number of occurrences</option>
                                                <option value="until">On date</option>
                                            </select>
                                        </div>

                                        {endMode === 'count' ? (
                                            <div className="teacher-schedule-modal__field">
                                                <label htmlFor={`${idPrefix}-max-occ`}>Occurrences</label>
                                                <input
                                                    id={`${idPrefix}-max-occ`}
                                                    type="number"
                                                    min={2}
                                                    max={180}
                                                    required
                                                    value={maxOccurrences}
                                                    onChange={(e) => {
                                                        setMaxOccurrences(e.target.value);
                                                        clearTransientErrors();
                                                    }}
                                                />
                                            </div>
                                        ) : (
                                            <div className="teacher-schedule-modal__field">
                                                <label htmlFor={`${idPrefix}-end-date`}>End date</label>
                                                <input
                                                    id={`${idPrefix}-end-date`}
                                                    type="date"
                                                    min={localDate}
                                                    required
                                                    value={endDate}
                                                    onChange={(e) => {
                                                        setEndDate(e.target.value);
                                                        clearTransientErrors();
                                                    }}
                                                />
                                            </div>
                                        )}
                                    </div>

                                    {createPreviewDates.length > 0 && (
                                        <p className="teacher-schedule-modal__preview-pill" role="status">
                                            {createPreviewDates.length}{' '}
                                            {createPreviewDates.length === 1 ? 'occurrence' : 'occurrences'} ·{' '}
                                            {formatVietnamDate(createPreviewDates[0], { month: 'short', day: 'numeric', year: 'numeric' })}
                                            {createPreviewDates.length > 1
                                                ? ` – ${formatVietnamDate(createPreviewDates[createPreviewDates.length - 1], { month: 'short', day: 'numeric', year: 'numeric' })}`
                                                : ''}
                                        </p>
                                    )}
                                </div>
                            )}
                        </>
                    )}

                    {isEdit && isRecurring && (
                        <fieldset className="teacher-schedule-modal__scope-group">
                            <legend>Apply changes to</legend>
                            {SCHEDULE_RECURRENCE_SCOPES.map((scopeKey) => {
                                const info = editScopeCounts[scopeKey];
                                return (
                                    <label key={scopeKey} className="teacher-schedule-modal__scope-option">
                                        <input
                                            type="radio"
                                            name={`${idPrefix}-edit-scope`}
                                            value={scopeKey}
                                            checked={editScope === scopeKey}
                                            onChange={() => {
                                                setEditScope(scopeKey);
                                                clearTransientErrors();
                                            }}
                                        />
                                        <span>
                                            <strong>{SCHEDULE_SCOPE_META[scopeKey].label}</strong>
                                            <small>
                                                {info.affected.length} {info.affected.length === 1 ? 'upcoming date' : 'upcoming dates'}
                                            </small>
                                        </span>
                                    </label>
                                );
                            })}
                            {editScopeCounts[editScope].frozenPastCount > 0 && (
                                <p className="teacher-schedule-modal__frozen-inline">
                                    <IconLock size={13} aria-hidden="true" />
                                    <span>
                                        {editScopeCounts[editScope].frozenPastCount}{' '}
                                        {editScopeCounts[editScope].frozenPastCount === 1 ? 'past date stays' : 'past dates stay'} frozen.
                                    </span>
                                </p>
                            )}
                        </fieldset>
                    )}

                    {showNotifyToggle && (
                        <label className="teacher-schedule-modal__checkbox">
                            <input
                                type="checkbox"
                                checked={notifyStudents}
                                onChange={(e) => setNotifyStudents(e.target.checked)}
                            />
                            <span>Notify students in app</span>
                        </label>
                    )}

                    {conflict && (
                        <div className="teacher-schedule-modal__conflict" role="alert">
                            <IconAlertTriangle size={16} aria-hidden="true" />
                            <div>
                                <p>{conflict.message}</p>
                                <div className="teacher-schedule-modal__conflict-actions">
                                    <button
                                        type="button"
                                        className="teacher-schedule-modal__btn is-warning"
                                        disabled={saving}
                                        onClick={() =>
                                            void (conflict.operation === 'create' ? submitCreate(true) : submitEdit(true))
                                        }
                                    >
                                        {saving ? 'Saving…' : 'Continue anyway'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {formError && (
                        <p className="teacher-schedule-modal__error" role="alert">
                            {formError}
                        </p>
                    )}

                    <div className="teacher-schedule-modal__footer teacher-schedule-modal__footer--split">
                        {isEdit ? (
                            <button
                                type="button"
                                className="teacher-schedule-modal__btn is-danger-ghost"
                                disabled={saving}
                                onClick={() => {
                                    clearTransientErrors();
                                    setCancelScope(editScope);
                                    setCancelNotifyStudents(isAssignedTarget(resolvedTarget));
                                    setStep('confirm_cancel');
                                }}
                            >
                                <IconTrash size={15} aria-hidden="true" />
                                <span>Cancel event…</span>
                            </button>
                        ) : (
                            <span />
                        )}
                        <div className="teacher-schedule-modal__footer-right">
                            <button
                                type="button"
                                className="teacher-schedule-modal__btn"
                                disabled={saving}
                                onClick={onClose}
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                className="teacher-schedule-modal__btn is-primary"
                                disabled={saving}
                            >
                                {saving
                                    ? 'Saving…'
                                    : !isEdit
                                        ? 'Save event'
                                        : isRecurring
                                            ? 'Review dates'
                                            : 'Save changes'}
                            </button>
                        </div>
                    </div>
                </form>
            )}
        </NativeDialog>
    );
};

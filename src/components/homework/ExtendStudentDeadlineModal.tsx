/**
 * ExtendStudentDeadlineModal — Warm-matte LisV2 native <dialog> modal for extending
 * a single student's deadline, pairing TavrixUI SmartRecommendation quick shifts
 * with a live ChangeSummary impact preview in explicit Asia/Ho_Chi_Minh (UTC+7) time.
 */

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { IconAlertCircle, IconCalendarPlus } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';

export interface ExtendStudentDeadlineModalProps {
    isOpen: boolean;
    studentName: string;
    currentDeadline: number;
    onClose: () => void;
    onConfirm: (newDeadline: number) => void;
}

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const HOUR_MS = 60 * 60 * 1000;

function toVietnamInputValue(timestamp: number): string {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: VIETNAM_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(new Date(timestamp));
    const getPart = (type: Intl.DateTimeFormatPartTypes) =>
        parts.find((part) => part.type === type)?.value ?? '00';
    const rawHour = getPart('hour');
    const hour = rawHour === '24' ? '00' : rawHour;
    return `${getPart('year')}-${getPart('month')}-${getPart('day')}T${hour}:${getPart('minute')}`;
}

function parseVietnamInputValue(value: string): number {
    const trimmed = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
        return Number.NaN;
    }
    const normalized = trimmed.length === 16 ? `${trimmed}:00+07:00` : `${trimmed}+07:00`;
    return new Date(normalized).getTime();
}

function formatVietnamDateTime(timestamp: number): string {
    return new Date(timestamp).toLocaleString('en-US', {
        timeZone: VIETNAM_TIMEZONE,
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function formatVietnamCompact(timestamp: number): string {
    return new Date(timestamp).toLocaleString('en-US', {
        timeZone: VIETNAM_TIMEZONE,
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

const SHIFT_PRESETS = [
    { label: '+24 hours', hours: 24 },
    { label: '+3 days', hours: 72 },
    { label: '+1 week', hours: 168 },
] as const;

export default function ExtendStudentDeadlineModal({
    isOpen,
    studentName,
    currentDeadline,
    onClose,
    onConfirm,
}: ExtendStudentDeadlineModalProps) {
    const formId = useId();
    const inputId = useId();

    const computeSuggestedTimestamp = useCallback(
        (hours: number) => Math.max(currentDeadline, Date.now()) + hours * HOUR_MS,
        [currentDeadline]
    );

    const [activePresetHours, setActivePresetHours] = useState<number | null>(24);
    const [value, setValue] = useState(() => toVietnamInputValue(computeSuggestedTimestamp(24)));
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        setActivePresetHours(24);
        setValue(toVietnamInputValue(computeSuggestedTimestamp(24)));
        setError(null);
    }, [computeSuggestedTimestamp, currentDeadline, isOpen, studentName]);

    const parsedValue = useMemo(() => parseVietnamInputValue(value), [value]);

    const applyPreset = (hours: number) => {
        setActivePresetHours(hours);
        setValue(toVietnamInputValue(computeSuggestedTimestamp(hours)));
        setError(null);
    };

    const handleConfirm = useCallback(
        (event: FormEvent) => {
            event.preventDefault();
            const parsed = parseVietnamInputValue(value);

            if (Number.isNaN(parsed)) {
                setError('Please select a valid date and time.');
                return;
            }

            if (parsed <= Date.now()) {
                setError('New deadline must be in the future.');
                return;
            }

            setError(null);
            onConfirm(parsed);
        },
        [onConfirm, value]
    );

    return (
        <NativeDialog
            opened={isOpen}
            onClose={onClose}
            title="Extend Deadline"
            subtitle={studentName}
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage" aria-hidden="true">
                    <IconCalendarPlus size={17} stroke={1.9} />
                </span>
            }
            size="sm"
            className="teacher-modal-dialog"
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={onClose}
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        form={formId}
                        className="assignment-dialog__btn assignment-dialog__btn--primary"
                    >
                        Extend Deadline
                    </button>
                </>
            }
        >
            <form id={formId} onSubmit={handleConfirm} noValidate className="assignment-dialog__field" style={{ gap: '0.85rem' }}>
                {/* TavrixUI Smart Recommendation Quick Shift */}
                <div className="td-smart-rec">
                    <div className="td-smart-rec__top">
                        <span className="td-smart-rec__kicker">
                            <span className="td-signal-bars" aria-hidden="true">
                                <span style={{ height: '4px' }} />
                                <span style={{ height: '7px' }} />
                                <span style={{ height: '10px' }} />
                            </span>
                            Recommended shift
                        </span>
                        <span className="td-card-row__badge">UTC+7</span>
                    </div>
                    <p className="td-smart-rec__headline">
                        {Number.isNaN(parsedValue)
                            ? 'Choose a new deadline'
                            : formatVietnamDateTime(parsedValue)}
                    </p>
                    <div className="td-pill-row" role="group" aria-label="Deadline extension presets">
                        {SHIFT_PRESETS.map((preset) => (
                            <button
                                key={preset.hours}
                                type="button"
                                className={`td-pill${activePresetHours === preset.hours ? ' is-active' : ''}`}
                                onClick={() => applyPreset(preset.hours)}
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>
                </div>

                {/* TavrixUI Change Summary Impact Preview */}
                <div className="td-change-summary" aria-label="Deadline change preview">
                    <div className="td-change-summary__head">
                        <span>Impact preview</span>
                        <span>Individual override</span>
                    </div>
                    <div className="td-change-summary__row">
                        <span className="td-change-summary__label">Current deadline</span>
                        <span className="td-change-summary__val is-neutral">
                            {formatVietnamCompact(currentDeadline)}
                        </span>
                    </div>
                    <div className="td-change-summary__row">
                        <span className="td-change-summary__label">New deadline</span>
                        <span className="td-change-summary__val is-good">
                            {Number.isNaN(parsedValue) ? '—' : formatVietnamCompact(parsedValue)}
                        </span>
                    </div>
                </div>

                <div className="assignment-dialog__field">
                    <label htmlFor={inputId} className="assignment-dialog__label">
                        New deadline (Vietnam time, UTC+7)
                    </label>
                    <input
                        id={inputId}
                        type="datetime-local"
                        className="assignment-dialog__input"
                        ref={setNativeDialogAutofocus}
                        value={value}
                        onChange={(event) => {
                            setValue(event.target.value);
                            setActivePresetHours(null);
                            setError(null);
                        }}
                    />
                    {error ? (
                        <div className="assignment-dialog__alert assignment-dialog__alert--error" role="alert">
                            <IconAlertCircle size={16} className="assignment-dialog__alert-icon" aria-hidden="true" />
                            <span>{error}</span>
                        </div>
                    ) : null}
                </div>
            </form>
        </NativeDialog>
    );
}

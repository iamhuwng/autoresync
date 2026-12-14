import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { IconAlertCircle, IconCalendarTime } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';

export interface BulkExtendModalProps {
    isOpen: boolean;
    selectedCount: number;
    onClose: () => void;
    onConfirm: (params: {
        mode: 'absolute' | 'relative';
        absoluteDate?: number;
        relativeHours?: number;
    }) => void;
}

type ExtendMode = 'absolute' | 'relative';

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';

function formatVietnamDateTimeLocal(timestamp: number): string {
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

function parseVietnamDateTimeLocal(value: string): number {
    const trimmed = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
        return Number.NaN;
    }
    const normalized = trimmed.length === 16 ? `${trimmed}:00+07:00` : `${trimmed}+07:00`;
    return new Date(normalized).getTime();
}

function formatVietnamReadable(timestamp: number): string {
    return new Date(timestamp).toLocaleString('en-US', {
        timeZone: VIETNAM_TIMEZONE,
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function formatRelativeDuration(hours: number): string {
    if (!Number.isFinite(hours) || hours <= 0) return 'Invalid duration';
    if (hours % 168 === 0) {
        const weeks = hours / 168;
        return `+${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
    }
    if (hours % 24 === 0) {
        const days = hours / 24;
        return `+${days} ${days === 1 ? 'day' : 'days'} (+${hours}h)`;
    }
    return `+${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

export function BulkExtendModal({
    isOpen,
    selectedCount,
    onClose,
    onConfirm,
}: BulkExtendModalProps) {
    const formId = useId();
    const absoluteInputId = useId();
    const relativeInputId = useId();

    const [mode, setMode] = useState<ExtendMode>('relative');
    const [absoluteValue, setAbsoluteValue] = useState('');
    const [relativeHours, setRelativeHours] = useState('24');
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        setMode('relative');
        setAbsoluteValue(formatVietnamDateTimeLocal(Date.now() + 24 * 60 * 60 * 1000));
        setRelativeHours('24');
        setError(null);
    }, [isOpen]);

    const relativePresets = useMemo(
        () => [
            { label: '+24 hours', value: '24', note: 'Adds one study day to each assignment.' },
            { label: '+3 days', value: '72', note: 'Covers a weekend or short adjustment.' },
            { label: '+1 week', value: '168', note: 'Shifts every selected deadline by 7 days.' },
        ],
        []
    );

    const parsedAbsolute = useMemo(() => parseVietnamDateTimeLocal(absoluteValue), [absoluteValue]);
    const parsedRelative = Number(relativeHours);
    const activePreset = relativePresets.find((preset) => preset.value === relativeHours);

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        if (mode === 'absolute') {
            if (Number.isNaN(parsedAbsolute) || parsedAbsolute <= Date.now()) {
                setError('Choose a future deadline.');
                return;
            }
            onConfirm({
                mode,
                absoluteDate: parsedAbsolute,
            });
            return;
        }

        if (!Number.isFinite(parsedRelative) || parsedRelative <= 0) {
            setError('Enter a valid number of hours to extend.');
            return;
        }

        onConfirm({
            mode,
            relativeHours: parsedRelative,
        });
    };

    const assignmentLabel = `${selectedCount} ${selectedCount === 1 ? 'assignment' : 'assignments'}`;

    return (
        <NativeDialog
            opened={isOpen}
            onClose={onClose}
            title={`Extend ${assignmentLabel}`}
            ariaLabel="Bulk extend homework deadlines"
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage" aria-hidden="true">
                    <IconCalendarTime size={17} stroke={1.9} />
                </span>
            }
            size="md"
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
                        Extend selected homework
                    </button>
                </>
            }
        >
            <form id={formId} onSubmit={handleSubmit} noValidate className="assignment-dialog__field" style={{ gap: '0.9rem' }}>
                {/* TavrixUI Segmented Control */}
                <div className="td-segmented td-segmented--full" role="tablist" aria-label="Extension mode">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'relative'}
                        className={`td-segmented__opt${mode === 'relative' ? ' is-on' : ''}`}
                        onClick={() => {
                            setMode('relative');
                            setError(null);
                        }}
                    >
                        Extend by
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'absolute'}
                        className={`td-segmented__opt${mode === 'absolute' ? ' is-on' : ''}`}
                        onClick={() => {
                            setMode('absolute');
                            setError(null);
                        }}
                    >
                        Set new deadline
                    </button>
                </div>

                {mode === 'relative' ? (
                    <div className="td-smart-rec">
                        <div className="td-smart-rec__top">
                            <span className="td-smart-rec__kicker">
                                <span className="td-signal-bars" aria-hidden="true">
                                    <span style={{ height: '4px' }} />
                                    <span style={{ height: '7px' }} />
                                    <span style={{ height: '10px' }} />
                                </span>
                                Quick shift
                            </span>
                            <span className="td-card-row__badge">Relative to each due date</span>
                        </div>
                        <p className="td-smart-rec__headline">
                            {formatRelativeDuration(parsedRelative)}
                        </p>
                        {activePreset ? (
                            <p className="assignment-dialog__checkbox-hint">{activePreset.note}</p>
                        ) : null}

                        <div className="td-pill-row" role="group" aria-label="Quick extension presets">
                            {relativePresets.map((preset) => (
                                <button
                                    key={preset.value}
                                    type="button"
                                    className={`td-pill${relativeHours === preset.value ? ' is-active' : ''}`}
                                    onClick={() => {
                                        setRelativeHours(preset.value);
                                        setError(null);
                                    }}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>

                        <div className="assignment-dialog__field">
                            <label className="assignment-dialog__label" htmlFor={relativeInputId}>
                                Custom hours
                            </label>
                            <input
                                id={relativeInputId}
                                type="number"
                                min={1}
                                step={1}
                                className="assignment-dialog__input"
                                ref={setNativeDialogAutofocus}
                                value={relativeHours}
                                onChange={(event) => {
                                    setRelativeHours(event.target.value);
                                    setError(null);
                                }}
                            />
                        </div>
                    </div>
                ) : (
                    <div className="assignment-dialog__field">
                        <label className="assignment-dialog__label" htmlFor={absoluteInputId}>
                            New shared deadline (Vietnam time, UTC+7)
                        </label>
                        <input
                            id={absoluteInputId}
                            type="datetime-local"
                            className="assignment-dialog__input"
                            ref={setNativeDialogAutofocus}
                            value={absoluteValue}
                            onChange={(event) => {
                                setAbsoluteValue(event.target.value);
                                setError(null);
                            }}
                        />
                    </div>
                )}

                {/* TavrixUI Change Summary Impact Preview */}
                <div className="td-change-summary" aria-label="Bulk extension preview">
                    <div className="td-change-summary__head">
                        <span>Impact preview</span>
                        <span>Bulk update</span>
                    </div>
                    <div className="td-change-summary__row">
                        <span className="td-change-summary__label">Assignments affected</span>
                        <span className="td-change-summary__val">{assignmentLabel}</span>
                    </div>
                    <div className="td-change-summary__row">
                        <span className="td-change-summary__label">
                            {mode === 'relative' ? 'Deadline shift' : 'Shared due date'}
                        </span>
                        <span className="td-change-summary__val is-good">
                            {mode === 'relative'
                                ? formatRelativeDuration(parsedRelative)
                                : Number.isNaN(parsedAbsolute)
                                    ? 'Select a date & time'
                                    : formatVietnamReadable(parsedAbsolute)}
                        </span>
                    </div>
                </div>

                {error ? (
                    <div className="assignment-dialog__alert assignment-dialog__alert--error" role="alert">
                        <IconAlertCircle size={16} className="assignment-dialog__alert-icon" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                ) : null}
            </form>
        </NativeDialog>
    );
}

export default BulkExtendModal;

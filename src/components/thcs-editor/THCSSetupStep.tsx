import React, { useMemo, useState } from 'react';
import { THCSTemplatePicker } from './THCSTemplatePicker';
import type { THCSTestMetadata } from '../../types/thcs-test.types';
import { DURATION_PRESETS, GRADE_LEVELS, EXAM_TYPE_OPTIONS } from '../../types/thcs-test.types';
import { THCS_EXAM_BLUEPRINTS, type ThcsExamBlueprint } from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';
import './THCSSetupStep.css';

export interface THCSSetupStepProps {
    metadata: THCSTestMetadata;
    isPublic: boolean;
    isEditMode: boolean;
    readOnly?: boolean;
    /** Hide Test Title input when the host surface already renders an inline editable title (e.g. Phase 2 Modal header) */
    hideTitle?: boolean;
    /** Render Settings as an expanded two-plane Split Desk (Phase 2 Modal Settings tab) instead of a collapsible Advanced Settings drawer */
    layout?: 'wizard' | 'split';
    /** Optional quiet provenance footer shown inside collapsible Record details in split Settings mode */
    recordMeta?: React.ReactNode;
    /** Optional inline field errors displayed directly under fields */
    fieldErrors?: { title?: string; examType?: string; duration?: string };
    onMetadataChange: <K extends keyof THCSTestMetadata>(field: K, value: THCSTestMetadata[K]) => void;
    onIsPublicChange: (value: boolean) => void;
    onTemplateSelect?: (template: any) => void;
    onApplyBlueprint?: (blueprint: ThcsExamBlueprint) => void;
    onDocumentParsed?: (parsed: any) => void;
    onParsedProceed?: (finalParsed: any) => void;
    onStartBlank?: () => void;
    onStartPasteText?: () => void;
    onAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

const TIMER_MODES = [
    { value: 'strict' as const, title: 'Strict', desc: 'Auto-submit at 0:00' },
    { value: 'informational' as const, title: 'Informational', desc: 'Shown, no auto-submit' },
    { value: 'none' as const, title: 'None', desc: 'No timer displayed' },
];

const formatTimerModeLabel = (mode?: THCSTestMetadata['timerMode']) => {
    if (mode === 'informational') return 'Informational timer';
    if (mode === 'none') return 'No timer';
    return 'Strict timer';
};

const THCSSetupStep: React.FC<THCSSetupStepProps> = ({
    metadata,
    isPublic,
    isEditMode,
    readOnly = false,
    hideTitle = false,
    layout = 'wizard',
    recordMeta,
    fieldErrors,
    onMetadataChange,
    onIsPublicChange,
    onTemplateSelect,
    onApplyBlueprint,
    onStartBlank,
    onStartPasteText,
    onAction,
}) => {
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [showTemplatePicker, setShowTemplatePicker] = useState(false);
    const [tagInput, setTagInput] = useState('');

    const currentTimerMode = metadata.timerMode || 'strict';

    const advancedSummary = useMemo(() => {
        const parts = [
            formatTimerModeLabel(currentTimerMode),
            metadata.subjectVariant?.trim() || null,
            metadata.province?.trim() || null,
            isPublic ? 'Public Library' : 'Private',
        ].filter(Boolean);
        return parts.join(' · ');
    }, [currentTimerMode, isPublic, metadata.province, metadata.subjectVariant]);

    const addTag = () => {
        if (readOnly) return;
        const tag = tagInput.trim();
        if (tag && !metadata.tags?.includes(tag)) {
            onMetadataChange('tags', [...(metadata.tags || []), tag]);
        }
        setTagInput('');
    };

    const removeTag = (tagToRemove: string) => {
        if (readOnly) return;
        onMetadataChange('tags', metadata.tags?.filter((value) => value !== tagToRemove));
    };

    const primaryFields = (
        <>
            {!hideTitle && (
                <label className="thcs-field">
                    <span className="thcs-field__label">Test Title</span>
                    <input
                        className="thcs-line-input thcs-line-input--title"
                        type="text"
                        placeholder="Đề kiểm tra giữa kì 1 — Tiếng Anh 9"
                        maxLength={200}
                        disabled={readOnly}
                        aria-invalid={Boolean(fieldErrors?.title) || undefined}
                        value={metadata.title}
                        onChange={(e) => onMetadataChange('title', e.target.value)}
                    />
                    {fieldErrors?.title && (
                        <span className="thcs-field__error" role="alert">
                            {fieldErrors.title}
                        </span>
                    )}
                </label>
            )}

            <div className="thcs-setup-grid">
                <div className="thcs-field">
                    <label className="thcs-field__label" htmlFor={`thcs-grade-select-${layout}`}>
                        Grade Level
                    </label>
                    <div className="thcs-chip-row" role="group" aria-label="Quick grade selection">
                        {GRADE_LEVELS.map((grade) => {
                            const active = metadata.gradeLevel === grade;
                            return (
                                <button
                                    key={grade}
                                    type="button"
                                    className={`thcs-chip${active ? ' is-active' : ''}`}
                                    aria-pressed={active}
                                    disabled={readOnly}
                                    onClick={() => onMetadataChange('gradeLevel', grade as THCSTestMetadata['gradeLevel'])}
                                >
                                    G{grade}
                                </button>
                            );
                        })}
                    </div>
                    <select
                        id={`thcs-grade-select-${layout}`}
                        className="thcs-line-select thcs-sd-sr-only"
                        aria-label="Grade Level"
                        disabled={readOnly}
                        value={metadata.gradeLevel?.toString() || ''}
                        onChange={(e) => onMetadataChange('gradeLevel', Number(e.target.value) as THCSTestMetadata['gradeLevel'])}
                    >
                        <option value="" disabled>Select grade</option>
                        {GRADE_LEVELS.map((grade) => (
                            <option key={grade} value={grade}>Grade {grade}</option>
                        ))}
                    </select>
                </div>

                <div className="thcs-field">
                    <label className="thcs-field__label" htmlFor={`thcs-exam-type-${layout}`}>
                        Exam Type
                    </label>
                    <div className="thcs-chip-row" role="group" aria-label="Quick exam type selection">
                        {(['giữa kì', 'cuối kì', 'thi vào 10', 'ôn tập'] as const).map((preset) => {
                            const active = metadata.examType === preset;
                            return (
                                <button
                                    key={preset}
                                    type="button"
                                    className={`thcs-chip${active ? ' is-active' : ''}`}
                                    aria-pressed={active}
                                    disabled={readOnly}
                                    onClick={() => onMetadataChange('examType', preset)}
                                >
                                    {preset}
                                </button>
                            );
                        })}
                    </div>
                    <select
                        id={`thcs-exam-type-${layout}`}
                        className="thcs-line-select"
                        aria-label="Exam Type"
                        disabled={readOnly}
                        value={metadata.examType || ''}
                        onChange={(e) => onMetadataChange('examType', e.target.value)}
                        style={{ marginTop: '0.2rem' }}
                    >
                        <option value="" disabled>Or select unit / exam type</option>
                        {EXAM_TYPE_OPTIONS.map((exam) => (
                            <option key={exam} value={exam}>{exam}</option>
                        ))}
                    </select>
                    {fieldErrors?.examType && (
                        <span className="thcs-field__error" role="alert">
                            {fieldErrors.examType}
                        </span>
                    )}
                </div>
            </div>

            <fieldset className="thcs-setup-duration" disabled={readOnly}>
                <legend className="thcs-field__label">Duration</legend>
                <div className="thcs-setup-duration-row">
                    <div className="thcs-setup-presets">
                        {DURATION_PRESETS.map((duration) => (
                            <button
                                type="button"
                                key={duration}
                                className={`thcs-setup-preset${metadata.duration === duration ? ' is-active' : ''}`}
                                aria-pressed={metadata.duration === duration}
                                disabled={readOnly}
                                onClick={() => onMetadataChange('duration', duration)}
                            >
                                {duration}m
                            </button>
                        ))}
                    </div>
                    <label className="thcs-setup-custom">
                        <span>Custom</span>
                        <input
                            className="thcs-line-input"
                            type="number"
                            min={5}
                            max={300}
                            step={5}
                            placeholder="—"
                            aria-label="Custom duration in minutes"
                            disabled={readOnly}
                            value={!DURATION_PRESETS.includes(metadata.duration as any) ? metadata.duration || '' : ''}
                            onChange={(e) => {
                                const value = Number(e.target.value);
                                if (value > 0) onMetadataChange('duration', value);
                            }}
                        />
                        <span>min</span>
                    </label>
                </div>
            </fieldset>
        </>
    );

    const metadataDetailFields = (
        <>
            <div className="thcs-setup-grid">
                <label className="thcs-field">
                    <span className="thcs-field__label">Textbook Series</span>
                    <input
                        className="thcs-line-input"
                        placeholder="e.g., Global Success, Friends Plus"
                        disabled={readOnly}
                        value={metadata.subjectVariant || ''}
                        onChange={(e) => onMetadataChange('subjectVariant', e.target.value || undefined)}
                    />
                </label>

                <label className="thcs-field">
                    <span className="thcs-field__label">Province</span>
                    <input
                        className="thcs-line-input"
                        placeholder="e.g., Hà Nội"
                        disabled={readOnly}
                        value={metadata.province || ''}
                        onChange={(e) => onMetadataChange('province', e.target.value || undefined)}
                    />
                </label>
            </div>

            <label className="thcs-field">
                <span className="thcs-field__label">School</span>
                <input
                    className="thcs-line-input"
                    placeholder="e.g., THCS Nguyễn Du"
                    disabled={readOnly}
                    value={metadata.school || ''}
                    onChange={(e) => onMetadataChange('school', e.target.value || undefined)}
                />
            </label>

            <label className="thcs-field">
                <span className="thcs-field__label">Description</span>
                <textarea
                    className="thcs-line-textarea"
                    placeholder="Optional description"
                    rows={2}
                    disabled={readOnly}
                    value={metadata.description || ''}
                    onChange={(e) => onMetadataChange('description', e.target.value || undefined)}
                />
            </label>
        </>
    );

    const timerAndLibraryControls = (
        <>
            <fieldset className="thcs-setup-timer-fieldset" disabled={readOnly}>
                <legend className="thcs-field__label">Timer Mode</legend>
                <div className={`thcs-setup-timer-grid${layout === 'split' ? ' thcs-setup-timer-grid--stack' : ''}`}>
                    {TIMER_MODES.map((mode) => {
                        const checked = currentTimerMode === mode.value;
                        return (
                            <label key={mode.value} className={`thcs-setup-radio-row${checked ? ' is-on' : ''}`}>
                                <input
                                    className="thcs-radio"
                                    type="radio"
                                    name={`thcs-timer-mode-${layout}`}
                                    value={mode.value}
                                    checked={checked}
                                    disabled={readOnly}
                                    onChange={() => onMetadataChange('timerMode', mode.value)}
                                />
                                <span>
                                    <strong>{mode.title}</strong>
                                    <small>{mode.desc}</small>
                                </span>
                            </label>
                        );
                    })}
                </div>
            </fieldset>

            <label className="thcs-field">
                <span className="thcs-field__label">Tags</span>
                <input
                    className="thcs-line-input"
                    placeholder={readOnly ? 'No tags' : 'Type tag and press Enter'}
                    disabled={readOnly}
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onBlur={addTag}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            addTag();
                        }
                    }}
                />
            </label>

            {!!metadata.tags?.length && (
                <div className="thcs-q-token-list">
                    {metadata.tags.map((tag) => (
                        <span key={tag} className="thcs-q-token">
                            {tag}
                            {!readOnly && (
                                <button
                                    type="button"
                                    aria-label={`Remove tag ${tag}`}
                                    onClick={() => removeTag(tag)}
                                >
                                    ×
                                </button>
                            )}
                        </span>
                    ))}
                </div>
            )}

            <label className="thcs-setup-public">
                <input
                    className="thcs-check"
                    type="checkbox"
                    checked={isPublic}
                    disabled={readOnly}
                    onChange={(e) => onIsPublicChange(e.target.checked)}
                />
                <span>
                    <strong>Share in Public Library</strong>
                    <small>Allow other teachers to assign or copy this test</small>
                </span>
            </label>
        </>
    );

    if (layout === 'split') {
        return (
            <div className="thcs-setup-split">
                <div className="thcs-setup-split__left">
                    {primaryFields}
                    {metadataDetailFields}
                </div>
                <div className="thcs-setup-split__right">
                    <span className="thcs-micro">Timer &amp; Library</span>
                    {timerAndLibraryControls}
                    {recordMeta && (
                        <details className="thcs-details thcs-setup-record-meta">
                            <summary>
                                <span className="thcs-details__title">Record details</span>
                                <span className="thcs-details__preview">ID &amp; timestamps</span>
                            </summary>
                            <div className="thcs-details__body">{recordMeta}</div>
                        </details>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className="thcs-setup">
            <div className="thcs-setup-fields">{primaryFields}</div>

            <details
                className="thcs-details thcs-setup-advanced"
                open={advancedOpen}
                onToggle={(event) => {
                    const nextOpen = event.currentTarget.open;
                    if (nextOpen !== advancedOpen) {
                        onAction?.('thcsSetupAdvancedToggled', { expanded: nextOpen });
                        setAdvancedOpen(nextOpen);
                    }
                }}
            >
                <summary>
                    <span className="thcs-details__title">Advanced Settings</span>
                    <span className="thcs-details__preview">{advancedSummary}</span>
                </summary>
                <div className="thcs-details__body">
                    {timerAndLibraryControls}
                    {metadataDetailFields}
                </div>
            </details>

            {!isEditMode && !readOnly && (
                <>
                    {onApplyBlueprint && (
                        <section className="thcs-setup-start" aria-label="Exam blueprints">
                            <h3 className="thcs-micro">Exam Blueprints</h3>
                            <div className="thcs-setup-start-grid">
                                {THCS_EXAM_BLUEPRINTS.map((bp) => (
                                    <button
                                        key={bp.id}
                                        type="button"
                                        className="thcs-setup-start-card"
                                        onClick={() => onApplyBlueprint(bp)}
                                    >
                                        <strong>{bp.name}</strong>
                                        <span>{bp.subtitle}</span>
                                        <span className="thcs-bp-outline">
                                            {bp.outline.join(' · ')}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    <section className="thcs-setup-start" aria-label="Start from">
                    <h3 className="thcs-micro">Start from</h3>
                    <div className="thcs-setup-start-grid">
                        <button
                            type="button"
                            className="thcs-setup-start-card"
                            onClick={() => {
                                onAction?.('thcsSetupTemplateOpened');
                                setShowTemplatePicker(true);
                            }}
                        >
                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                <rect x="5" y="3" width="14" height="18" rx="2" stroke="currentColor" strokeWidth="1.7" />
                                <path d="M9 8h6M9 12h6M9 16h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                            </svg>
                            <strong>Template</strong>
                            <span>Reuse a saved section and point structure.</span>
                        </button>

                        <button
                            type="button"
                            className="thcs-setup-start-card"
                            onClick={onStartPasteText}
                        >
                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                <path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            <strong>Paste Test</strong>
                            <span>Paste extracted text and import into Studio.</span>
                        </button>

                        <button
                            type="button"
                            className="thcs-setup-start-card"
                            onClick={onStartBlank}
                        >
                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                            </svg>
                            <strong>Start Blank</strong>
                            <span>Go straight to the question builder.</span>
                        </button>
                    </div>
                </section>
                </>
            )}

            <THCSTemplatePicker
                opened={showTemplatePicker}
                onClose={() => {
                    onAction?.('thcsSetupTemplateClosed');
                    setShowTemplatePicker(false);
                }}
                onSelect={(template) => {
                    setShowTemplatePicker(false);
                    onTemplateSelect?.(template);
                }}
            />
        </div>
    );
};

export default THCSSetupStep;

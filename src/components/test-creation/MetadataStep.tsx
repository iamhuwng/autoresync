/**
 * MetadataStep Component
 *
 * Step 3 of the Test Creation Modal.
 * Collects test metadata: Title, Format, Duration, Target Band, CEFR Level, Difficulty, Description.
 *
 * @module MetadataStep
 */

import React, { useEffect, useId } from 'react';
import '../teacher-ui/TeacherMaterialsModals.css';
import {
    type TestType,
    type SkillType,
    type TestFormat,
    type DraftMetadata,
    type CEFRLevel,
    type IELTSBand,
    type DifficultyLevel,
    DURATION_OPTIONS,
    generateDefaultTitle,
} from '../../types/draft.types';

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

export interface MetadataStepProps {
    /** Current metadata values */
    metadata: Partial<DraftMetadata>;
    /** Test format (academic/general) */
    format: TestFormat;
    /** Selected test type */
    testType: TestType | null;
    /** Selected skill type */
    skillType: SkillType | null;
    /** Callback to update metadata and format */
    onUpdate: (metadata: Partial<DraftMetadata>, format: TestFormat) => void;
}

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

const CEFR_LEVELS: { value: CEFRLevel; label: string; description: string }[] = [
    { value: 'A1', label: 'A1 - Beginner', description: 'Basic phrases and expressions' },
    { value: 'A2', label: 'A2 - Elementary', description: 'Simple everyday language' },
    { value: 'B1', label: 'B1 - Intermediate', description: 'Main points on familiar matters' },
    { value: 'B2', label: 'B2 - Upper Intermediate', description: 'Complex topics and discussions' },
    { value: 'C1', label: 'C1 - Advanced', description: 'Fluent and spontaneous expression' },
    { value: 'C2', label: 'C2 - Proficient', description: 'Near-native proficiency' },
];

const IELTS_BANDS: { value: IELTSBand; label: string }[] = [
    { value: '4.0', label: '4.0' },
    { value: '4.5', label: '4.5' },
    { value: '5.0', label: '5.0' },
    { value: '5.5', label: '5.5' },
    { value: '6.0', label: '6.0' },
    { value: '6.5', label: '6.5' },
    { value: '7.0', label: '7.0' },
    { value: '7.5', label: '7.5' },
    { value: '8.0', label: '8.0' },
    { value: '8.5', label: '8.5' },
    { value: '9.0', label: '9.0' },
];

const DIFFICULTY_LEVELS: { value: DifficultyLevel; label: string }[] = [
    { value: 'Beginner', label: 'Beginner' },
    { value: 'Intermediate', label: 'Intermediate' },
    { value: 'Advanced', label: 'Advanced' },
];

const FORMAT_OPTIONS: { value: TestFormat; label: string; description: string }[] = [
    { value: 'academic', label: 'Academic', description: 'For university admission' },
    { value: 'general', label: 'General Training', description: 'For work or migration' },
];

const LISTENING_DEFAULT_DURATION_MINUTES = 30;
const LISTENING_DURATION_OPTIONS = [20, 30, 40, 60] as const;

// ═══════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════

const MetadataStep: React.FC<MetadataStepProps> = ({
    metadata,
    format,
    testType,
    skillType,
    onUpdate,
}) => {
    const baseId = useId();
    const titleId = `${baseId}-title`;
    const durationId = `${baseId}-duration`;
    const bandId = `${baseId}-band`;
    const cefrId = `${baseId}-cefr`;
    const descriptionId = `${baseId}-description`;

    // Generate default title on mount if not set
    useEffect(() => {
        if (!metadata.title && testType && skillType) {
            const defaultTitle = generateDefaultTitle(testType, skillType);
            onUpdate({ ...metadata, title: defaultTitle }, format);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [testType, skillType]);

    const handleChange = (field: keyof DraftMetadata, value: unknown) => {
        onUpdate({ ...metadata, [field]: value }, format);
    };

    const handleFormatChange = (newFormat: TestFormat) => {
        onUpdate(metadata, newFormat);
    };

    const isIELTS = testType === 'IELTS';
    const durationOptions = skillType === 'listening' ? LISTENING_DURATION_OPTIONS : DURATION_OPTIONS;
    const defaultDuration = skillType === 'listening'
        ? LISTENING_DEFAULT_DURATION_MINUTES
        : DURATION_OPTIONS[2];

    return (
        <div className="tm-stack" style={{ maxWidth: 620, margin: '0 auto', width: '100%' }}>
            {/* Title */}
            <div className="tm-field">
                <label className="tm-label" htmlFor={titleId}>
                    Test Title
                    <span className="tm-required" aria-hidden="true">*</span>
                </label>
                <input
                    id={titleId}
                    type="text"
                    className="tm-input"
                    value={metadata.title || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleChange('title', e.target.value)}
                    placeholder={testType && skillType
                        ? `${testType} ${skillType.charAt(0).toUpperCase() + skillType.slice(1)} Test`
                        : 'Enter test title'
                    }
                />
                <p className="tm-muted">
                    This will be displayed to students when they see the test
                </p>
            </div>

            {/* Format (IELTS only) */}
            {isIELTS && (
                <div className="tm-field">
                    <span className="tm-label">Test Format</span>
                    <div
                        className="tm-seg"
                        role="group"
                        aria-label="Test Format"
                        style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', width: '100%' }}
                    >
                        {FORMAT_OPTIONS.map((option) => {
                            const isSelected = format === option.value;
                            return (
                                <button
                                    key={option.value}
                                    type="button"
                                    className={`tm-seg__item ${isSelected ? 'is-active' : ''}`.trim()}
                                    aria-pressed={isSelected}
                                    onClick={() => handleFormatChange(option.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            handleFormatChange(option.value);
                                        }
                                    }}
                                    style={{
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        padding: '8px 12px',
                                        gap: 2,
                                    }}
                                >
                                    <span>{option.label}</span>
                                    <span style={{ fontSize: '0.72rem', fontWeight: 400, color: 'var(--teacher-muted, #63685e)' }}>
                                        {option.description}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Duration and Target Band (row) */}
            <div className="tm-grid-2">
                <div className="tm-field">
                    <label className="tm-label" htmlFor={durationId}>Duration</label>
                    <select
                        id={durationId}
                        className="tm-select"
                        value={metadata.duration || defaultDuration}
                        onChange={(e) => handleChange('duration', parseInt(e.target.value, 10))}
                    >
                        {durationOptions.map((duration) => (
                            <option key={duration} value={duration}>
                                {duration} minutes
                            </option>
                        ))}
                    </select>
                </div>

                {isIELTS && (
                    <div className="tm-field">
                        <label className="tm-label" htmlFor={bandId}>Target Band</label>
                        <select
                            id={bandId}
                            className="tm-select"
                            value={metadata.targetBand || ''}
                            onChange={(e) => handleChange('targetBand', e.target.value as IELTSBand)}
                        >
                            <option value="">Select band...</option>
                            {IELTS_BANDS.map((band) => (
                                <option key={band.value} value={band.value}>
                                    Band {band.label}
                                </option>
                            ))}
                        </select>
                    </div>
                )}
            </div>

            {/* CEFR Level and Difficulty (row) */}
            <div className="tm-grid-2">
                <div className="tm-field">
                    <label className="tm-label" htmlFor={cefrId}>CEFR Level</label>
                    <select
                        id={cefrId}
                        className="tm-select"
                        value={metadata.cefrLevel || ''}
                        onChange={(e) => handleChange('cefrLevel', e.target.value as CEFRLevel)}
                    >
                        <option value="">Select level...</option>
                        {CEFR_LEVELS.map((level) => (
                            <option key={level.value} value={level.value}>
                                {level.label}
                            </option>
                        ))}
                    </select>
                </div>

                <div className="tm-field">
                    <span className="tm-label">Difficulty</span>
                    <div
                        className="tm-seg"
                        role="group"
                        aria-label="Difficulty"
                        style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', width: '100%' }}
                    >
                        {DIFFICULTY_LEVELS.map((diff) => {
                            const isSelected = metadata.difficulty === diff.value;
                            return (
                                <button
                                    key={diff.value}
                                    type="button"
                                    className={`tm-seg__item ${isSelected ? 'is-active' : ''}`.trim()}
                                    aria-pressed={isSelected}
                                    onClick={() => handleChange('difficulty', diff.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            handleChange('difficulty', diff.value);
                                        }
                                    }}
                                >
                                    {diff.label}
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Description */}
            <div className="tm-field">
                <label className="tm-label" htmlFor={descriptionId}>Description</label>
                <textarea
                    id={descriptionId}
                    className="tm-textarea"
                    value={metadata.description || ''}
                    onChange={(e) => handleChange('description', e.target.value)}
                    placeholder="Add a description for this test (optional)..."
                    rows={3}
                />
                <p className="tm-muted">
                    Describe what this test covers or any special instructions
                </p>
            </div>
        </div>
    );
};

export default MetadataStep;

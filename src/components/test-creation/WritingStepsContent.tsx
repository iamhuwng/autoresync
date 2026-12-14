/**
 * WritingStepsContent — In-modal wizard steps for IELTS Writing test creation.
 *
 * Three steps using LisV2 warm-matte .tm-* primitives:
 *   Step 1 (writing-metadata): Title, Duration segmented control, Advanced Settings
 *   Step 2 (writing-format): Task 1 Only / Task 2 Only / Full Test format selection
 *   Step 3 (writing-content): Task prompt panels for the selected format
 *
 * NO MANTINE IMPORTS
 */

import React, { useState, useCallback, useId, useRef } from 'react';
import {
    IconAward,
    IconChartBar,
    IconChevronRight,
    IconFileText,
    IconLayoutColumns,
    IconMoodSmile,
    IconPhotoPlus,
    IconX,
} from '@tabler/icons-react';
import '../teacher-ui/TeacherMaterialsModals.css';
import r2StorageService from '../../services/r2Storage';
import type { WritingTask1Type, WritingTask2Type } from '../../types/ielts-writing.types';

const Collapse: React.FC<{ in: boolean; children: React.ReactNode }> = ({
    in: opened,
    children,
}) => (opened ? <div>{children}</div> : null);

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

export interface WritingMetadataFields {
    title: string;
    description?: string;
    duration: number;
    difficulty?: 'beginner' | 'intermediate' | 'advanced';
    targetBand?: number;
    tags?: string[];
}

export interface WritingTaskFields {
    taskType: string;
    promptText: string;
    promptImageUrl?: string;
    _imageKey?: string;
    wordMinimum: number;
    recommendedTimeMinutes: number;
    modelAnswer?: string;
    showModelAnswerToStudent: boolean;
}

export type WritingFormat = 'task1-only' | 'task2-only' | 'full-test';

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

const DURATION_PRESETS = [20, 40, 60, 90];

const DIFFICULTY_OPTIONS: {
    value: 'beginner' | 'intermediate' | 'advanced';
    label: string;
    icon: React.ReactNode;
}[] = [
    { value: 'beginner', label: 'Beginner', icon: <IconMoodSmile size={16} aria-hidden="true" /> },
    { value: 'intermediate', label: 'Intermediate', icon: <IconChartBar size={16} aria-hidden="true" /> },
    { value: 'advanced', label: 'Advanced', icon: <IconAward size={16} aria-hidden="true" /> },
];

const FORMAT_OPTIONS: {
    value: WritingFormat;
    label: string;
    description: string;
    icon: React.ReactNode;
}[] = [
    {
        value: 'task1-only',
        label: 'Task 1 Only',
        description: 'Graph/Chart/Diagram description (150+ words)',
        icon: <IconChartBar size={24} aria-hidden="true" />,
    },
    {
        value: 'task2-only',
        label: 'Task 2 Only',
        description: 'Essay writing (250+ words)',
        icon: <IconFileText size={24} aria-hidden="true" />,
    },
    {
        value: 'full-test',
        label: 'Full Test',
        description: 'Both Task 1 & Task 2',
        icon: <IconLayoutColumns size={24} aria-hidden="true" />,
    },
];

const TASK1_TYPES: { value: WritingTask1Type; label: string }[] = [
    { value: 'bar-chart', label: 'Bar Chart' },
    { value: 'line-graph', label: 'Line Graph' },
    { value: 'pie-chart', label: 'Pie Chart' },
    { value: 'table', label: 'Table' },
    { value: 'process-diagram', label: 'Process Diagram' },
    { value: 'map', label: 'Map' },
    { value: 'mixed', label: 'Mixed' },
];

const TASK2_TYPES: { value: WritingTask2Type; label: string }[] = [
    { value: 'opinion', label: 'Opinion' },
    { value: 'discussion', label: 'Discussion' },
    { value: 'problem-solution', label: 'Problem/Solution' },
    { value: 'advantages-disadvantages', label: 'Adv./Disadv.' },
    { value: 'two-part-question', label: 'Two-Part Question' },
];

const MAX_PROMPT_CHARS = 2000;

const dividerStyle: React.CSSProperties = {
    height: 1,
    background: 'var(--teacher-border-soft, #efece3)',
};

// ═══════════════════════════════════════════════════════════════
// STEP 1: WRITING METADATA
// ═══════════════════════════════════════════════════════════════

interface WritingMetadataStepProps {
    metadata: WritingMetadataFields;
    onChange: (updated: WritingMetadataFields) => void;
}

export const WritingMetadataStep: React.FC<WritingMetadataStepProps> = ({ metadata, onChange }) => {
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const titleId = useId();
    const selectedDuration = metadata.duration;

    const update = <K extends keyof WritingMetadataFields>(key: K, val: WritingMetadataFields[K]) => {
        onChange({ ...metadata, [key]: val });
    };

    return (
        <div className="tm-inset tm-stack" style={{ maxWidth: 640, margin: '0 auto', width: '100%' }}>
            {/* Test Title */}
            <div className="tm-field">
                <label className="tm-label" htmlFor={titleId}>Test Title</label>
                <input
                    id={titleId}
                    type="text"
                    className="tm-input"
                    placeholder="e.g., IELTS Writing Practice — Line Graphs"
                    maxLength={200}
                    value={metadata.title}
                    onChange={(e) => update('title', e.target.value)}
                />
            </div>

            <div style={dividerStyle} />

            {/* Duration segmented control + custom input */}
            <div className="tm-field">
                <span className="tm-label">Duration</span>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div className="tm-seg" role="group" aria-label="Duration presets">
                        {DURATION_PRESETS.map((d) => {
                            const isActive = selectedDuration === d;
                            return (
                                <button
                                    key={d}
                                    type="button"
                                    className={`tm-seg__item ${isActive ? 'is-active' : ''}`.trim()}
                                    aria-pressed={isActive}
                                    onClick={() => update('duration', d)}
                                >
                                    {d}m
                                </button>
                            );
                        })}
                    </div>
                    <input
                        type="number"
                        className="tm-input"
                        aria-label="Custom duration in minutes"
                        min={5}
                        max={300}
                        step={5}
                        value={!DURATION_PRESETS.includes(selectedDuration) ? selectedDuration : ''}
                        placeholder="min"
                        onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (!isNaN(v) && v > 0) update('duration', v);
                        }}
                        style={{ width: 72, textAlign: 'center' }}
                    />
                </div>
            </div>

            {/* Advanced Settings Accordion */}
            <button
                type="button"
                className="tm-btn tm-btn--ghost tm-btn--sm"
                onClick={() => setAdvancedOpen(!advancedOpen)}
                aria-expanded={advancedOpen}
                style={{ alignSelf: 'flex-start', paddingLeft: 0, color: 'var(--teacher-heading, #384a3b)', fontWeight: 600 }}
            >
                <IconChevronRight
                    size={16}
                    aria-hidden="true"
                    style={{
                        transition: 'transform 140ms ease',
                        transform: advancedOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                    }}
                />
                Advanced Settings
            </button>

            <Collapse in={advancedOpen}>
                <div className="tm-stack">
                    {/* Difficulty segmented control */}
                    <div className="tm-field">
                        <span className="tm-label">Difficulty</span>
                        <div
                            className="tm-seg"
                            role="group"
                            aria-label="Difficulty"
                            style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', width: '100%' }}
                        >
                            {DIFFICULTY_OPTIONS.map((opt) => {
                                const isActive = metadata.difficulty === opt.value;
                                return (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        className={`tm-seg__item ${isActive ? 'is-active' : ''}`.trim()}
                                        aria-pressed={isActive}
                                        onClick={() => update('difficulty', isActive ? undefined : opt.value)}
                                    >
                                        {opt.icon}
                                        <span>{opt.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Target Band + Description */}
                    <div className="tm-grid-2">
                        <div className="tm-field">
                            <label className="tm-label">Target Band</label>
                            <input
                                type="number"
                                className="tm-input"
                                value={metadata.targetBand ?? ''}
                                onChange={(e) => update('targetBand', parseFloat(e.target.value) || undefined)}
                                min={0}
                                max={9}
                                step={0.5}
                                placeholder="e.g., 6.5"
                            />
                        </div>
                        <div className="tm-field">
                            <label className="tm-label">Description</label>
                            <input
                                type="text"
                                className="tm-input"
                                value={metadata.description || ''}
                                onChange={(e) => update('description', e.target.value)}
                                placeholder="Optional description"
                            />
                        </div>
                    </div>

                    {/* Tags */}
                    <div className="tm-field">
                        <label className="tm-label">Tags</label>
                        <input
                            type="text"
                            className="tm-input"
                            value={(metadata.tags || []).join(', ')}
                            onChange={(e) => update('tags', e.target.value.split(',').map((t) => t.trim()).filter(Boolean))}
                            placeholder="Press Enter to add — e.g., academic, line-graph"
                        />
                    </div>
                </div>
            </Collapse>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// STEP 2: WRITING FORMAT SELECTION
// ═══════════════════════════════════════════════════════════════

interface WritingFormatStepProps {
    selectedFormat: WritingFormat | undefined;
    onSelect: (format: WritingFormat) => void;
}

export const WritingFormatStep: React.FC<WritingFormatStepProps> = ({ selectedFormat, onSelect }) => {
    return (
        <div className="tm-inset tm-stack" style={{ maxWidth: 640, margin: '0 auto', width: '100%' }}>
            <div>
                <div className="tm-label" style={{ fontSize: '0.9375rem' }}>
                    Select Test Format
                </div>
                <p className="tm-muted" style={{ marginTop: 2 }}>
                    Choose how many tasks this writing test will have
                </p>
            </div>

            <div style={dividerStyle} />

            <div className="tm-branch-grid">
                {FORMAT_OPTIONS.map((opt) => {
                    const isActive = selectedFormat === opt.value;
                    return (
                        <button
                            key={opt.value}
                            type="button"
                            className={`tm-branch-node ${isActive ? 'is-selected' : ''}`.trim()}
                            aria-pressed={isActive}
                            onClick={() => onSelect(opt.value)}
                            style={{ cursor: 'pointer', alignItems: 'flex-start' }}
                        >
                            <span
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: 38,
                                    height: 38,
                                    borderRadius: 9,
                                    background: isActive ? 'var(--teacher-surface, #fffefa)' : 'var(--teacher-subtle, #f3f1ea)',
                                    color: 'var(--teacher-accent, #3f6a58)',
                                }}
                            >
                                {opt.icon}
                            </span>
                            <div>
                                <div className="tm-branch-node__title">{opt.label}</div>
                                <p className="tm-muted" style={{ marginTop: 3, fontSize: '0.78rem' }}>
                                    {opt.description}
                                </p>
                            </div>
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// STEP 3: WRITING CONTENT INPUT
// ═══════════════════════════════════════════════════════════════

interface WritingContentStepProps {
    format: WritingFormat;
    task1: WritingTaskFields;
    task2: WritingTaskFields;
    onTask1Change: (task: WritingTaskFields) => void;
    onTask2Change: (task: WritingTaskFields) => void;
}

export const WritingContentStep: React.FC<WritingContentStepProps> = ({
    format,
    task1,
    task2,
    onTask1Change,
    onTask2Change,
}) => {
    const showTask1 = format !== 'task2-only';
    const showTask2 = format !== 'task1-only';

    return (
        <div className="tm-stack" style={{ maxWidth: 680, margin: '0 auto', width: '100%' }}>
            {showTask1 && (
                <TaskPanel
                    taskNumber={1}
                    task={task1}
                    onChange={onTask1Change}
                    taskTypes={TASK1_TYPES}
                />
            )}
            {showTask2 && (
                <TaskPanel
                    taskNumber={2}
                    task={task2}
                    onChange={onTask2Change}
                    taskTypes={TASK2_TYPES}
                />
            )}
        </div>
    );
};

// ─── Task Panel (Step 3 inner component) ──────────────────────

interface TaskPanelProps {
    taskNumber: 1 | 2;
    task: WritingTaskFields;
    onChange: (task: WritingTaskFields) => void;
    taskTypes: { value: string; label: string }[];
}

const TaskPanel: React.FC<TaskPanelProps> = ({ taskNumber, task, onChange, taskTypes }) => {
    const [showModel, setShowModel] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [imgError, setImgError] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);

    const update = <K extends keyof WritingTaskFields>(key: K, val: WritingTaskFields[K]) => {
        onChange({ ...task, [key]: val });
    };

    const handleFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            setImgError('Only image files are allowed');
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            setImgError('Image must be under 10MB');
            return;
        }
        setUploading(true);
        setImgError('');
        try {
            const result = await r2StorageService.uploadImageReplacement(file, task.promptImageUrl);
            onChange({ ...task, promptImageUrl: result.url, _imageKey: result.key });
        } catch {
            setImgError('Upload failed. Please try again.');
        } finally {
            setUploading(false);
        }
    }, [task, onChange]);

    const charCount = task.promptText?.length || 0;

    return (
        <div className="tm-inset tm-stack">
            {/* Task header with numbered badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 26,
                        height: 26,
                        borderRadius: '50%',
                        background: 'var(--teacher-accent, #3f6a58)',
                        color: '#fffefa',
                        fontWeight: 700,
                        fontSize: '0.8rem',
                        flexShrink: 0,
                    }}
                >
                    {taskNumber}
                </span>
                <span style={{ fontWeight: 600, fontSize: '0.95rem', color: 'var(--teacher-heading, #384a3b)' }}>
                    Task {taskNumber}
                    {taskNumber === 1 ? ' — Describe Visual Data' : ' — Essay Writing'}
                </span>
            </div>

            <div style={dividerStyle} />

            {/* Task Type */}
            <div className="tm-field">
                <label className="tm-label">Task Type</label>
                <select
                    className="tm-select"
                    value={task.taskType}
                    onChange={(e) => update('taskType', e.target.value)}
                >
                    {taskTypes.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                </select>
            </div>

            {/* Prompt Text */}
            <div className="tm-field">
                <label className="tm-label">Prompt Text</label>
                <textarea
                    className="tm-textarea"
                    style={{ minHeight: 104, lineHeight: 1.55 }}
                    value={task.promptText}
                    onChange={(e) => {
                        if (e.target.value.length <= MAX_PROMPT_CHARS) {
                            update('promptText', e.target.value);
                        }
                    }}
                    placeholder={taskNumber === 1
                        ? 'Describe the chart/graph/diagram below...'
                        : 'Write an essay about the following topic...'
                    }
                />
                <div
                    style={{
                        fontSize: '0.75rem',
                        color: charCount > MAX_PROMPT_CHARS * 0.9
                            ? 'var(--teacher-red-ink, #9a3d34)'
                            : 'var(--teacher-muted, #63685e)',
                        textAlign: 'right',
                    }}
                >
                    {charCount}/{MAX_PROMPT_CHARS}
                </div>
            </div>

            {/* Task 1: Image Upload */}
            {taskNumber === 1 && (
                <div className="tm-field">
                    <span className="tm-label">Chart/Graph Image</span>
                    {task.promptImageUrl ? (
                        <div style={{ position: 'relative', display: 'inline-block', alignSelf: 'flex-start' }}>
                            <img
                                src={task.promptImageUrl}
                                alt="Task visual"
                                style={{
                                    maxWidth: '100%',
                                    maxHeight: 200,
                                    borderRadius: 10,
                                    border: '1px solid var(--teacher-border-strong, #d7d3c6)',
                                    display: 'block',
                                }}
                            />
                            <button
                                type="button"
                                aria-label="Remove chart image"
                                onClick={() => onChange({ ...task, promptImageUrl: undefined, _imageKey: undefined })}
                                style={{
                                    position: 'absolute',
                                    top: 6,
                                    right: 6,
                                    background: 'rgba(35, 42, 36, 0.72)',
                                    color: '#fffefa',
                                    border: 'none',
                                    borderRadius: '50%',
                                    width: 26,
                                    height: 26,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}
                            >
                                <IconX size={14} aria-hidden="true" />
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploading}
                            style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                                width: '100%',
                                padding: '20px 14px',
                                borderRadius: 10,
                                border: '1.5px dashed var(--teacher-border-strong, #d7d3c6)',
                                background: 'var(--teacher-surface, #fffefa)',
                                color: 'var(--teacher-muted, #63685e)',
                                cursor: uploading ? 'wait' : 'pointer',
                                textAlign: 'center',
                            }}
                        >
                            <IconPhotoPlus size={22} aria-hidden="true" style={{ color: 'var(--teacher-accent, #3f6a58)' }} />
                            <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--teacher-heading, #384a3b)' }}>
                                {uploading ? 'Uploading...' : 'Upload Chart / Graph Image'}
                            </span>
                        </button>
                    )}
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={handleFileUpload}
                    />
                    {imgError && (
                        <div className="tm-callout tm-callout--error" role="alert">
                            {imgError}
                        </div>
                    )}
                </div>
            )}

            {/* Word Minimum + Time */}
            <div className="tm-grid-2">
                <div className="tm-field">
                    <label className="tm-label">Min. Words</label>
                    <input
                        type="number"
                        className="tm-input"
                        value={task.wordMinimum}
                        onChange={(e) => update('wordMinimum', Math.max(1, parseInt(e.target.value, 10) || 150))}
                        min={1}
                    />
                </div>
                <div className="tm-field">
                    <label className="tm-label">Recommended Time (min)</label>
                    <input
                        type="number"
                        className="tm-input"
                        value={task.recommendedTimeMinutes}
                        onChange={(e) => update('recommendedTimeMinutes', Math.max(1, parseInt(e.target.value, 10) || 20))}
                        min={1}
                    />
                </div>
            </div>

            {/* Model Answer Toggle */}
            <button
                type="button"
                className="tm-btn tm-btn--ghost tm-btn--sm"
                onClick={() => setShowModel(!showModel)}
                aria-expanded={showModel}
                style={{ alignSelf: 'flex-start', paddingLeft: 0, color: 'var(--teacher-heading, #384a3b)', fontWeight: 600 }}
            >
                <IconChevronRight
                    size={16}
                    aria-hidden="true"
                    style={{
                        transition: 'transform 140ms ease',
                        transform: showModel ? 'rotate(90deg)' : 'rotate(0deg)',
                    }}
                />
                Model Answer (Optional)
            </button>

            <Collapse in={showModel}>
                <div className="tm-stack tm-stack--tight">
                    <textarea
                        className="tm-textarea"
                        style={{ minHeight: 80, lineHeight: 1.55 }}
                        value={task.modelAnswer || ''}
                        onChange={(e) => update('modelAnswer', e.target.value)}
                        placeholder="Enter a model answer (shown to students after grading)"
                    />
                    <label
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: '0.8125rem',
                            color: 'var(--teacher-ink, #2f3831)',
                            cursor: 'pointer',
                        }}
                    >
                        <input
                            type="checkbox"
                            checked={task.showModelAnswerToStudent}
                            onChange={(e) => update('showModelAnswerToStudent', e.target.checked)}
                            style={{ accentColor: 'var(--teacher-accent, #3f6a58)' }}
                        />
                        Show model answer to student after grading
                    </label>
                </div>
            </Collapse>
        </div>
    );
};

export default WritingContentStep;

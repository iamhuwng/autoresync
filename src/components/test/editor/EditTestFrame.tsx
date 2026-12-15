import React, { useState, useEffect, useId } from 'react';
import { IconDeviceFloppy, IconX, IconSettings, IconList, IconFiles, IconKey, IconLock } from '@tabler/icons-react';
import './classic-editor-warm-matte.css';

export type EditorTab = 'questions' | 'context' | 'answerKey' | 'settings';

export interface EditTestFrameProps {
    title: string;
    onTitleChange: (title: string) => void;
    activeTab: EditorTab;
    onTabChange: (tab: EditorTab) => void;
    onSave: () => void;
    onCancel: () => void;
    isSaving: boolean;
    children?: React.ReactNode;
    saveLabel?: string;
    extraActions?: React.ReactNode;

    // Optional stats or badges
    questionCount?: number;
    resourceCount?: number;

    // Timer settings (test duration)
    duration?: number;
    onDurationChange?: (minutes: number) => void;

    // Bulk timer actions (for settings tab)
    onBulkSetTimer?: (seconds: number) => void;

    // Visibility
    isPublic?: boolean;
    onIsPublicChange?: (isPublic: boolean) => void;

    // Solo Practice (PRD-0025)
    onOpenPracticeSettings?: () => void;

    // Ownership — when true, all edit controls are disabled
    readOnly?: boolean;

    // Optional: hide specific tabs (e.g. THCS hides 'answerKey')
    hiddenTabs?: EditorTab[];
}

export const EditTestFrame: React.FC<EditTestFrameProps> = ({
    title,
    onTitleChange,
    activeTab,
    onTabChange,
    onSave,
    onCancel,
    isSaving,
    children,
    questionCount = 0,
    resourceCount = 0,
    duration = 0,
    onDurationChange,
    onBulkSetTimer,
    isPublic = false,
    onIsPublicChange,
    onOpenPracticeSettings,
    readOnly = false,
    hiddenTabs = [],
    saveLabel = 'Save Test',
    extraActions,
}) => {
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [tempTitle, setTempTitle] = useState(title);
    const [tempDuration, setTempDuration] = useState(duration);
    const [bulkTimerValue, setBulkTimerValue] = useState(30);
    const durationInputId = useId();
    const bulkTimerInputId = useId();
    const publicCheckboxId = useId();

    useEffect(() => {
        setTempTitle(title);
    }, [title]);

    useEffect(() => {
        setTempDuration(duration);
    }, [duration]);

    const handleTitleSave = () => {
        if (tempTitle.trim()) {
            onTitleChange(tempTitle);
        } else {
            setTempTitle(title); // Revert if empty
        }
        setIsEditingTitle(false);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') handleTitleSave();
        if (e.key === 'Escape') {
            setTempTitle(title);
            setIsEditingTitle(false);
        }
    };

    const handleDurationBlur = () => {
        if (onDurationChange && tempDuration >= 0) {
            onDurationChange(tempDuration);
        } else {
            setTempDuration(duration);
        }
    };

    const renderSettingsTab = () => (
        <div className="ce-settings">
            <h2 className="ce-settings-title">Test Settings</h2>

            <div className="ce-settings-section">
                <h3 className="ce-settings-heading">Visibility</h3>
                <div className={`ce-settings-card ce-settings-card--row${readOnly ? ' ce-settings-card--readonly' : ''}`}>
                    <div>
                        <label htmlFor={publicCheckboxId} className="ce-label">
                            Public Test
                        </label>
                        <p className="ce-hint">
                            {readOnly
                                ? 'Only the test owner can change this setting'
                                : 'Allow other teachers to see and use this test'}
                        </p>
                    </div>
                    <input
                        id={publicCheckboxId}
                        type="checkbox"
                        className="ce-checkbox-solo"
                        checked={isPublic}
                        onChange={(e) => !readOnly && onIsPublicChange && onIsPublicChange(e.target.checked)}
                        disabled={readOnly}
                    />
                </div>
            </div>

            <div className="ce-settings-section">
                <h3 className="ce-settings-heading">Bulk Actions</h3>
                <div className={`ce-settings-card${readOnly ? ' ce-settings-card--readonly' : ''}`}>
                    <label htmlFor={bulkTimerInputId} className="ce-label">
                        Set timer for all questions
                    </label>
                    <div className="ce-row ce-row--wrap">
                        <div className="ce-number-suffix-wrap">
                            <input
                                id={bulkTimerInputId}
                                type="number"
                                min={0}
                                className="ce-input ce-frame-duration-input"
                                value={bulkTimerValue || 30}
                                onChange={(e) => setBulkTimerValue(parseInt(e.target.value, 10) || 0)}
                                disabled={readOnly}
                                style={{ width: '100px' }}
                            />
                            <span className="ce-unit">sec</span>
                        </div>
                        <button
                            type="button"
                            className="ce-btn ce-btn--secondary"
                            disabled={readOnly || !onBulkSetTimer}
                            onClick={() => !readOnly && onBulkSetTimer && onBulkSetTimer(bulkTimerValue || 30)}
                        >
                            Apply to All
                        </button>
                    </div>
                </div>
            </div>

            <div className="ce-settings-section">
                <h3 className="ce-settings-heading">Solo Practice Options (PRD-0025)</h3>
                <div className={`ce-settings-card${readOnly ? ' ce-settings-card--readonly' : ''}`}>
                    <p className="ce-hint">Configure how this test behaves when students take it solo.</p>
                    <div>
                        <button
                            type="button"
                            className="ce-btn ce-btn--secondary"
                            disabled={readOnly || !onOpenPracticeSettings}
                            onClick={() => !readOnly && onOpenPracticeSettings && onOpenPracticeSettings()}
                        >
                            Configure Solo Practice Rules...
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );

    return (
        <div className="ce-frame">
            {/* Read-Only Banner */}
            {readOnly && (
                <div className="ce-banner ce-banner--warn" role="status">
                    <IconLock size={16} aria-hidden="true" />
                    <span>View Only — This test belongs to another teacher. You can browse but not edit.</span>
                </div>
            )}

            {/* Header Section */}
            <div className="ce-frame-header">
                {/* Left: Title */}
                <div className="ce-frame-title-area">
                    {isEditingTitle && !readOnly ? (
                        <div className="ce-frame-title-edit">
                            <input
                                type="text"
                                className="ce-input"
                                value={tempTitle}
                                onChange={(e) => setTempTitle(e.target.value)}
                                onKeyDown={handleKeyDown}
                                aria-label="Test title"
                                autoFocus
                            />
                            <button
                                type="button"
                                className="ce-icon-btn ce-icon-btn--primary"
                                onClick={handleTitleSave}
                                aria-label="Save title"
                            >
                                <IconDeviceFloppy size={16} aria-hidden="true" />
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            className="ce-frame-title-trigger"
                            onClick={() => !readOnly && setIsEditingTitle(true)}
                            disabled={readOnly}
                            title={readOnly ? title : 'Click to edit test title'}
                        >
                            <span className="ce-frame-title">{title}</span>
                            {!readOnly && (
                                <span className="ce-badge ce-badge--neutral">Click to edit</span>
                            )}
                        </button>
                    )}
                </div>

                {/* Center: Duration */}
                <div className="ce-frame-duration">
                    <label htmlFor={durationInputId} className="ce-frame-duration-label">
                        Duration:
                    </label>
                    <input
                        id={durationInputId}
                        type="number"
                        min={0}
                        className="ce-input ce-input--sm ce-frame-duration-input"
                        value={tempDuration}
                        onChange={(e) => setTempDuration(parseInt(e.target.value, 10) || 0)}
                        onBlur={handleDurationBlur}
                        disabled={readOnly}
                    />
                    <span className="ce-unit">min</span>
                </div>

                {/* Right: Actions */}
                <div className="ce-frame-actions">
                    {extraActions}
                    {readOnly ? (
                        <button
                            type="button"
                            className="ce-btn ce-btn--secondary"
                            disabled
                        >
                            View Only
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="ce-btn ce-btn--primary"
                            disabled={isSaving}
                            onClick={onSave}
                        >
                            {isSaving ? (
                                <span className="ce-spinner ce-spinner--sm ce-spinner--on-primary" aria-hidden="true" />
                            ) : (
                                <IconDeviceFloppy size={16} aria-hidden="true" />
                            )}
                            <span>{saveLabel}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className="ce-icon-btn"
                        onClick={onCancel}
                        aria-label="Close test editor"
                    >
                        <IconX size={18} aria-hidden="true" />
                    </button>
                </div>
            </div>

            {/* Tabs / Toolbar */}
            <div className="ce-tabs" role="tablist" aria-label="Test editor sections">
                <TabButton
                    active={activeTab === 'questions'}
                    onClick={() => onTabChange('questions')}
                    icon={<IconList size={16} aria-hidden="true" />}
                    label="Questions"
                    badge={questionCount}
                />
                <TabButton
                    active={activeTab === 'context'}
                    onClick={() => onTabChange('context')}
                    icon={<IconFiles size={16} aria-hidden="true" />}
                    label="Context & Resources"
                    badge={resourceCount}
                />
                {!hiddenTabs.includes('answerKey') && (
                    <TabButton
                        active={activeTab === 'answerKey'}
                        onClick={() => onTabChange('answerKey')}
                        icon={<IconKey size={16} aria-hidden="true" />}
                        label="Answer Key"
                    />
                )}
                <div className="ce-tabs-spacer" />
                {!hiddenTabs.includes('settings') && (
                    <TabButton
                        active={activeTab === 'settings'}
                        onClick={() => onTabChange('settings')}
                        icon={<IconSettings size={16} aria-hidden="true" />}
                        label="Settings"
                    />
                )}
            </div>

            {/* Main Content Area */}
            <div className="ce-frame-main">
                {activeTab === 'settings' && !hiddenTabs.includes('settings') ? renderSettingsTab() : children}
            </div>
        </div>
    );
};

interface TabButtonProps {
    active: boolean;
    onClick: () => void;
    icon: React.ReactNode;
    label: string;
    badge?: number;
}

const TabButton: React.FC<TabButtonProps> = ({ active, onClick, icon, label, badge }) => (
    <button
        type="button"
        role="tab"
        aria-selected={active}
        className={`ce-tab${active ? ' ce-tab--active' : ''}`}
        onClick={onClick}
    >
        {icon}
        <span>{label}</span>
        {badge !== undefined && (
            <span className={`ce-badge ${active ? 'ce-badge--sage-solid' : 'ce-badge--neutral'}`}>
                {badge}
            </span>
        )}
    </button>
);

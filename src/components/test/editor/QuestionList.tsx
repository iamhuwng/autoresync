import React, { useState } from 'react';
import { IconTrash, IconClock, IconPlus, IconFileText, IconList } from '@tabler/icons-react';
import { TeacherConfirmDialog } from '../../teacher-ui/TeacherConfirmDialog';
import './classic-editor-warm-matte.css';

interface QuestionListProps {
    questions: any[];
    editedQuestions: Record<number, any>;
    selectedQuestionIndex: number | null;
    modifiedQuestions?: Set<number>;
    onQuestionSelect: (index: number) => void;
    onAddQuestion: () => void;
    onDeleteQuestion: (index: number) => void;
    onUpdateQuestionTimer?: (index: number, question: any) => void;
    showAddOptions: boolean;
    onSelectSingle: () => void;
    onSelectBulk: () => void;
    onCancelAdd: () => void;
    readOnly?: boolean;
}

const getQuestionTypeBadgeClass = (type?: string): string => {
    if (type === 'multiple-choice') return 'ce-badge ce-badge--sage';
    if (type === 'true-false' || type === 'true-false-not-given' || type === 'yes-no-not-given') {
        return 'ce-badge ce-badge--warm';
    }
    return 'ce-badge ce-badge--neutral';
};

export const QuestionList: React.FC<QuestionListProps> = ({
    questions,
    editedQuestions,
    selectedQuestionIndex,
    onQuestionSelect,
    onAddQuestion,
    onDeleteQuestion,
    onUpdateQuestionTimer,
    showAddOptions,
    onSelectSingle,
    onSelectBulk,
    onCancelAdd,
    readOnly = false
}) => {
    const [editingTimerIndex, setEditingTimerIndex] = useState<number | null>(null);
    const [tempTimerValue, setTempTimerValue] = useState(30);
    const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);

    const handleTimerDoubleClick = (index: number, currentTimer: number) => {
        if (readOnly) return;
        setTempTimerValue(currentTimer || 10);
        setEditingTimerIndex(index);
    };

    const handleTimerBlur = (index: number, question: any) => {
        if (onUpdateQuestionTimer) {
            onUpdateQuestionTimer(index, {
                ...question,
                timer: tempTimerValue
            });
        }
        setEditingTimerIndex(null);
    };

    const handleTimerKeyDown = (e: React.KeyboardEvent, index: number, question: any) => {
        if (e.key === 'Enter') {
            handleTimerBlur(index, question);
        } else if (e.key === 'Escape') {
            setEditingTimerIndex(null);
        }
    };

    // If showing Add Options, render that view
    if (showAddOptions) {
        return (
            <div className="ce-panel ce-add-chooser">
                <div className="ce-add-chooser-head">
                    <h3 className="ce-panel-title">Add Questions</h3>
                    <p className="ce-panel-subtitle">Choose how you want to add questions</p>
                </div>

                <button
                    type="button"
                    className="ce-add-option-card"
                    onClick={onSelectSingle}
                >
                    <div className="ce-add-option-icon" aria-hidden="true">
                        <IconFileText size={22} />
                    </div>
                    <div>
                        <p className="ce-add-option-title">Add 1 Question</p>
                        <p className="ce-add-option-desc">Create a single question with custom fields</p>
                    </div>
                </button>

                <button
                    type="button"
                    className="ce-add-option-card"
                    onClick={onSelectBulk}
                >
                    <div className="ce-add-option-icon ce-add-option-icon--warm" aria-hidden="true">
                        <IconList size={22} />
                    </div>
                    <div>
                        <p className="ce-add-option-title">Add Bulk Questions</p>
                        <p className="ce-add-option-desc">Paste text or upload files for AI parsing</p>
                    </div>
                </button>

                <button
                    type="button"
                    className="ce-btn ce-btn--secondary ce-btn--full"
                    onClick={onCancelAdd}
                >
                    Cancel
                </button>
            </div>
        );
    }

    return (
        <div className="ce-panel ce-qlist">
            <div className="ce-qlist-header">
                <span className="ce-qlist-heading">Questions ({questions.length})</span>
                <button
                    type="button"
                    className="ce-btn ce-btn--soft ce-btn--sm"
                    onClick={() => !readOnly && onAddQuestion()}
                    disabled={readOnly}
                >
                    <IconPlus size={15} aria-hidden="true" />
                    <span>Add Question</span>
                </button>
            </div>

            <div className="ce-qlist-scroll" role="list" aria-label="Test questions">
                {questions.map((question, index) => {
                    const displayQuestion = editedQuestions && editedQuestions[index] ? editedQuestions[index] : question;
                    const isSelected = selectedQuestionIndex === index;
                    const isHidden = displayQuestion.hidden || false;
                    const timer = displayQuestion.timer || 10;
                    const isTimerEditing = editingTimerIndex === index;

                    const itemClass = [
                        'ce-qlist-item',
                        isSelected ? 'ce-qlist-item--selected' : '',
                        isHidden ? 'ce-qlist-item--hidden' : '',
                    ].filter(Boolean).join(' ');

                    return (
                        <div
                            key={index}
                            role="listitem"
                            tabIndex={0}
                            aria-current={isSelected ? 'true' : undefined}
                            className={itemClass}
                            onClick={() => onQuestionSelect(index)}
                            onKeyDown={(e) => {
                                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                                    e.preventDefault();
                                    onQuestionSelect(index);
                                }
                            }}
                        >
                            {/* Question Number Badge */}
                            <div className={`ce-qlist-num${isSelected ? ' ce-qlist-num--selected' : ''}`}>
                                {index + 1}
                            </div>

                            {/* Content */}
                            <div className="ce-qlist-content">
                                <div className="ce-qlist-meta">
                                    <span className={getQuestionTypeBadgeClass(displayQuestion.type)}>
                                        {displayQuestion.type?.replace(/-/g, ' ') || 'question'}
                                    </span>

                                    {/* Timer Display/Edit */}
                                    <div
                                        className="ce-qlist-timer"
                                        style={{ cursor: readOnly ? 'default' : 'text' }}
                                        title={readOnly ? undefined : 'Double-click to edit timer'}
                                        onDoubleClick={(e) => {
                                            e.stopPropagation();
                                            handleTimerDoubleClick(index, timer);
                                        }}
                                    >
                                        <IconClock size={12} aria-hidden="true" />
                                        {isTimerEditing ? (
                                            <input
                                                autoFocus
                                                type="number"
                                                min={0}
                                                aria-label={`Timer for question ${index + 1}`}
                                                className="ce-qlist-timer-input"
                                                value={tempTimerValue}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={(e) => setTempTimerValue(parseInt(e.target.value, 10) || 0)}
                                                onBlur={() => handleTimerBlur(index, displayQuestion)}
                                                onKeyDown={(e) => handleTimerKeyDown(e, index, displayQuestion)}
                                            />
                                        ) : (
                                            <span>{timer}s</span>
                                        )}
                                    </div>
                                </div>

                                <p className={`ce-qlist-text${displayQuestion.question ? '' : ' ce-qlist-text--empty'}`}>
                                    {displayQuestion.question || '(No question text)'}
                                </p>
                            </div>

                            {/* Actions */}
                            <button
                                type="button"
                                className="ce-icon-btn ce-icon-btn--danger"
                                disabled={readOnly}
                                aria-label={`Delete question ${index + 1}`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (readOnly) return;
                                    setPendingDeleteIndex(index);
                                }}
                            >
                                <IconTrash size={15} aria-hidden="true" />
                            </button>
                        </div>
                    );
                })}
            </div>

            <TeacherConfirmDialog
                open={pendingDeleteIndex !== null}
                title="Delete Question"
                message={
                    pendingDeleteIndex !== null
                        ? `Delete question ${pendingDeleteIndex + 1}? This removes it from the current edit session.`
                        : 'Delete this question?'
                }
                confirmLabel="Delete"
                cancelLabel="Cancel"
                tone="danger"
                onCancel={() => setPendingDeleteIndex(null)}
                onConfirm={() => {
                    if (pendingDeleteIndex !== null) {
                        onDeleteQuestion(pendingDeleteIndex);
                    }
                    setPendingDeleteIndex(null);
                }}
            />
        </div>
    );
};

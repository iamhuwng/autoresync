import React, { useState, useMemo } from 'react';
import './test/editor/classic-editor-warm-matte.css';

interface Question {
  question: string;
  answer?: string | string[];
  answers?: Record<string, string>;
  type?: string;
  number?: number;
}

interface AnswerKeyPanelProps {
  questions: Record<number, Question>;
  onUpdateAnswer: (index: number, answer: string) => void;
  onClose: () => void;
  totalQuestions: number;
  readOnly?: boolean;
}

const AnswerKeyPanel: React.FC<AnswerKeyPanelProps> = ({
  questions,
  onUpdateAnswer,
  onClose,
  totalQuestions,
  readOnly = false
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [tempValue, setTempValue] = useState('');

  // Get display value for answer
  const getAnswerDisplay = (q: Question): string => {
    if (!q) return '';

    // Handle matching questions with answers object
    if (q.answers && typeof q.answers === 'object') {
      return Object.entries(q.answers).map(([k, v]) => `${k}:${v}`).join(', ');
    }

    // Handle array answers
    if (Array.isArray(q.answer)) {
      return q.answer.join(', ');
    }

    // Handle string answer
    if (typeof q.answer === 'string') {
      return q.answer;
    }

    return '';
  };

  // Filter questions based on search
  const filteredQuestions = useMemo(() => {
    const entries: Array<[number, Question]> = [];
    for (let i = 0; i < totalQuestions; i++) {
      const q = questions[i];
      if (q) {
        entries.push([i, q]);
      }
    }

    if (!searchTerm.trim()) return entries;

    const term = searchTerm.toLowerCase();
    return entries.filter(([index, q]) => {
      const questionText = typeof q.question === 'string' ? q.question : '';
      const answerText = getAnswerDisplay(q);
      return (
        (index + 1).toString().includes(term) ||
        questionText.toLowerCase().includes(term) ||
        answerText.toLowerCase().includes(term)
      );
    });
  }, [questions, totalQuestions, searchTerm]);

  // Count missing answers
  const missingCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < totalQuestions; i++) {
      const q = questions[i];
      if (!q) continue;
      const answer = getAnswerDisplay(q);
      if (!answer || answer.trim() === '') {
        count++;
      }
    }
    return count;
  }, [questions, totalQuestions]);

  const handleStartEdit = (index: number) => {
    const q = questions[index];
    setEditingIndex(index);
    setTempValue(q ? getAnswerDisplay(q) : '');
  };

  const handleSaveEdit = (index: number) => {
    onUpdateAnswer(index, tempValue);
    setEditingIndex(null);
    setTempValue('');
  };

  const handleCancelEdit = () => {
    setEditingIndex(null);
    setTempValue('');
  };

  const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === 'Enter') {
      handleSaveEdit(index);
    } else if (e.key === 'Escape') {
      handleCancelEdit();
    }
  };

  return (
    <div className="ce-panel">
      {/* Header */}
      <div className="ce-panel-header">
        <div className="ce-panel-header-main">
          <h3 className="ce-panel-title">Answer Key Editor</h3>
          <p className="ce-panel-subtitle">
            {totalQuestions} questions &bull;{' '}
            {missingCount > 0 ? (
              <span style={{ color: 'var(--ce-danger)', fontWeight: 600 }}>
                {missingCount} missing answers
              </span>
            ) : (
              <span style={{ color: 'var(--ce-accent)', fontWeight: 600 }}>
                All answers set
              </span>
            )}
          </p>
        </div>

        <button
          type="button"
          className="ce-icon-btn ce-icon-btn--ghost"
          onClick={onClose}
          aria-label="Close answer key editor"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Search */}
      <div className="ce-panel-toolbar">
        <div className="ce-input-search-wrap">
          <span className="ce-input-search-icon" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>
          <input
            type="search"
            className="ce-input"
            aria-label="Search answer key"
            placeholder="Search by question number, text, or answer..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      {/* Answer Key List */}
      <div className="ce-panel-body">
        <div className="ce-stack ce-stack--sm">
          {filteredQuestions.map(([index, question]) => {
            const answerValue = getAnswerDisplay(question);
            const isMissing = !answerValue || answerValue.trim() === '';
            const isEditing = editingIndex === index;

            return (
              <div
                key={index}
                className={`ce-ak-row${isMissing ? ' ce-ak-row--missing' : ''}`}
              >
                {/* Question Number Badge */}
                <div className={`ce-ak-num${isMissing ? ' ce-ak-num--missing' : ''}`}>
                  {index + 1}
                </div>

                {/* Question Content */}
                <div className="ce-ak-content">
                  <div className="ce-ak-question">
                    <span className="ce-ak-question-text">
                      {typeof question.question === 'string'
                        ? question.question.substring(0, 60) + (question.question.length > 60 ? '...' : '')
                        : '(Empty question)'}
                    </span>
                    {question.type && (
                      <span className="ce-badge ce-badge--neutral">
                        {question.type}
                      </span>
                    )}
                  </div>

                  {/* Answer Field */}
                  {isEditing ? (
                    <div className="ce-row">
                      <input
                        type="text"
                        className="ce-input ce-input--sm"
                        aria-label={`Answer for question ${index + 1}`}
                        value={tempValue}
                        onChange={(e) => setTempValue(e.target.value)}
                        onKeyDown={(e) => handleKeyDown(e, index)}
                        autoFocus
                        placeholder="Enter answer..."
                        style={{ flex: 1 }}
                      />
                      <button
                        type="button"
                        className="ce-btn ce-btn--primary ce-btn--sm"
                        onClick={() => handleSaveEdit(index)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="ce-btn ce-btn--secondary ce-btn--sm"
                        onClick={handleCancelEdit}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`ce-ak-display${isMissing ? ' ce-ak-display--missing' : ''}`}
                      onClick={() => !readOnly && handleStartEdit(index)}
                      disabled={readOnly}
                      title={readOnly ? undefined : 'Click to edit answer'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                        <polyline points="22 4 12 14.01 9 11.01" />
                      </svg>
                      {isMissing ? (
                        <span style={{ fontStyle: 'italic', opacity: 0.85 }}>
                          {readOnly ? '(Missing answer)' : 'Click to add answer...'}
                        </span>
                      ) : (
                        <span>{answerValue}</span>
                      )}
                    </button>
                  )}
                </div>

                {/* Status Icon */}
                <div className="ce-ak-status" aria-hidden="true">
                  {isMissing ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ce-danger)" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ce-accent)" strokeWidth="2">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                      <polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                  )}
                </div>
              </div>
            );
          })}

          {filteredQuestions.length === 0 && (
            <div className="ce-empty-state">
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--ce-border-strong)" strokeWidth="1.5" aria-hidden="true">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <p className="ce-empty-state-title">No questions found</p>
              <p className="ce-empty-state-sub">Try a different search term</p>
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="ce-panel-footer">
        <span className="ce-hint">
          {readOnly ? 'Viewing only' : 'Click on any answer to edit it directly'}
        </span>
        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--sm"
          onClick={onClose}
        >
          Done
        </button>
      </div>
    </div>
  );
};

export default AnswerKeyPanel;

import React, { useState, useEffect, useRef, useId } from 'react';
import r2StorageService from '../services/r2Storage';
import SummaryMasterBlock from './SummaryMasterBlock';
import SummaryQuestionCard from './SummaryQuestionCard';
import { parseToAST, findGroupLeader } from '../utils/summaryGroupUtils';
import { NativeDialog } from './assignment/NativeDialog';
import './test/editor/classic-editor-warm-matte.css';

const WarningBadge = ({ message }) => (
  <p className="ce-error-inline" role="alert">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
    </svg>
    <span>{message}</span>
  </p>
);

const QuestionEditorPanel = ({
  question,
  questionIndex,
  totalQuestions,
  onUpdate,
  onClose,
  onReset,
  onPrevious,
  onNext,
  isFirst,
  isLast,
  isImagePassage = false,
  groupQuestions = null,
  onGroupUpdate = null,
  readOnly = false,
}) => {
  const [localQuestion, setLocalQuestion] = useState(question);
  const [validationWarnings, setValidationWarnings] = useState({});
  const [showImageUpload, setShowImageUpload] = useState(false);
  const [isAuthenticating] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [imagePreviewFailed, setImagePreviewFailed] = useState(false);

  const idPrefix = useId();

  useEffect(() => {
    setLocalQuestion(question);
    setImagePreviewFailed(false);
    validateFields(question);
  }, [question, questionIndex]);

  const isCanonicalTableMember =
    question?.groupTaskType === 'table-completion' &&
    question?.groupId &&
    question?.blankId &&
    question?.anchorId;

  const validateFields = (q) => {
    if (!q) return;

    const warnings = {};

    const isSummaryGroupMember =
      (q.type === 'summary-completion-list' || q.type === 'summary-completion-text') &&
      groupQuestions !== null &&
      groupQuestions.length > 1;

    if (!isImagePassage && !isSummaryGroupMember && (!q.question || q.question.trim() === '')) {
      warnings.question = 'Question text is empty';
    }

    if (q.options) {
      q.options.forEach((opt, index) => {
        if (typeof opt === 'string' && (!opt || opt.trim() === '')) {
          warnings[`option_${index}`] = `Option ${String.fromCharCode(65 + index)} is empty`;
        } else if (typeof opt === 'object' && opt !== null && !opt.text) {
          warnings[`option_${index}`] = `Option ${String.fromCharCode(65 + index)} is missing text`;
        }
      });
    }

    if (q.type === 'matching') {
      const hasGroupedAnswers = q.answers && typeof q.answers === 'object' && Object.keys(q.answers).length > 0;
      const hasIndividualAnswer = q.answer && typeof q.answer === 'string' && q.answer.trim() !== '';

      if (!hasGroupedAnswers && !hasIndividualAnswer) {
        warnings.answer = 'Correct answer is not set';
      }
    } else {
      if (!q.answer) {
        warnings.answer = 'Correct answer is not set';
      } else if (typeof q.answer === 'string' && q.answer.trim() === '') {
        warnings.answer = 'Correct answer is not set';
      } else if (Array.isArray(q.answer) && q.answer.length === 0) {
        warnings.answer = 'Correct answer is not set';
      }
    }

    setValidationWarnings(warnings);
  };

  const handleFieldChange = (field, value) => {
    if (readOnly) return;
    const updated = { ...localQuestion, [field]: value };
    setLocalQuestion(updated);
    validateFields(updated);
    onUpdate(updated);
  };

  const handleOptionChange = (index, value) => {
    if (readOnly) return;
    const newOptions = [...(localQuestion.options || [])];
    newOptions[index] = value;
    const updated = { ...localQuestion, options: newOptions };
    setLocalQuestion(updated);
    validateFields(updated);
    onUpdate(updated);
  };

  const handleCorrectAnswerChange = (value) => {
    if (readOnly) return;
    const updated = { ...localQuestion, answer: value };
    setLocalQuestion(updated);
    validateFields(updated);
    onUpdate(updated);
  };

  const handleMultipleAnswerToggle = (optionValue) => {
    if (readOnly) return;
    const currentAnswers = Array.isArray(localQuestion.answer) ? localQuestion.answer : [];
    const newAnswers = currentAnswers.includes(optionValue)
      ? currentAnswers.filter((a) => a !== optionValue)
      : [...currentAnswers, optionValue];
    const updated = { ...localQuestion, answer: newAnswers };
    setLocalQuestion(updated);
    validateFields(updated);
    onUpdate(updated);
  };

  const handleImageUploadClick = () => {
    if (readOnly) return;
    setShowImageUpload(true);
    setUploadError(null);
  };

  const handleCloseUploadDialog = () => {
    if (isUploading) return;
    setShowImageUpload(false);
    setIsAuthenticated(false);
    setUploadError(null);
  };

  // R2 doesn't need authentication - always ready
  const handleAuthenticate = async () => {
    setIsAuthenticated(true);
  };

  const processFileRef = useRef(null);
  const processFile = async (file) => {
    if (!file || readOnly) return;

    const validTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      setUploadError('Please upload a valid image file (JPEG, PNG, GIF, or WebP)');
      return;
    }

    const maxSize = 10 * 1024 * 1024;
    if (file.size > maxSize) {
      setUploadError('Image size must be less than 10MB');
      return;
    }

    setIsUploading(true);
    setUploadError(null);

    try {
      const imageData = await r2StorageService.uploadImageReplacement(file, localQuestion.imageUrl);
      const updated = { ...localQuestion, imageUrl: imageData.url };
      setLocalQuestion(updated);
      setImagePreviewFailed(false);
      onUpdate(updated);

      setShowImageUpload(false);
      setIsAuthenticated(false);
    } catch (err) {
      console.error('Upload error:', err);
      setUploadError(err.message || 'Failed to upload image. Please try again.');

      if (err.message?.includes('authentication') || err.message?.includes('token')) {
        setIsAuthenticated(false);
      }
    } finally {
      setIsUploading(false);
    }
  };
  processFileRef.current = processFile;

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (!showImageUpload || !isAuthenticated) return;

    const handlePaste = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          e.preventDefault();
          const file = items[i].getAsFile();
          processFileRef.current?.(file);
          break;
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [showImageUpload, isAuthenticated]);

  if (isCanonicalTableMember) {
    return (
      <div className="ce-panel">
        <div className="ce-panel-header">
          <div className="ce-panel-header-main">
            <h3 className="ce-panel-title">Canonical Table Group</h3>
            <p className="ce-panel-subtitle">
              Question {questionIndex + 1} is part of a published canonical table-completion group.
            </p>
          </div>

          <button
            type="button"
            className="ce-icon-btn ce-icon-btn--ghost"
            onClick={onClose}
            aria-label="Close question editor"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="ce-panel-body">
          <div className="ce-notice ce-notice--info">
            Phase 1 keeps published canonical table groups read-only in the flat editor.
            Re-open this content through the grouped review flow if the table needs repair.
          </div>
        </div>

        <div className="ce-panel-footer">
          <button
            type="button"
            className="ce-btn ce-btn--secondary ce-btn--sm"
            onClick={onReset}
            disabled={readOnly}
          >
            Reset to Original
          </button>
          <span className="ce-hint">Read-only canonical group member</span>
        </div>
      </div>
    );
  }

  const warningCount = Object.keys(validationWarnings).length;

  return (
    <div className="ce-panel">
      {/* Header */}
      <div className="ce-panel-header">
        <div className="ce-panel-header-main">
          <h3 className="ce-panel-title">
            Editing Question {questionIndex + 1} of {totalQuestions}
          </h3>
          <p className="ce-panel-subtitle">Changes are auto-saved to your browser</p>
        </div>

        <button
          type="button"
          className="ce-icon-btn ce-icon-btn--ghost"
          onClick={onClose}
          aria-label="Close question editor"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Navigation Buttons */}
      <div className="ce-panel-toolbar">
        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--sm ce-btn--grow"
          onClick={onPrevious}
          disabled={isFirst}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>Previous</span>
        </button>
        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--sm ce-btn--grow"
          onClick={onNext}
          disabled={isLast}
        >
          <span>Next</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      {/* Editor Content */}
      <div className="ce-panel-body">
        {/* SUMMARY GROUP MODE */}
        {(question.type === 'summary-completion-list' || question.type === 'summary-completion-text') &&
          groupQuestions &&
          groupQuestions.length > 0 &&
          onGroupUpdate ? (
          <>
            <SummaryMasterBlock
              groupQuestions={groupQuestions}
              onGroupUpdate={onGroupUpdate}
            />

            {groupQuestions.map((q, i) => {
              const usedAnswers = groupQuestions
                .filter((_, j) => j !== i)
                .map((sq) => sq.answer)
                .filter(Boolean);

              const selectedGroupIndex = groupQuestions.findIndex(
                (sq) => sq.number === question.number
              );
              const delta = i - selectedGroupIndex;
              const realIndex = questionIndex + delta;

              return (
                <SummaryQuestionCard
                  key={q.number}
                  question={q}
                  questionIndex={realIndex}
                  allSegments={(() => {
                    const leader = findGroupLeader(groupQuestions);
                    if (leader.summaryAST && leader.summaryAST.length > 0) return leader.summaryAST;
                    return parseToAST(leader.question || '', groupQuestions);
                  })()}
                  isHighlighted={q.number === question.number}
                  onUpdate={onUpdate}
                  usedAnswers={usedAnswers}
                />
              );
            })}
          </>
        ) : (
          <>
            {/* Question Text */}
            {!isImagePassage ? (
              <div className="ce-field">
                <label htmlFor={`${idPrefix}-question`} className="ce-label">
                  Question Text *
                </label>
                <textarea
                  id={`${idPrefix}-question`}
                  className={`ce-textarea${validationWarnings.question ? ' ce-textarea--error' : ''}`}
                  value={typeof localQuestion.question === 'string' ? localQuestion.question : (localQuestion.question?.text || '')}
                  disabled={readOnly}
                  onChange={(e) => handleFieldChange('question', e.target.value)}
                  placeholder="Enter the question text..."
                  rows={3}
                />
                {validationWarnings.question && <WarningBadge message={validationWarnings.question} />}
              </div>
            ) : (
              <div className="ce-notice ce-notice--dashed ce-row" style={{ gap: '0.75rem' }}>
                <div
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '999px',
                    background: 'var(--ce-accent-soft)',
                    color: 'var(--ce-accent)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                  aria-hidden="true"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <polyline points="21 15 16 10 5 21" />
                  </svg>
                </div>
                <div>
                  <div className="ce-label">Question Text in Image</div>
                  <p className="ce-hint">Refer to the passage image for the question text.</p>
                </div>
              </div>
            )}

            {/* Universal Answer Key Field - Always Visible */}
            <div className={`ce-card ce-card--inset ce-field${validationWarnings.answer ? ' ce-card--error' : ''}`}>
              <div className="ce-row" style={{ justifyContent: 'space-between' }}>
                <label
                  htmlFor={`${idPrefix}-answer-key`}
                  className="ce-label ce-row"
                  style={{ gap: '0.4rem' }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--ce-accent)" strokeWidth="2" aria-hidden="true">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                    <polyline points="22 4 12 14.01 9 11.01" />
                  </svg>
                  <span>Answer Key *</span>
                </label>
                {localQuestion.answer && (
                  <span className="ce-badge ce-badge--sage-solid">SET</span>
                )}
              </div>

              <input
                id={`${idPrefix}-answer-key`}
                type="text"
                className={`ce-input${validationWarnings.answer ? ' ce-input--error' : ''}`}
                disabled={readOnly}
                value={(() => {
                  if (!localQuestion.answer) return '';
                  if (Array.isArray(localQuestion.answer)) return localQuestion.answer.join(', ');
                  if (typeof localQuestion.answer === 'object') {
                    return Object.entries(localQuestion.answer).map(([k, v]) => `${k}:${v}`).join(', ');
                  }
                  return String(localQuestion.answer);
                })()}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value.includes(',') && localQuestion.type !== 'multiple-choice') {
                    handleFieldChange('answer', value.split(',').map((v) => v.trim()));
                  } else {
                    handleFieldChange('answer', value);
                  }
                }}
                placeholder="Enter correct answer (e.g., A, TRUE, word)"
              />

              <p className="ce-hint">
                {localQuestion.type === 'multiple-choice' && 'Enter the correct option letter (A, B, C, D)'}
                {localQuestion.type === 'true-false-not-given' && 'Enter TRUE, FALSE, or NOT GIVEN'}
                {localQuestion.type === 'yes-no-not-given' && 'Enter YES, NO, or NOT GIVEN'}
                {localQuestion.type === 'completion' && 'Enter the word(s) from the passage'}
                {localQuestion.type === 'matching' && 'Enter the matching letter/number'}
                {!localQuestion.type && 'Enter the correct answer'}
              </p>

              {validationWarnings.answer && <WarningBadge message={validationWarnings.answer} />}
            </div>

            {/* Image Upload for Diagram Labeling / Completion */}
            {(localQuestion.type === 'diagram-labeling' || localQuestion.type === 'completion') && (
              <div className="ce-field">
                <div className="ce-row ce-row--between">
                  <span className="ce-label">
                    Question Image {localQuestion.type === 'diagram-labeling' ? '*' : '(Optional)'}
                  </span>
                  {localQuestion.imageUrl && (
                    <span className="ce-badge ce-badge--sage">Image Added</span>
                  )}
                </div>

                <div className="ce-row ce-row--wrap">
                  <button
                    type="button"
                    className="ce-btn ce-btn--soft ce-btn--sm"
                    disabled={readOnly}
                    onClick={handleImageUploadClick}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <polyline points="21 15 16 10 5 21" />
                    </svg>
                    <span>{localQuestion.imageUrl ? 'Change Image' : 'Upload Image'}</span>
                  </button>

                  {localQuestion.imageUrl && (
                    <button
                      type="button"
                      className="ce-btn ce-btn--danger ce-btn--sm"
                      disabled={readOnly}
                      aria-label="Remove question image"
                      title="Remove Image"
                      onClick={() => {
                        if (readOnly) return;
                        const updated = { ...localQuestion, imageUrl: null };
                        setLocalQuestion(updated);
                        setImagePreviewFailed(false);
                        onUpdate(updated);
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  )}
                </div>

                {localQuestion.imageUrl && (
                  <div className="ce-card ce-card--sage-inset" style={{ marginTop: '0.35rem' }}>
                    {!imagePreviewFailed ? (
                      <img
                        src={localQuestion.imageUrl}
                        alt="Question diagram"
                        className="ce-preview-img"
                        onError={() => setImagePreviewFailed(true)}
                      />
                    ) : (
                      <p className="ce-hint">Image uploaded: {localQuestion.imageUrl}</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Answer Options */}
            {localQuestion.options && (
              <div className="ce-field">
                <span className="ce-label">Answer Options *</span>
                <div className="ce-stack ce-stack--sm">
                  {localQuestion.options.map((option, index) => {
                    const letter = String.fromCharCode(65 + index);
                    const optId = `${idPrefix}-opt-${index}`;
                    return (
                      <div key={index} className="ce-field">
                        <label htmlFor={optId} className="ce-label ce-label--sub">
                          {letter}
                        </label>
                        <input
                          id={optId}
                          type="text"
                          className={`ce-input${validationWarnings[`option_${index}`] ? ' ce-input--error' : ''}`}
                          disabled={readOnly}
                          value={typeof option === 'string' ? option : (option?.text || '')}
                          onChange={(e) => handleOptionChange(index, e.target.value)}
                          placeholder={`Option ${letter}`}
                        />
                        {validationWarnings[`option_${index}`] && (
                          <WarningBadge message={validationWarnings[`option_${index}`]} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Correct Answer Selection */}
            {localQuestion.options && (
              localQuestion.type === 'multiple-choice' ||
              localQuestion.type === 'multiple-select' ||
              localQuestion.type === 'true-false-not-given' ||
              localQuestion.type === 'yes-no-not-given' ||
              (localQuestion.type === 'matching' && !localQuestion.items)
            ) && (
              <div className="ce-field">
                <span className="ce-label">
                  Correct Answer{localQuestion.type === 'multiple-select' ? 's' : ''} *
                </span>

                {localQuestion.type === 'multiple-select' ? (
                  <div className="ce-choice-list">
                    {localQuestion.options.map((option, index) => {
                      const optionValue = typeof option === 'string' ? option : (option?.text || '');
                      const currentAnswers = Array.isArray(localQuestion.answer) ? localQuestion.answer : [];
                      return (
                        <label
                          key={index}
                          className={`ce-choice${readOnly ? ' ce-choice--disabled' : ''}`}
                        >
                          <input
                            type="checkbox"
                            disabled={readOnly}
                            checked={currentAnswers.includes(optionValue)}
                            onChange={() => handleMultipleAnswerToggle(optionValue)}
                          />
                          <span>
                            <strong>{String.fromCharCode(65 + index)}:</strong>{' '}
                            {typeof option === 'string' ? option : (option?.text || '(Empty)')}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  (() => {
                    const isAnswerMatch = (answer, optionValue, optionLetter) => {
                      if (!answer) return false;
                      if (answer === optionValue) return true;
                      if (answer === optionLetter) return true;
                      if (typeof optionValue === 'string' && (optionValue.startsWith(answer + '.') || optionValue.startsWith(answer + ' '))) {
                        return true;
                      }
                      return false;
                    };

                    let selectedValue = localQuestion.answer || '';
                    if (selectedValue && !localQuestion.options.includes(selectedValue)) {
                      const matchedOption = localQuestion.options.find((opt, idx) => {
                        const letter = String.fromCharCode(65 + idx);
                        const optStr = typeof opt === 'string' ? opt : (opt?.text || '');
                        return isAnswerMatch(selectedValue, optStr, letter);
                      });
                      if (matchedOption) {
                        selectedValue = typeof matchedOption === 'string' ? matchedOption : (matchedOption?.text || '');
                      }
                    }

                    return (
                      <div className="ce-choice-list" role="radiogroup" aria-label="Correct answer">
                        {localQuestion.options.map((option, index) => {
                          const optionValue = typeof option === 'string' ? option : (option?.text || '');
                          const optionLetter = String.fromCharCode(65 + index);

                          return (
                            <label
                              key={index}
                              className={`ce-choice${readOnly ? ' ce-choice--disabled' : ''}`}
                            >
                              <input
                                type="radio"
                                name={`${idPrefix}-correct-answer`}
                                value={optionValue}
                                disabled={readOnly}
                                checked={selectedValue === optionValue}
                                onChange={() => handleCorrectAnswerChange(optionValue)}
                              />
                              <span>
                                <strong>{optionLetter}:</strong>{' '}
                                {typeof option === 'string' ? option : (option?.text || '(Empty)')}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })()
                )}

                {validationWarnings.answer && <WarningBadge message={validationWarnings.answer} />}
              </div>
            )}

            {/* Completion Answer */}
            {localQuestion.type === 'completion' && (
              <div className="ce-field">
                <label htmlFor={`${idPrefix}-completion-answer`} className="ce-label">
                  Correct Answer{Array.isArray(localQuestion.answer) ? 's (Acceptable Variations)' : ''} *
                </label>
                {localQuestion.wordBank ? (
                  <div className="ce-choice-list" role="radiogroup" aria-label="Word bank answer">
                    {localQuestion.wordBank.map((word, index) => (
                      <label
                        key={index}
                        className={`ce-choice${readOnly ? ' ce-choice--disabled' : ''}`}
                      >
                        <input
                          type="radio"
                          name={`${idPrefix}-wordbank`}
                          value={word}
                          disabled={readOnly}
                          checked={(localQuestion.answer || '') === word}
                          onChange={() => handleCorrectAnswerChange(word)}
                        />
                        <span>{word}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <input
                    id={`${idPrefix}-completion-answer`}
                    type="text"
                    className="ce-input"
                    disabled={readOnly}
                    value={Array.isArray(localQuestion.answer) ? localQuestion.answer.join(', ') : (localQuestion.answer || '')}
                    onChange={(e) => {
                      const value = e.target.value;
                      const answers = value.includes(',') ? value.split(',').map((a) => a.trim()) : value;
                      handleFieldChange('answer', answers);
                    }}
                    placeholder="Enter answer(s), separate multiple with commas"
                  />
                )}
                {validationWarnings.answer && <WarningBadge message={validationWarnings.answer} />}
              </div>
            )}

            {/* Option Label Format for Matching Questions */}
            {(localQuestion.type?.startsWith('matching') || localQuestion.type === 'matching') && (
              <div className="ce-field">
                <span className="ce-label">Option Label Format</span>
                <p className="ce-hint">
                  Choose how options are labeled (based on the original passage content)
                </p>
                <div className="ce-choice-list ce-choice-list--inline" role="radiogroup" aria-label="Option label format">
                  <label className={`ce-choice${readOnly ? ' ce-choice--disabled' : ''}`}>
                    <input
                      type="radio"
                      name={`${idPrefix}-label-format`}
                      value="letter"
                      disabled={readOnly}
                      checked={(localQuestion.optionLabelFormat || 'letter') === 'letter'}
                      onChange={() => handleFieldChange('optionLabelFormat', 'letter')}
                    />
                    <span>Letters (A, B, C, D...)</span>
                  </label>
                  <label className={`ce-choice${readOnly ? ' ce-choice--disabled' : ''}`}>
                    <input
                      type="radio"
                      name={`${idPrefix}-label-format`}
                      value="roman"
                      disabled={readOnly}
                      checked={localQuestion.optionLabelFormat === 'roman'}
                      onChange={() => handleFieldChange('optionLabelFormat', 'roman')}
                    />
                    <span>Roman Numerals (i, ii, iii, iv...)</span>
                  </label>
                </div>
              </div>
            )}

            {/* Matching Answers */}
            {localQuestion.type === 'matching' && localQuestion.items && localQuestion.options && (
              <div className="ce-field">
                <span className="ce-label">Match Items to Options *</span>
                <p className="ce-hint">Select the correct option for each item</p>
                <div className="ce-stack ce-stack--sm">
                  {localQuestion.items.map((item) => (
                    <div key={item.id} className="ce-card ce-card--inset ce-stack ce-stack--xs">
                      <span className="ce-label">{item.text}</span>
                      <div className="ce-choice-list ce-choice-list--inline" role="radiogroup" aria-label={item.text}>
                        {localQuestion.options.map((option) => (
                          <label
                            key={option.id}
                            className={`ce-choice${readOnly ? ' ce-choice--disabled' : ''}`}
                          >
                            <input
                              type="radio"
                              name={`${idPrefix}-match-${item.id}`}
                              value={option.id}
                              disabled={readOnly}
                              checked={(localQuestion.answers?.[item.id] || '') === option.id}
                              onChange={() => {
                                if (readOnly) return;
                                const updated = {
                                  ...localQuestion,
                                  answers: { ...(localQuestion.answers || {}), [item.id]: option.id }
                                };
                                setLocalQuestion(updated);
                                validateFields(updated);
                                onUpdate(updated);
                              }}
                            />
                            <span>{option.text}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Diagram Labeling Answers */}
            {localQuestion.type === 'diagram-labeling' && localQuestion.labels && (
              <div className="ce-field">
                <span className="ce-label">Label Answers *</span>
                <div className="ce-stack ce-stack--sm">
                  {localQuestion.labels.map((label, index) => {
                    const lblId = `${idPrefix}-label-${label.id ?? index}`;
                    return (
                      <div key={label.id ?? index} className="ce-field">
                        <label htmlFor={lblId} className="ce-label ce-label--sub">
                          Label {index + 1}: {label.sentence}
                        </label>
                        <input
                          id={lblId}
                          type="text"
                          className="ce-input"
                          disabled={readOnly}
                          value={label.answer || ''}
                          onChange={(e) => {
                            if (readOnly) return;
                            const newLabels = [...localQuestion.labels];
                            newLabels[index] = { ...newLabels[index], answer: e.target.value };
                            const updated = { ...localQuestion, labels: newLabels };
                            setLocalQuestion(updated);
                            validateFields(updated);
                            onUpdate(updated);
                          }}
                          placeholder="Enter correct answer"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Timer */}
            <div className="ce-field">
              <label htmlFor={`${idPrefix}-timer`} className="ce-label">
                Timer (seconds) *
              </label>
              <div className="ce-number-suffix-wrap">
                <input
                  id={`${idPrefix}-timer`}
                  type="number"
                  className="ce-input"
                  disabled={readOnly}
                  value={localQuestion.timer ?? 10}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    handleFieldChange('timer', Number.isNaN(parsed) ? 0 : parsed);
                  }}
                  min={5}
                  max={300}
                  step={5}
                />
                <span className="ce-unit">seconds</span>
              </div>
            </div>

            {/* Question Type (read-only) */}
            {localQuestion.type && (
              <div className="ce-field">
                <label htmlFor={`${idPrefix}-type`} className="ce-label">
                  Question Type
                </label>
                <input
                  id={`${idPrefix}-type`}
                  type="text"
                  className="ce-input"
                  value={localQuestion.type || 'multiple-choice'}
                  disabled
                  readOnly
                />
                <p className="ce-hint">Question type cannot be changed</p>
              </div>
            )}

            {/* Passage (if applicable) */}
            {localQuestion.passage && (
              <div className="ce-field">
                <label htmlFor={`${idPrefix}-passage`} className="ce-label">
                  Passage
                </label>
                <textarea
                  id={`${idPrefix}-passage`}
                  className="ce-textarea"
                  disabled={readOnly}
                  value={localQuestion.passage || ''}
                  onChange={(e) => handleFieldChange('passage', e.target.value)}
                  placeholder="Enter passage text..."
                  rows={4}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer Actions */}
      <div className="ce-panel-footer">
        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--sm"
          onClick={onReset}
          disabled={readOnly}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polyline points="1 4 1 10 7 10" />
            <polyline points="23 20 23 14 17 14" />
            <path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15" />
          </svg>
          <span>Reset to Original</span>
        </button>

        <div>
          {warningCount > 0 && (
            <div className="ce-error-inline" style={{ marginTop: 0 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
              </svg>
              <span>
                {warningCount} validation warning{warningCount === 1 ? '' : 's'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Image Upload Dialog */}
      <NativeDialog
        opened={showImageUpload}
        onClose={handleCloseUploadDialog}
        title="Upload Question Image to Cloud Storage"
        size="md"
        busy={isUploading}
        closeOnBackdropClick={!isUploading}
        className="ce-dialog"
      >
        <div className="ce-stack">
          {!isAuthenticated && (
            <>
              <p className="ce-hint" style={{ fontSize: '0.84rem' }}>
                <strong>Step 1:</strong> Click to enable cloud upload
              </p>
              <button
                type="button"
                className="ce-btn ce-btn--primary ce-btn--full"
                onClick={handleAuthenticate}
                disabled={isAuthenticating}
              >
                {isAuthenticating ? 'Connecting...' : 'Enable Cloud Upload'}
              </button>
            </>
          )}

          {isAuthenticated && (
            <>
              <div className="ce-notice ce-notice--info">
                Ready for upload. Select an image file or paste from your clipboard.
              </div>
              <p className="ce-hint" style={{ fontSize: '0.84rem' }}>
                <strong>Step 2:</strong> Choose an image file to upload
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                aria-label="Choose question image file"
                className="ce-file-input"
                onChange={handleImageUpload}
                disabled={isUploading}
              />
              {isUploading && (
                <div className="ce-row" role="status">
                  <span className="ce-spinner ce-spinner--sm" aria-hidden="true" />
                  <span className="ce-hint" style={{ fontWeight: 600 }}>
                    Uploading image to cloud storage...
                  </span>
                </div>
              )}
            </>
          )}

          {uploadError && (
            <div className="ce-notice ce-notice--danger" role="alert">
              <strong style={{ display: 'block', marginBottom: '0.2rem' }}>Upload Error</strong>
              <span>{uploadError}</span>
            </div>
          )}

          {!isAuthenticated && !uploadError && (
            <div className="ce-notice">
              <strong>Note:</strong> Images will be uploaded to cloud storage (Cloudflare R2) and made publicly accessible.
              <br />
              Supported formats: JPEG, PNG, GIF, WebP (max 10MB).
            </div>
          )}
        </div>
      </NativeDialog>
    </div>
  );
};

export default QuestionEditorPanel;

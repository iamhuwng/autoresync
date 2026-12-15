import React, { useState, useId } from 'react';
import { NativeDialog } from './assignment/NativeDialog';
import './test/editor/classic-editor-warm-matte.css';

const QUESTION_TYPES = [
  { value: 'multiple-choice', label: 'Multiple Choice' },
  { value: 'multiple-select', label: 'Multiple Select' },
  { value: 'completion', label: 'Completion (Fill in the Blank)' },
  { value: 'matching', label: 'Matching' },
  { value: 'true-false-not-given', label: 'True/False/Not Given' },
  { value: 'yes-no-not-given', label: 'Yes/No/Not Given' },
  { value: 'diagram-labeling', label: 'Diagram Labeling' }
];

const SingleQuestionCreator = ({
  show,
  onClose,
  onCancel,
  onSave,
  quizQuestionsLength = 0,
  passages,
  inline = false,
}) => {
  const [questionType, setQuestionType] = useState('multiple-choice');
  const [questionText, setQuestionText] = useState('');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correctAnswer, setCorrectAnswer] = useState('');
  const [correctAnswers, setCorrectAnswers] = useState([]);
  const [points, setPoints] = useState(10);
  const [timer, setTimer] = useState(30);
  const [selectedPassage, setSelectedPassage] = useState(null);
  const [optionLabelFormat, setOptionLabelFormat] = useState('letter');
  const [validationError, setValidationError] = useState(null);

  const idPrefix = useId();
  const handleClose = onClose || onCancel || (() => {});
  const renderInline = inline || (show === undefined && typeof onCancel === 'function');

  const handleOptionChange = (index, value) => {
    const newOptions = [...options];
    newOptions[index] = value;
    setOptions(newOptions);
    if (validationError) setValidationError(null);
  };

  const handleAddOption = () => {
    setOptions([...options, '']);
  };

  const handleRemoveOption = (index) => {
    if (options.length > 2) {
      const newOptions = options.filter((_, i) => i !== index);
      setOptions(newOptions);
    }
  };

  const handleMultipleAnswerToggle = (optionLetter) => {
    setCorrectAnswers((prev) =>
      prev.includes(optionLetter)
        ? prev.filter((a) => a !== optionLetter)
        : [...prev, optionLetter]
    );
    if (validationError) setValidationError(null);
  };

  const handleSave = () => {
    if (!questionText.trim()) {
      setValidationError('Please enter a question.');
      return;
    }

    const newQuestion = {
      question: questionText,
      type: questionType,
      points,
      timer,
      number: quizQuestionsLength + 1
    };

    switch (questionType) {
      case 'multiple-choice':
        if (options.some((opt) => !opt.trim())) {
          setValidationError('Please fill in all options.');
          return;
        }
        if (!correctAnswer) {
          setValidationError('Please select a correct answer.');
          return;
        }
        newQuestion.options = options;
        newQuestion.answer = correctAnswer;
        break;

      case 'matching':
      case 'matching-headings':
      case 'matching-information':
      case 'matching-features':
      case 'matching-sentence-endings':
        if (options.some((opt) => !opt.trim())) {
          setValidationError('Please fill in all options.');
          return;
        }
        if (!correctAnswer) {
          setValidationError('Please select a correct answer.');
          return;
        }
        newQuestion.options = options;
        newQuestion.answer = correctAnswer;
        newQuestion.optionLabelFormat = optionLabelFormat;
        break;

      case 'multiple-select':
        if (options.some((opt) => !opt.trim())) {
          setValidationError('Please fill in all options.');
          return;
        }
        if (correctAnswers.length === 0) {
          setValidationError('Please select at least one correct answer.');
          return;
        }
        newQuestion.options = options;
        newQuestion.answer = correctAnswers;
        break;

      case 'completion':
        if (!correctAnswer.trim()) {
          setValidationError('Please enter the correct answer.');
          return;
        }
        newQuestion.answer = correctAnswer;
        break;

      case 'true-false-not-given':
        if (!correctAnswer) {
          setValidationError('Please select a correct answer.');
          return;
        }
        newQuestion.options = ['True', 'False', 'Not Given'];
        newQuestion.answer = correctAnswer;
        break;

      case 'yes-no-not-given':
        if (!correctAnswer) {
          setValidationError('Please select a correct answer.');
          return;
        }
        newQuestion.options = ['Yes', 'No', 'Not Given'];
        newQuestion.answer = correctAnswer;
        break;

      case 'diagram-labeling':
        if (options.some((opt) => !opt.trim())) {
          setValidationError('Please fill in all labels.');
          return;
        }
        newQuestion.options = options;
        newQuestion.answer = options;
        break;

      default:
        break;
    }

    if (selectedPassage !== null && passages && passages[selectedPassage]) {
      newQuestion.passage = passages[selectedPassage];
    }

    setValidationError(null);
    onSave(newQuestion);
    handleClose();
  };

  const renderEditableOptionList = (kind = 'Option') => (
    <div className="ce-field">
      <span className="ce-label">{kind === 'Label' ? 'Labels *' : 'Options *'}</span>
      <div className="ce-stack ce-stack--sm">
        {options.map((option, index) => {
          const letter = String.fromCharCode(65 + index);
          const prefixLabel = kind === 'Label' ? `Label ${index + 1}:` : `${letter}.`;
          return (
            <div key={index} className="ce-row">
              <span
                className="ce-label ce-label--sub"
                style={{ minWidth: kind === 'Label' ? '56px' : '24px' }}
              >
                {prefixLabel}
              </span>
              <input
                type="text"
                className="ce-input"
                aria-label={kind === 'Label' ? `Label ${index + 1}` : `Option ${letter}`}
                value={option}
                onChange={(e) => handleOptionChange(index, e.target.value)}
                placeholder={kind === 'Label' ? `Label ${index + 1}` : `Option ${letter}`}
                style={{ flex: 1 }}
              />
              {options.length > 2 && (
                <button
                  type="button"
                  className="ce-icon-btn ce-icon-btn--danger"
                  aria-label={kind === 'Label' ? `Remove label ${index + 1}` : `Remove option ${letter}`}
                  onClick={() => handleRemoveOption(index)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div>
        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--xs"
          onClick={handleAddOption}
          style={{ marginTop: '0.25rem' }}
        >
          + Add {kind}
        </button>
      </div>
    </div>
  );

  const renderOptionsFields = () => {
    switch (questionType) {
      case 'multiple-choice':
        return (
          <div className="ce-stack">
            {renderEditableOptionList('Option')}

            <div className="ce-field">
              <span className="ce-label">Correct Answer *</span>
              <div className="ce-choice-list" role="radiogroup" aria-label="Correct answer">
                {options.map((option, index) => {
                  const letter = String.fromCharCode(65 + index);
                  return (
                    <label key={index} className="ce-choice">
                      <input
                        type="radio"
                        name={`${idPrefix}-mc-answer`}
                        value={letter}
                        checked={correctAnswer === letter}
                        onChange={() => {
                          setCorrectAnswer(letter);
                          if (validationError) setValidationError(null);
                        }}
                      />
                      <span>
                        {letter}. {option || '(empty)'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        );

      case 'matching':
      case 'matching-headings':
      case 'matching-information':
      case 'matching-features':
      case 'matching-sentence-endings':
        return (
          <div className="ce-stack">
            <div className="ce-field">
              <span className="ce-label">Option Label Format</span>
              <p className="ce-hint">
                Choose how options are labeled (based on the original passage content)
              </p>
              <div className="ce-choice-list" role="radiogroup" aria-label="Option label format">
                <label className="ce-choice">
                  <input
                    type="radio"
                    name={`${idPrefix}-match-format`}
                    value="letter"
                    checked={optionLabelFormat === 'letter'}
                    onChange={() => setOptionLabelFormat('letter')}
                  />
                  <span>Letters (A, B, C, D...)</span>
                </label>
                <label className="ce-choice">
                  <input
                    type="radio"
                    name={`${idPrefix}-match-format`}
                    value="roman"
                    checked={optionLabelFormat === 'roman'}
                    onChange={() => setOptionLabelFormat('roman')}
                  />
                  <span>Roman Numerals (i, ii, iii, iv...)</span>
                </label>
              </div>
            </div>

            {renderEditableOptionList('Option')}

            <div className="ce-field">
              <span className="ce-label">Correct Answer *</span>
              <div className="ce-choice-list" role="radiogroup" aria-label="Correct answer">
                {options.map((option, index) => {
                  const letter = String.fromCharCode(65 + index);
                  return (
                    <label key={index} className="ce-choice">
                      <input
                        type="radio"
                        name={`${idPrefix}-match-answer`}
                        value={letter}
                        checked={correctAnswer === letter}
                        onChange={() => {
                          setCorrectAnswer(letter);
                          if (validationError) setValidationError(null);
                        }}
                      />
                      <span>
                        {letter}. {option || '(empty)'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        );

      case 'multiple-select':
        return (
          <div className="ce-stack">
            {renderEditableOptionList('Option')}

            <div className="ce-field">
              <span className="ce-label">Correct Answers * (select all that apply)</span>
              <div className="ce-choice-list">
                {options.map((option, index) => {
                  const optionLetter = String.fromCharCode(65 + index);
                  return (
                    <label key={index} className="ce-choice">
                      <input
                        type="checkbox"
                        checked={correctAnswers.includes(optionLetter)}
                        onChange={() => handleMultipleAnswerToggle(optionLetter)}
                      />
                      <span>
                        {optionLetter}. {option || '(empty)'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        );

      case 'completion':
        return (
          <div className="ce-field">
            <label htmlFor={`${idPrefix}-completion-ans`} className="ce-label">
              Correct Answer *
            </label>
            <input
              id={`${idPrefix}-completion-ans`}
              type="text"
              className="ce-input"
              value={correctAnswer}
              onChange={(e) => {
                setCorrectAnswer(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="Enter the correct answer"
            />
            <p className="ce-hint">
              The blank will be represented as _____ in the question text
            </p>
          </div>
        );

      case 'true-false-not-given':
      case 'yes-no-not-given': {
        const optionsForType =
          questionType === 'true-false-not-given'
            ? ['True', 'False', 'Not Given']
            : ['Yes', 'No', 'Not Given'];
        return (
          <div className="ce-field">
            <span className="ce-label">Correct Answer *</span>
            <div className="ce-choice-list" role="radiogroup" aria-label="Correct answer">
              {optionsForType.map((option) => (
                <label key={option} className="ce-choice">
                  <input
                    type="radio"
                    name={`${idPrefix}-tf-answer`}
                    value={option}
                    checked={correctAnswer === option}
                    onChange={() => {
                      setCorrectAnswer(option);
                      if (validationError) setValidationError(null);
                    }}
                  />
                  <span>{option}</span>
                </label>
              ))}
            </div>
          </div>
        );
      }

      case 'diagram-labeling':
        return (
          <div className="ce-stack ce-stack--sm">
            {renderEditableOptionList('Label')}
            <p className="ce-hint">You&apos;ll need to upload a diagram image separately</p>
          </div>
        );

      default:
        return null;
    }
  };

  const formBody = (
    <div className="ce-stack ce-stack--lg">
      {validationError && (
        <div className="ce-notice ce-notice--danger" role="alert">
          {validationError}
        </div>
      )}

      {/* Question Type */}
      <div className="ce-field">
        <label htmlFor={`${idPrefix}-qtype`} className="ce-label">
          Question Type *
        </label>
        <select
          id={`${idPrefix}-qtype`}
          className="ce-select"
          value={questionType}
          onChange={(e) => {
            const value = e.target.value;
            setQuestionType(value);
            setCorrectAnswer('');
            setCorrectAnswers([]);
            setValidationError(null);
            if (value === 'completion') {
              setOptions([]);
            } else {
              setOptions(['', '', '', '']);
            }
          }}
        >
          {QUESTION_TYPES.map((typeOption) => (
            <option key={typeOption.value} value={typeOption.value}>
              {typeOption.label}
            </option>
          ))}
        </select>
      </div>

      {/* Question Text */}
      <div className="ce-field">
        <label htmlFor={`${idPrefix}-qtext`} className="ce-label">
          Question Text *
        </label>
        <textarea
          id={`${idPrefix}-qtext`}
          className="ce-textarea"
          value={questionText}
          onChange={(e) => {
            setQuestionText(e.target.value);
            if (validationError) setValidationError(null);
          }}
          placeholder="Enter your question here..."
          rows={3}
        />
      </div>

      {/* Dynamic Fields Based on Question Type */}
      {renderOptionsFields()}

      {/* Points and Timer */}
      <div className="ce-row ce-row--grow ce-row--wrap">
        <div className="ce-field">
          <label htmlFor={`${idPrefix}-points`} className="ce-label">
            Points
          </label>
          <input
            id={`${idPrefix}-points`}
            type="number"
            className="ce-input"
            value={points}
            onChange={(e) => {
              const parsed = parseInt(e.target.value, 10);
              setPoints(Number.isNaN(parsed) ? 0 : parsed);
            }}
            min={1}
            max={100}
            step={5}
          />
        </div>
        <div className="ce-field">
          <label htmlFor={`${idPrefix}-timer`} className="ce-label">
            Timer (seconds)
          </label>
          <div className="ce-number-suffix-wrap">
            <input
              id={`${idPrefix}-timer`}
              type="number"
              className="ce-input"
              value={timer}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                setTimer(Number.isNaN(parsed) ? 0 : parsed);
              }}
              min={5}
              max={300}
              step={5}
            />
            <span className="ce-unit">s</span>
          </div>
        </div>
      </div>

      {/* Passage Selection */}
      {passages && passages.length > 0 && (
        <div className="ce-field">
          <label htmlFor={`${idPrefix}-passage`} className="ce-label">
            Link to Passage (Optional)
          </label>
          <select
            id={`${idPrefix}-passage`}
            className="ce-select"
            value={selectedPassage !== null ? selectedPassage.toString() : ''}
            onChange={(e) => {
              const value = e.target.value;
              setSelectedPassage(value !== '' ? parseInt(value, 10) : null);
            }}
          >
            <option value="">No passage</option>
            {passages.map((passage, index) => (
              <option key={index} value={index.toString()}>
                {passage.title || `Passage ${index + 1}`}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );

  const actionButtons = (
    <>
      <button
        type="button"
        className="ce-btn ce-btn--secondary"
        onClick={handleClose}
      >
        Cancel
      </button>
      <button
        type="button"
        className="ce-btn ce-btn--primary"
        onClick={handleSave}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
        </svg>
        <span>Create Question</span>
      </button>
    </>
  );

  if (renderInline) {
    return (
      <div className="ce-panel">
        <div className="ce-panel-header">
          <div className="ce-panel-header-main">
            <h3 className="ce-panel-title">Create New Question</h3>
            <p className="ce-panel-subtitle">Fill in the details below</p>
          </div>
          <button
            type="button"
            className="ce-icon-btn ce-icon-btn--ghost"
            onClick={handleClose}
            aria-label="Close question creator"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="ce-panel-body">
          {formBody}
        </div>

        <div className="ce-panel-footer ce-panel-footer--end">
          {actionButtons}
        </div>
      </div>
    );
  }

  return (
    <NativeDialog
      opened={Boolean(show)}
      onClose={handleClose}
      title="Create New Question"
      subtitle="Fill in the details below"
      size="lg"
      footerEndAligned
      className="ce-dialog"
      footer={actionButtons}
    >
      {formBody}
    </NativeDialog>
  );
};

export default SingleQuestionCreator;

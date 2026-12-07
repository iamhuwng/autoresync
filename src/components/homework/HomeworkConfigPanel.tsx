import { useState, useEffect, useId } from 'react';
import type { HomeworkConfig } from '../../types/homework.types';
import './HomeworkConfigPanel.css';
import { parsePositiveIntegerDraft } from './homeworkValidation';

export interface HomeworkTemplateOption {
  readonly id: string;
  readonly name: string;
  readonly config: HomeworkConfig;
}

interface HomeworkConfigPanelProps {
  config: HomeworkConfig;
  onChange: (config: HomeworkConfig) => void;
  materialDefaults?: {
    timerMinutes?: number;
    maxAttempts?: number;
  };
  templates?: readonly HomeworkTemplateOption[];
  onApplyTemplate?: (template: HomeworkTemplateOption) => void;
  onSaveAsTemplate?: () => void;
  onValidityChange?: (valid: boolean, blockingReason?: string | null) => void;
  frameless?: boolean;
}

/**
 * HomeworkConfigPanel
 *
 * Compact assessment policy controls for standard tests, Reading Passages,
 * and Reading Passage sets, with round-trip template apply/save support.
 */
export function HomeworkConfigPanel({
  config,
  onChange,
  materialDefaults,
  templates = [],
  onApplyTemplate,
  onSaveAsTemplate,
  onValidityChange,
  frameless = false,
}: HomeworkConfigPanelProps) {
  const [localConfig, setLocalConfig] = useState<HomeworkConfig>(config);
  const [timerText, setTimerText] = useState(config.timerMinutes == null ? '' : String(config.timerMinutes));
  const [attemptsText, setAttemptsText] = useState(config.maxAttempts == null ? '' : String(config.maxAttempts));
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const timerId = useId();
  const attemptsId = useId();
  const feedbackId = useId();
  const lateId = useId();
  const templateId = useId();

  useEffect(() => {
    setLocalConfig(config);
    setTimerText(config.timerMinutes == null ? '' : String(config.timerMinutes));
    setAttemptsText(config.maxAttempts == null ? '' : String(config.maxAttempts));
  }, [config]);

  const timerResult = parsePositiveIntegerDraft(timerText, { label: 'Time limit' });
  const attemptsResult = parsePositiveIntegerDraft(attemptsText, { label: 'Max attempts', min: 1 });

  useEffect(() => {
    const reason = timerResult.error ?? attemptsResult.error;
    onValidityChange?.(!reason, reason);
  }, [attemptsResult.error, onValidityChange, timerResult.error]);

  const handleChange = (updates: Partial<HomeworkConfig>) => {
    const newConfig = { ...localConfig, ...updates };
    setLocalConfig(newConfig);
    onChange(newConfig);
  };

  const handleTimerChange = (value: string) => {
    setTimerText(value);
    const parsed = parsePositiveIntegerDraft(value, { label: 'Time limit' });
    if (!parsed.error) handleChange({ timerMinutes: parsed.value });
  };

  const handleMaxAttemptsChange = (value: string) => {
    setAttemptsText(value);
    const parsed = parsePositiveIntegerDraft(value, { label: 'Max attempts', min: 1 });
    if (!parsed.error) handleChange({ maxAttempts: parsed.value });
  };

  const inputClass = frameless ? 'hw-sd-line-input' : 'hw-input';
  const selectClass = frameless ? 'hw-sd-line-select' : 'hw-select';

  return (
    <div className={`homework-config-panel${frameless ? ' homework-config-panel--frameless' : ''}`}>
      <div className="hw-field-grid--3">
        <div className="hw-field">
          <div className="hw-label-row">
            <label htmlFor={timerId} className="hw-label">
              Time Limit (min)
            </label>
            {materialDefaults?.timerMinutes ? (
              <button
                type="button"
                className="hw-default-pill hw-default-pill--btn"
                title={`Apply material default (${materialDefaults.timerMinutes} min)`}
                onClick={() => handleChange({ timerMinutes: materialDefaults.timerMinutes! })}
              >
                Use {materialDefaults.timerMinutes}m
              </button>
            ) : null}
          </div>
          <input
            id={timerId}
            type="number"
            step="1"
            className={inputClass}
            value={timerText}
            onChange={(e) => handleTimerChange(e.target.value)}
            placeholder="No limit"
            min="1"
            aria-invalid={Boolean(timerResult.error)}
            aria-describedby={timerResult.error ? `${timerId}-error` : undefined}
          />
          {timerResult.error ? <p id={`${timerId}-error`} role="alert" className="hw-field-error">{timerResult.error}</p> : null}
        </div>

        <div className="hw-field">
          <div className="hw-label-row">
            <label htmlFor={attemptsId} className="hw-label">
              Max Attempts
            </label>
            {materialDefaults?.maxAttempts ? (
              <button
                type="button"
                className="hw-default-pill hw-default-pill--btn"
                title={`Apply material default (${materialDefaults.maxAttempts})`}
                onClick={() => handleChange({ maxAttempts: materialDefaults.maxAttempts! })}
              >
                Use {materialDefaults.maxAttempts}
              </button>
            ) : null}
          </div>
          <input
            id={attemptsId}
            type="number"
            step="1"
            className={inputClass}
            value={attemptsText}
            onChange={(e) => handleMaxAttemptsChange(e.target.value)}
            placeholder="Unlimited"
            min="1"
            aria-invalid={Boolean(attemptsResult.error)}
            aria-describedby={attemptsResult.error ? `${attemptsId}-error` : undefined}
          />
          {attemptsResult.error ? <p id={`${attemptsId}-error`} role="alert" className="hw-field-error">{attemptsResult.error}</p> : null}
        </div>

        <div className="hw-field">
          <label htmlFor={feedbackId} className="hw-label">
            Feedback Timing
          </label>
          <select
            id={feedbackId}
            className={selectClass}
            value={localConfig.feedbackTiming}
            onChange={(e) =>
              handleChange({
                feedbackTiming: e.target.value as HomeworkConfig['feedbackTiming'],
              })
            }
          >
            <option value="immediate">After each question</option>
            <option value="after_completion">After completion</option>
            <option value="after_deadline">After deadline</option>
            <option value="never">Score only (no answers)</option>
          </select>
        </div>
      </div>

      <div className="homework-config-panel__inline-row">
        <label
          htmlFor={lateId}
          className={
            frameless
              ? 'hw-sd-row homework-config-panel__late homework-config-panel__late--frameless'
              : 'hw-checkbox-row homework-config-panel__late'
          }
        >
          <input
            id={lateId}
            type="checkbox"
            checked={localConfig.lateSubmissionAllowed}
            onChange={(e) => handleChange({ lateSubmissionAllowed: e.target.checked })}
          />
          <span className="hw-checkbox-text">
            <span className="hw-checkbox-title">Allow late submissions</span>
            <span className="hw-checkbox-desc">
              {localConfig.lateSubmissionAllowed
                ? 'Late submissions accepted and flagged.'
                : 'Submissions lock after the due date.'}
            </span>
          </span>
        </label>

        <div className="homework-config-panel__template-actions">
          {templates.length > 0 && onApplyTemplate ? (
            <select
              id={templateId}
              aria-label="Apply saved template"
              className={`${selectClass} homework-config-panel__template-select`}
              value={selectedTemplateId}
              onChange={(event) => {
                const nextId = event.target.value;
                setSelectedTemplateId(nextId);
                const chosen = templates.find((item) => item.id === nextId);
                if (chosen) {
                  onApplyTemplate(chosen);
                }
              }}
            >
              <option value="">Apply template...</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          ) : null}

          {onSaveAsTemplate ? (
            <button
              type="button"
              className={frameless ? 'hw-sd-text-link' : 'hw-btn hw-btn--secondary hw-btn--sm'}
              onClick={onSaveAsTemplate}
            >
              Save as Template
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

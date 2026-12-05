/**
 * AntiCheatConfigSection — Collapsible Integrity / Anti-Cheat Settings for Homework
 *
 * Derives active preset directly from the controlled `config` prop so navigating
 * across wizard steps never desynchronizes the badge, and preserves homework
 * context defaults whenever a preset is chosen.
 */

import React, { useState, useCallback, useId, useMemo } from 'react';
import type { AntiCheatConfig, AntiCheatPreset } from '../../types/integrity.types';
import { getContextDefaults, resolvePreset } from '../../utils/antiCheatPresets';
import './AntiCheatConfigSection.css';

interface AntiCheatConfigSectionProps {
  config: AntiCheatConfig;
  onChange: (config: AntiCheatConfig) => void;
  /** Render frameless inline inside Split Desk's single Optional settings disclosure. */
  embedded?: boolean;
}

const TOGGLE_FIELDS: Array<{
  key: keyof AntiCheatConfig;
  label: string;
}> = [
  { key: 'detectTabSwitch', label: 'Tab-switch detection' },
  { key: 'detectCopyPaste', label: 'Copy/paste prevention' },
  { key: 'detectRightClick', label: 'Right-click prevention' },
  { key: 'requireFullscreen', label: 'Fullscreen required' },
  { key: 'detectKeyboardShortcuts', label: 'Detect keyboard shortcuts' },
  { key: 'enableStudentWarnings', label: 'Student warnings' },
  { key: 'enableAutoSubmit', label: 'Auto-submit on violations' },
  { key: 'nullifyRemainingAttempts', label: 'Lock remaining attempts on auto-submit' },
  { key: 'shuffleQuestions', label: 'Shuffle questions' },
  { key: 'shuffleOptions', label: 'Shuffle answer options' },
];

const COMPARE_KEYS: Array<keyof AntiCheatConfig> = [
  'detectTabSwitch',
  'detectCopyPaste',
  'detectRightClick',
  'requireFullscreen',
  'detectKeyboardShortcuts',
  'enableStudentWarnings',
  'enableAutoSubmit',
  'autoSubmitThreshold',
  'nullifyRemainingAttempts',
  'shuffleQuestions',
  'shuffleOptions',
];

const matchesPreset = (config: AntiCheatConfig, candidate: AntiCheatPreset): boolean => {
  const baseline = { ...resolvePreset(candidate), ...getContextDefaults('homework') };
  const raw = resolvePreset(candidate);
  return (
    COMPARE_KEYS.every((key) => Boolean(config[key]) === Boolean(baseline[key]) && config[key] === baseline[key]) ||
    COMPARE_KEYS.every((key) => Boolean(config[key]) === Boolean(raw[key]) && config[key] === raw[key])
  );
};

export function inferAntiCheatPreset(config?: AntiCheatConfig): AntiCheatPreset | 'custom' {
  if (!config) return 'none';
  if (matchesPreset(config, 'none')) return 'none';
  if (matchesPreset(config, 'standard')) return 'standard';
  if (matchesPreset(config, 'strict')) return 'strict';
  return 'custom';
}

export function summarizeAntiCheatConfig(config?: AntiCheatConfig): string {
  const inferred = inferAntiCheatPreset(config);
  return inferred.charAt(0).toUpperCase() + inferred.slice(1);
}

export const AntiCheatConfigSection: React.FC<AntiCheatConfigSectionProps> = ({
  config,
  onChange,
  embedded = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showCustomize, setShowCustomize] = useState(false);
  const contentId = useId();
  const presetId = useId();

  const derivedPreset = useMemo(() => inferAntiCheatPreset(config), [config]);
  const presetLabel = derivedPreset.charAt(0).toUpperCase() + derivedPreset.slice(1);
  const isActive = derivedPreset !== 'none';

  const handlePresetChange = useCallback(
    (newPreset: AntiCheatPreset) => {
      onChange({
        ...resolvePreset(newPreset),
        ...getContextDefaults('homework'),
      });
    },
    [onChange],
  );

  const handleToggle = useCallback(
    (key: keyof AntiCheatConfig, value: boolean) => {
      onChange({ ...config, [key]: value });
    },
    [config, onChange],
  );

  const handleThresholdChange = useCallback(
    (value: number) => {
      onChange({
        ...config,
        autoSubmitThreshold: Math.max(1, Math.min(20, value)),
      });
    },
    [config, onChange],
  );

  const innerControls = (
    <div className={embedded ? 'anticheat-embedded' : 'anticheat-inner'}>
      <div className={embedded ? 'anticheat-embedded-row' : 'hw-field'}>
        <div className="hw-field" style={embedded ? { flex: '1 1 220px' } : undefined}>
          <label className="hw-label" htmlFor={presetId}>
            Preset
          </label>
          <select
            id={presetId}
            className={embedded ? 'hw-sd-line-select' : 'hw-select'}
            value={derivedPreset}
            onChange={(e) => {
              const val = e.target.value;
              if (val !== 'custom') {
                handlePresetChange(val as AntiCheatPreset);
              }
            }}
          >
            <option value="none">None</option>
            <option value="standard">Standard</option>
            <option value="strict">Strict</option>
            <option value="custom">Custom</option>
          </select>
        </div>

        <button
          className={embedded ? 'hw-sd-text-link anticheat-embedded-toggle' : 'ac-customize-btn'}
          onClick={() => setShowCustomize(!showCustomize)}
          type="button"
          aria-expanded={showCustomize}
        >
          {showCustomize ? 'Hide individual rules' : 'Customize individual rules'}
        </button>
      </div>

      {showCustomize ? (
        <div className={`ac-toggle-list${embedded ? ' ac-toggle-list--frameless' : ''}`}>
          {TOGGLE_FIELDS.map(({ key, label }) => (
            <React.Fragment key={key}>
              <label className={embedded ? 'hw-sd-row ac-toggle-row--frameless' : 'ac-toggle-row'}>
                <input
                  type="checkbox"
                  className="ac-switch"
                  checked={Boolean(config[key])}
                  onChange={(e) => handleToggle(key, e.target.checked)}
                />
                <span className="ac-toggle-label">{label}</span>
              </label>
              {key === 'enableAutoSubmit' && config.enableAutoSubmit ? (
                <div className="ac-threshold-row">
                  <span>Auto-submit after</span>
                  <input
                    type="number"
                    step="1"
                    aria-label="Violation threshold"
                    className={embedded ? 'hw-sd-line-input ac-threshold-input--frameless' : 'ac-threshold-input'}
                    value={config.autoSubmitThreshold}
                    min={1}
                    max={20}
                    onChange={(e) => handleThresholdChange(parseInt(e.target.value, 10) || 5)}
                  />
                  <span>violations</span>
                </div>
              ) : null}
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );

  if (embedded) {
    return innerControls;
  }

  return (
    <div className="anticheat-section">
      <button
        className="anticheat-header"
        onClick={() => setIsExpanded(!isExpanded)}
        type="button"
        aria-expanded={isExpanded}
        aria-controls={contentId}
      >
        <span className={`anticheat-chevron ${isExpanded ? 'expanded' : ''}`} aria-hidden="true">
          ▸
        </span>
        <span className="anticheat-header-text">Integrity &amp; Anti-Cheat</span>
        <span className={`hw-badge ${isActive ? 'hw-badge--accent' : ''} anticheat-header-badge`}>
          {presetLabel}
        </span>
      </button>

      <div id={contentId} className={`anticheat-content ${isExpanded ? 'expanded' : ''}`} hidden={!isExpanded}>
        {innerControls}
      </div>
    </div>
  );
};

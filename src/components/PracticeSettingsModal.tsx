import { CourseDialogFeedback } from './course/CourseDialogFeedback';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import React, { useEffect, useState } from 'react';
import { NativeDialog } from './assignment/NativeDialog';
import { toast } from './modern/ToastNotification';
import './course/CourseSubsurfaces.css';
import { getPracticeSettings, savePracticeSettings } from '../services/practiceSettingsService';
import { resolvePracticeSettings } from '../services/practiceSettingsResolver';
import type { PracticeSettings, ResolvedPracticeSettings } from '../types/practice.types';

interface PracticeSettingsModalProps {
  opened: boolean;
  onClose: () => void;
  materialId?: string;
  moduleId?: string;
  courseId?: string;
  readOnly?: boolean;
  inline?: boolean;
}

/**
 * Helper: Render an inheritance badge next to a field label
 */
const InheritanceBadge: React.FC<{ source?: string }> = ({ source }) => {
  if (!source || source === 'material') {
    return <span className="course-pill">Custom</span>;
  }
  const labels: Record<string, string> = {
    module: 'From Module',
    course: 'From Course',
    material_owner_default: 'Default',
  };
  return <span className="course-pill">{labels[source] || `From ${source}`}</span>;
};

export const PracticeSettingsModal: React.FC<PracticeSettingsModalProps> = ({
  opened,
  onClose,
  materialId,
  moduleId,
  courseId,
  readOnly = false,
  inline = false,
}) => {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [settings, setSettings] = useState<Partial<PracticeSettings>>({});
  const [resolved, setResolved] = useState<ResolvedPracticeSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!opened) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    setResolved(null);
    setSettings({});
    async function load() {
      try {
        const data = await getPracticeSettings(courseId || 'default', moduleId, materialId);
        if (!active) return;
        setSettings(data || {});
        if (courseId) {
          const result = await resolvePracticeSettings(courseId, moduleId || '', materialId || '', {
            timerMinutes: null,
            feedbackTiming: 'after_completion',
          }).catch(() => null);
          if (active) setResolved(result);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [opened, courseId, moduleId, materialId, retry]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly || saving || failed || loading) return;
    setSaving(true);
    try {
      trackAction('updatePracticeSettings');
      await savePracticeSettings(
        courseId || 'default',
        settings as PracticeSettings,
        moduleId,
        materialId,
      );
      toast.success('Practice settings saved.');
      onClose();
    } catch {
      toast.error('Failed to save practice settings.');
    } finally {
      setSaving(false);
    }
  }
  const badge = (field: string) => <InheritanceBadge source={resolved?._sources[field]} />;
  const listening: NonNullable<PracticeSettings['listening']> = {
    allowReplay: 'default',
    maxReplays: null,
    allowSpeedControl: 'default',
    allowSkipSection: 'default',
    allowPauseAudio: 'default',
    ...settings.listening,
  };
  const toggle = (
    label: string,
    path: string,
    value: boolean | 'default' | undefined,
    fallback: boolean,
    change: (value: boolean) => void,
  ) => (
    <label key={path}>
      <input
        type="checkbox"
        role="switch"
        checked={typeof value === 'boolean' ? value : fallback}
        onChange={(e) => change(e.target.checked)}
      />
      {label}
      {badge(path)}
    </label>
  );
  const timer = settings.timerMinutes;
  const content = loading ? (
    <p role="status">Loading practice settings...</p>
  ) : failed ? (
    <div className="course-subsurface">
      <p role="alert">Could not load settings.</p>
      <button type="button" onClick={() => setRetry((n) => n + 1)}>
        Retry
      </button>
    </div>
  ) : (
    <form className="course-subsurface" onSubmit={save}>
      <fieldset disabled={readOnly || saving}>
        <legend>General</legend>
        {toggle(
          'Enable Practice Mode',
          'enabled',
          settings.enabled,
          resolved?.enabled ?? true,
          (enabled) => setSettings({ ...settings, enabled }),
        )}
        <label>
          Timer Priority {badge('timerMinutes')}
          <select
            value={timer === null ? 'none' : typeof timer === 'number' ? 'custom' : 'default'}
            onChange={(e) =>
              setSettings({
                ...settings,
                timerMinutes:
                  e.target.value === 'none' ? null : e.target.value === 'custom' ? 60 : 'default',
              })
            }
          >
            <option value="default">Inherit from Module/Course</option>
            <option value="none">No Timer</option>
            <option value="custom">Custom Timer</option>
          </select>
        </label>
        {typeof timer === 'number' && (
          <label>
            Duration (minutes)
            <input
              type="number"
              required
              min={1}
              value={timer || ''}
              onChange={(e) => setSettings({ ...settings, timerMinutes: Number(e.target.value) })}
            />
          </label>
        )}
        <label>
          Feedback Timing {badge('feedbackTiming')}
          <select
            value={settings.feedbackTiming || 'default'}
            onChange={(e) =>
              setSettings({
                ...settings,
                feedbackTiming: e.target.value as PracticeSettings['feedbackTiming'],
              })
            }
          >
            <option value="default">Inherit Default</option>
            <option value="immediate">Immediate</option>
            <option value="after_completion">After Completion</option>
            <option value="never">Never</option>
          </select>
        </label>
        {toggle(
          'Allow Pause',
          'allowPause',
          settings.allowPause,
          resolved?.allowPause ?? true,
          (allowPause) => setSettings({ ...settings, allowPause }),
        )}
      </fieldset>
      <fieldset disabled={readOnly || saving}>
        <legend>Attempt Limits</legend>
        {(['maxAttempts', 'minPassingScore'] as const).map((key) => (
          <label key={key}>
            {key === 'maxAttempts' ? 'Max Attempts' : 'Minimum Passing Score (%)'} {badge(key)}
            <input
              type="number"
              min={key === 'maxAttempts' ? 1 : 0}
              max={100}
              placeholder={key === 'maxAttempts' ? 'Unlimited' : 'No threshold'}
              value={settings[key] ?? ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  [key]: e.target.value === '' ? null : Number(e.target.value),
                })
              }
            />
          </label>
        ))}
      </fieldset>
      <fieldset disabled={readOnly || saving}>
        <legend>Reading</legend>
        {toggle(
          'Show Timer',
          'reading.showTimer',
          settings.reading?.showTimer,
          resolved?.reading.showTimer ?? true,
          (showTimer) => setSettings({ ...settings, reading: { showTimer } }),
        )}
      </fieldset>
      <fieldset disabled={readOnly || saving}>
        <legend>Listening</legend>
        {(
          [
            ['allowReplay', 'Allow Replay'],
            ['allowSpeedControl', 'Allow Speed Control'],
            ['allowSkipSection', 'Allow Skip Section'],
            ['allowPauseAudio', 'Allow Pause Audio'],
          ] as const
        ).map(([key, label]) =>
          toggle(label, 'listening.' + key, listening[key], resolved?.listening[key] ?? true, (value) =>
            setSettings({ ...settings, listening: { ...listening, [key]: value } }),
          ),
        )}
        {(listening.allowReplay === 'default'
          ? (resolved?.listening.allowReplay ?? true)
          : listening.allowReplay) && (
          <label>
            Max Replays {badge('listening.maxReplays')}
            <input
              type="number"
              min={1}
              max={10}
              placeholder="Unlimited"
              value={listening.maxReplays ?? ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  listening: {
                    ...listening,
                    maxReplays: e.target.value ? Number(e.target.value) : null,
                  },
                })
              }
            />
          </label>
        )}
      </fieldset>
      <div className="teacher-confirm-dialog__actions">
        {!inline && (
          <button type="button" disabled={saving} onClick={onClose}>
            Cancel
          </button>
        )}
        {!readOnly && (
          <button className="is-primary" disabled={saving}>
            Save Settings
          </button>
        )}
      </div>
    </form>
  );
  return inline ? (
    content
  ) : (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      busy={saving}
      title="Solo Practice Settings"
      className="teacher-modal-dialog"
    >
      <CourseDialogFeedback />
      {content}
    </NativeDialog>
  );
};

import { useRef, type ReactNode } from 'react';
import { toast } from '@/components/modern';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { AnchoredPopover } from './primitives/AnchoredPopover';
import type { ListeningV2StudioSidebarProps } from './ListeningV2StudioSidebar';

const WAIT_TIME_PRESETS = [0, 2, 5, 10] as const;
const PLAY_LIMIT_PRESETS = [1, 2, 3] as const;

function clampOptionalInt(raw: string, min: number, max: number): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

type AudioSetting = 'waitTimeBefore' | 'playLimit';
type AudioChangeSource = 'input' | 'preset' | 'clear';

function AudioNumericPresetRow({
  id, label, icon, min, max, placeholder, unit, presets, value, disabled, togglePreset, onChange,
}: {
  id: string;
  label: string;
  icon: ReactNode;
  min: number;
  max: number;
  placeholder: string;
  unit: string;
  presets: readonly number[];
  value: number | undefined;
  disabled: boolean;
  togglePreset?: boolean;
  onChange: (value: number | undefined, source: AudioChangeSource) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const range = `(${min}–${max}${unit === 's' ? 's' : ''})`;
  const clearLabel = unit === 's' ? 'Clear lead-in delay' : 'Clear max plays limit';
  return (
    <div className="lisv2-audio-opts-control">
      <div className="lisv2-audio-opts-control-top">
        <label htmlFor={id} className="lisv2-audio-opts-label">
          {icon}<span>{label}</span><span className="lisv2-audio-opts-range">{range}</span>
        </label>
        <div className="lisv2-audio-opts-num-wrap">
          <input ref={inputRef} id={id} type="number" min={min} max={max} placeholder={placeholder}
            disabled={disabled} className="lisv2-sb-opt-input" value={value ?? ''}
            onChange={(event) => onChange(clampOptionalInt(event.target.value, min, max), 'input')} />
          <span className="lisv2-audio-opts-unit" aria-hidden="true">{unit}</span>
        </div>
      </div>
      <div className="lisv2-sb-preset-row" role="group" aria-label={`${label} presets`}>
        {presets.map((preset) => (
          <button key={preset} type="button" className="lisv2-sb-preset-btn" disabled={disabled}
            aria-pressed={value === preset} onClick={() => onChange(togglePreset && value === preset ? undefined : preset, 'preset')}>
            {preset}{unit}
          </button>
        ))}
        {value !== undefined && (
          <button type="button" className="lisv2-sb-preset-btn is-clear" disabled={disabled}
            aria-label={clearLabel} onClick={() => {
              inputRef.current?.focus({ preventScroll: true });
              onChange(undefined, 'clear');
            }}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

function AudioSettingsHeader({ displayPartBadge, onClose }: { displayPartBadge: ListeningV2PartNumber; onClose: () => void }) {
  return (
    <div className="lisv2-audio-opts-header">
      <div className="lisv2-audio-opts-title-group">
        <svg className="lisv2-audio-opts-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="5.5" cy="4.5" r="1.5" fill="var(--studio-surface, #fff)" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="10.5" cy="8" r="1.5" fill="var(--studio-surface, #fff)" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="6.5" cy="11.5" r="1.5" fill="var(--studio-surface, #fff)" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span className="lisv2-audio-opts-title">Audio Settings</span>
        <span className="lisv2-audio-opts-badge">Part {displayPartBadge}</span>
      </div>
      <button
        type="button"
        className="lisv2-audio-opts-close"
        aria-label="Close audio settings"
        onClick={onClose}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

function AudioSettingsFooter({
  hasAttachedAudio, canRemove, isSyncing, editingLocked, onClose, onRequestChooseAudio, onRemoveAudio,
}: {
  hasAttachedAudio: boolean;
  canRemove: boolean;
  isSyncing: boolean;
  editingLocked: boolean;
  onClose: () => void;
  onRequestChooseAudio: () => void;
  onRemoveAudio: () => void;
}) {
  return (
    <div className="lisv2-audio-opts-footer">
      <button
        type="button"
        className="lisv2-audio-opts-primary-btn"
        disabled={isSyncing || editingLocked}
        onClick={() => {
          onClose();
          onRequestChooseAudio();
        }}
      >
        <svg className="lisv2-audio-opts-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 10.5V3.5M8 3.5L5.25 6.25M8 3.5l2.75 2.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M3 10.5v1.25A1.25 1.25 0 0 0 4.25 13h7.5A1.25 1.25 0 0 0 13 11.75V10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <span>{hasAttachedAudio ? 'Change Recording' : 'Attach Recording'}</span>
      </button>

      {(canRemove) && (
        <button
          type="button"
          className="lisv2-audio-opts-danger-btn"
          aria-label="Remove Audio"
          disabled={isSyncing || editingLocked}
          onClick={onRemoveAudio}
        >
          <svg className="lisv2-audio-opts-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3.25 4.5h9.5M6 4.5V3.25A.75.75 0 0 1 6.75 2.5h2.5a.75.75 0 0 1 .75.75V4.5M5 4.5l.5 8.25a1 1 0 0 0 1 .95h3a1 1 0 0 0 1-.95L11 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Remove</span>
        </button>
      )}
    </div>
  );
}

function IeltsPartTypeSelect({ ieltsPartType, editingLocked, onChangeIeltsPartType }: {
  ieltsPartType?: ListeningV2PartNumber;
  editingLocked: boolean;
  onChangeIeltsPartType: (partType: ListeningV2PartNumber) => void;
}) {
  return (
    <div className="lisv2-audio-opts-section">
      <label htmlFor="lisv2-ribbon-ielts-part-type" className="lisv2-audio-opts-label">
        <svg className="lisv2-audio-opts-row-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 5.5L8 2.5l5.5 3L8 8.5 2.5 5.5Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
          <path d="M2.5 8.5L8 11.5l5.5-3M2.5 11.25L8 14.25l5.5-3" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>IELTS Part Type</span>
      </label>
      <select
        id="lisv2-ribbon-ielts-part-type"
        aria-label="IELTS Part Type"
        className="lisv2-sb-opt-select"
        disabled={editingLocked}
        value={ieltsPartType ?? 1}
        onChange={(event) =>
          onChangeIeltsPartType(Number(event.target.value) as ListeningV2PartNumber)
        }
      >
        <option value={1}>Part 1 — Everyday Conversation</option>
        <option value={2}>Part 2 — Everyday Monologue</option>
        <option value={3}>Part 3 — Academic Discussion</option>
        <option value={4}>Part 4 — Academic Lecture</option>
      </select>
    </div>
  );
}

export function SidebarAudioOptions({
  open, anchorEl, part, scopeMode, ieltsPartType, onChangeIeltsPartType, editingLocked, hasAttachedAudio,
  isSyncing, onRequestChooseAudio, onUpdatePart, onTrackAction, onClose,
}: Pick<ListeningV2StudioSidebarProps, 'part' | 'scopeMode' | 'ieltsPartType'
  | 'onChangeIeltsPartType' | 'onRequestChooseAudio' | 'onUpdatePart' | 'onTrackAction'
> & {
  open: boolean;
  anchorEl: HTMLButtonElement | null;
  editingLocked: boolean;
  hasAttachedAudio: boolean;
  isSyncing: boolean;
  onClose: () => void;
}) {
  const displayPartBadge = (scopeMode === 'part' ? ieltsPartType : undefined) ?? part.partNumber;
  const update = (field: AudioSetting, value: number | undefined, source: AudioChangeSource) => {
    onUpdatePart((current) => ({
      ...current,
      audio: { audioUrl: current.audio?.audioUrl ?? '', ...current.audio, [field]: value },
    }), source === 'input' ? {
      coalesceKey: `part:${part.partId}:audio:${field}`,
      label: field === 'waitTimeBefore' ? 'Updated lead-in delay' : 'Updated max plays',
    } : undefined);
    if (source === 'clear') {
      onTrackAction?.('listeningV2StudioClearAudioSetting', { partNumber: part.partNumber, setting: field });
    }
  };

  const removeAudio = () => {
    onClose();
    onUpdatePart((current) => ({ ...current, audio: undefined }), { barrier: true, label: 'Removed part audio' });
    onTrackAction?.('listeningV2StudioRemovePartAudio', { partNumber: part.partNumber });
    toast.success(`Part ${part.partNumber} audio removed.`);
  };

  return (
    <AnchoredPopover open={open} anchorEl={anchorEl} restoreFocusTo={anchorEl}
      ariaLabel={`Part ${displayPartBadge} audio settings`} className="lisv2-sb-audio-popover"
      dataTestId="lisv2-audio-settings-popover" focusResetKey={part.partId} onClose={onClose}
      header={<AudioSettingsHeader displayPartBadge={displayPartBadge} onClose={onClose} />}
      footer={
        <AudioSettingsFooter
          hasAttachedAudio={hasAttachedAudio}
          canRemove={hasAttachedAudio || Boolean(part.audio)}
          isSyncing={isSyncing}
          editingLocked={editingLocked}
          onClose={onClose}
          onRequestChooseAudio={onRequestChooseAudio}
          onRemoveAudio={removeAudio}
        />
      }
    >
      <div className="lisv2-audio-opts-stack">
        {scopeMode === 'part' && onChangeIeltsPartType && (
          <IeltsPartTypeSelect ieltsPartType={ieltsPartType} editingLocked={editingLocked} onChangeIeltsPartType={onChangeIeltsPartType} />
        )}
        <AudioNumericPresetRow
          id={`lisv2-ribbon-wait-${part.partNumber}`}
          icon={<svg className="lisv2-audio-opts-row-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8.5" r="5.25" stroke="currentColor" strokeWidth="1.4" />
                <path d="M8 5.75V8.5l2 1.25M6.25 1.75h3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>}
          label="Lead-in delay" min={0} max={60} placeholder="0" unit="s" presets={WAIT_TIME_PRESETS}
          value={part.audio?.waitTimeBefore} disabled={editingLocked}
          onChange={(value, source) => update('waitTimeBefore', value, source)}
        />
        <AudioNumericPresetRow
          id={`lisv2-ribbon-limit-${part.partNumber}`}
          icon={<svg className="lisv2-audio-opts-row-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M12.5 5.25A5 5 0 0 0 3.75 5M3.5 10.75A5 5 0 0 0 12.25 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <path d="M12.75 2.75v2.75H10M3.25 13.25V10.5H6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>}
          label="Max plays" min={1} max={10} placeholder="∞" unit="×" presets={PLAY_LIMIT_PRESETS}
          value={part.audio?.playLimit} disabled={editingLocked} togglePreset
          onChange={(value, source) => update('playLimit', value, source)}
        />
      </div>
    </AnchoredPopover>
  );
}

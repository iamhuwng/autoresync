import type { ReadingV2MatchingDisplayMode } from '../../../../services/reading-v2/readingV2MatchingLayout';

export interface MatchingReuseBarProps {
  readonly label: string;
  readonly optionReuse: 'allowed' | 'disallowed';
  readonly editingLocked: boolean;
  readonly onChange: (nextReuse: 'allowed' | 'disallowed') => void;
}

export function MatchingReuseBar({
  label,
  optionReuse,
  editingLocked,
  onChange,
}: MatchingReuseBarProps) {
  return (
    <div className="rv2-ed-row" aria-label="Option reuse">
      <span className="rv2-ed-field" style={{ flex: '0 0 auto' }}>{label}</span>
      <div className="rv2-ed-seg-group" role="group" aria-label="Allow option reuse">
        {(['allowed', 'disallowed'] as const).map((reuse) => (
          <button
            key={reuse}
            type="button"
            className="rv2-ed-seg-btn"
            data-selected={optionReuse === reuse ? 'true' : 'false'}
            aria-pressed={optionReuse === reuse}
            disabled={editingLocked}
            onClick={() => onChange(reuse)}
          >
            {reuse === 'allowed' ? 'Allowed' : 'No reuse'}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface MatchingDisplayModeControlProps {
  readonly displayMode: ReadingV2MatchingDisplayMode;
  readonly editingLocked: boolean;
  readonly onChangeDisplayMode: (nextMode: ReadingV2MatchingDisplayMode) => void;
}

export function MatchingDisplayModeControl({
  displayMode,
  editingLocked,
  onChangeDisplayMode,
}: MatchingDisplayModeControlProps) {
  return (
    <div className="rv2-ed-root" data-testid="matching-display-mode-control">
      <div className="rv2-ed-row" aria-label="Matching answer layout">
        <span className="rv2-ed-field" style={{ flex: '0 0 auto' }}>Answer layout</span>
        <div className="rv2-ed-seg-group" role="group" aria-label="Matching answer layout">
          <button
            type="button"
            className="rv2-ed-seg-btn"
            data-selected={displayMode === 'drag-and-drop' ? 'true' : 'false'}
            aria-pressed={displayMode === 'drag-and-drop'}
            disabled={editingLocked}
            onClick={() => onChangeDisplayMode('drag-and-drop')}
          >
            Drag and drop (default)
          </button>
          <button
            type="button"
            className="rv2-ed-seg-btn"
            data-selected={displayMode === 'radio-matrix' ? 'true' : 'false'}
            aria-pressed={displayMode === 'radio-matrix'}
            disabled={editingLocked}
            onClick={() => onChangeDisplayMode('radio-matrix')}
          >
            Radio matrix (grid)
          </button>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { ReadingV2MaterialKind } from '../../../services/reading-v2/readingV2MaterialMetadata.service';
import type { ReadingV2StudioMetadata, ReadingV2Visibility } from './ReadingV2MetadataPanel';

export interface ReadingV2TestSettingsPopoverProps {
  readonly metadata: ReadingV2StudioMetadata;
  readonly theme: 'light' | 'dark';
  readonly editingLocked: boolean;
  readonly onToggleTheme: () => void;
  readonly onMetadataChange: (metadata: ReadingV2StudioMetadata) => void;
}

const parseTags = (value: string): readonly string[] =>
  value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);

export function ReadingV2TestSettingsPopover({
  metadata,
  theme,
  editingLocked,
  onToggleTheme,
  onMetadataChange,
}: ReadingV2TestSettingsPopoverProps) {
  const joinedTags = metadata.tags.join(', ');
  const [tagsText, setTagsText] = useState(joinedTags);

  useEffect(() => {
    setTagsText((current) => (parseTags(current).join(', ') === joinedTags ? current : joinedTags));
  }, [joinedTags]);

  const commitTagsValue = (rawValue: string) => {
    const parsed = parseTags(rawValue);
    if (parsed.join(', ') !== joinedTags) {
      onMetadataChange({ ...metadata, tags: parsed });
    }
  };

  return (
    <div
      id="rv2-studio-settings-popover"
      className="rv2-popover-menu"
      role="region"
      aria-label="Test settings"
      data-testid="rv2-studio-settings-popover"
    >
      <div className="rv2-popover-header">
        <h3>Test Settings</h3>
        <button
          type="button"
          className="rv2-soft-btn is-xs"
          data-testid="rv2-studio-theme-toggle"
          aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          aria-pressed={theme === 'dark'}
          onClick={onToggleTheme}
        >
          {theme === 'light' ? '☾ Dark' : '☀ Light'}
        </button>
      </div>

      <div className="rv2-popover-row">
        <label className="rv2-popover-field">
          <span>Visibility</span>
          <select
            aria-label="Visibility"
            data-testid="rv2-settings-visibility"
            value={metadata.visibility}
            disabled={editingLocked}
            onChange={(event) =>
              onMetadataChange({
                ...metadata,
                visibility: event.currentTarget.value as ReadingV2Visibility,
              })
            }
          >
            <option value="private">Private</option>
            <option value="public">Public</option>
            <option value="assigned-only">Assigned only</option>
          </select>
        </label>

        <label className="rv2-popover-field">
          <span>Duration (min)</span>
          <input
            type="number"
            min={1}
            max={180}
            aria-label="Duration guidance"
            data-testid="rv2-settings-duration"
            value={metadata.durationMinutes}
            disabled={editingLocked}
            onChange={(event) => {
              const parsed = Number(event.currentTarget.value);
              onMetadataChange({
                ...metadata,
                durationMinutes: Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 1,
              });
            }}
          />
        </label>
      </div>

      <div className="rv2-popover-row">
        <label className="rv2-popover-field">
          <span>Difficulty</span>
          <input
            type="text"
            aria-label="Difficulty"
            value={metadata.difficulty}
            disabled={editingLocked}
            onChange={(event) =>
              onMetadataChange({ ...metadata, difficulty: event.currentTarget.value })
            }
          />
        </label>

        <label className="rv2-popover-field">
          <span>Target band</span>
          <input
            type="text"
            aria-label="Target band"
            value={metadata.targetBand}
            disabled={editingLocked}
            onChange={(event) =>
              onMetadataChange({ ...metadata, targetBand: event.currentTarget.value })
            }
          />
        </label>
      </div>

      <label className="rv2-popover-field">
        <span>Material kind</span>
        <select
          aria-label="Material kind"
          value={metadata.materialKind}
          disabled={editingLocked}
          onChange={(event) =>
            onMetadataChange({
              ...metadata,
              materialKind: event.currentTarget.value as ReadingV2MaterialKind,
            })
          }
        >
          <option value="full-test">Full test</option>
          <option value="reading-passage">Reading passage</option>
          <option value="task-group-material">Task-group material</option>
          <option value="extracted-task-group-material">Extracted task-group material</option>
        </select>
      </label>

      <label className="rv2-popover-field">
        <span>Description</span>
        <textarea
          rows={2}
          aria-label="Description"
          value={metadata.description}
          disabled={editingLocked}
          onChange={(event) =>
            onMetadataChange({ ...metadata, description: event.currentTarget.value })
          }
        />
      </label>

      <label className="rv2-popover-field">
        <span>Tags or topics</span>
        <input
          type="text"
          aria-label="Tags or topics"
          placeholder="academic, environment, history"
          value={tagsText}
          disabled={editingLocked}
          onChange={(event) => {
            const nextValue = event.currentTarget.value;
            setTagsText(nextValue);
            commitTagsValue(nextValue);
          }}
          onBlur={() => commitTagsValue(tagsText)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitTagsValue(tagsText);
            }
          }}
        />
      </label>
    </div>
  );
}

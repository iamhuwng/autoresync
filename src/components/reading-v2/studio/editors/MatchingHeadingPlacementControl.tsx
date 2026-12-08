import type {
  ReadingV2AnchorId,
  ReadingV2Interaction,
  ReadingV2StimulusId,
  ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import {
  reconcileMatchingHeadingsInlineAnchors,
  serializeMatchingHeadingsLayout,
  type ReadingV2LabelledParagraphOption,
  type ReadingV2MatchingHeadingsDisplayMode,
} from '../../../../services/reading-v2/readingV2MatchingHeadingsLayout';

export const withInteractionPrimaryAnchor = (
  interaction: ReadingV2Interaction,
  anchorId: ReadingV2AnchorId | undefined,
): ReadingV2Interaction => {
  if (anchorId) {
    return { ...interaction, primaryAnchorId: anchorId };
  }
  const { primaryAnchorId: _removed, ...rest } = interaction;
  return rest;
};

export const ensureTaskGroupAnchorScopeIncludes = (
  taskGroup: ReadingV2TaskGroup,
  passageStimulusId: ReadingV2StimulusId | undefined,
  anchorIds: readonly ReadingV2AnchorId[],
): ReadingV2TaskGroup | null => {
  if (!passageStimulusId || anchorIds.length === 0) {
    return null;
  }
  let changed = false;
  const nextRefs = taskGroup.stimulusRefs.map((ref) => {
    if (ref.stimulusId !== passageStimulusId || !ref.anchorIds) {
      return ref;
    }
    const missing = anchorIds.filter((id) => !ref.anchorIds!.includes(id));
    if (missing.length === 0) {
      return ref;
    }
    changed = true;
    return { ...ref, anchorIds: [...ref.anchorIds, ...missing] };
  });
  return changed ? { ...taskGroup, stimulusRefs: nextRefs } : null;
};

export const applyInlineParagraphSelection = (input: {
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interaction: ReadingV2Interaction;
  readonly passageStimulusId?: ReadingV2StimulusId;
  readonly anchorId: ReadingV2AnchorId | undefined;
  readonly onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
}): void => {
  if (input.anchorId) {
    const updatedGroup = ensureTaskGroupAnchorScopeIncludes(
      input.taskGroup,
      input.passageStimulusId,
      [input.anchorId],
    );
    if (updatedGroup) {
      input.onTaskGroupChange(updatedGroup);
    }
  }
  input.onInteractionChange(withInteractionPrimaryAnchor(input.interaction, input.anchorId));
};

export const applyMatchingHeadingsDisplayMode = (input: {
  readonly taskGroup: ReadingV2TaskGroup;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly passageStimulusId?: ReadingV2StimulusId;
  readonly availableParagraphs: readonly ReadingV2LabelledParagraphOption[];
  readonly nextMode: ReadingV2MatchingHeadingsDisplayMode;
  readonly onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
}): void => {
  const baseGroup: ReadingV2TaskGroup = {
    ...input.taskGroup,
    layoutHint: serializeMatchingHeadingsLayout(input.nextMode),
  };
  if (input.nextMode !== 'passage-inline') {
    input.onTaskGroupChange(baseGroup);
    return;
  }
  const reconciled = reconcileMatchingHeadingsInlineAnchors(
    input.interactions,
    input.availableParagraphs,
  );
  const keptAnchors = Array.from(reconciled.values()).filter(
    (anchorId): anchorId is ReadingV2AnchorId => Boolean(anchorId),
  );
  const scopedGroup = ensureTaskGroupAnchorScopeIncludes(baseGroup, input.passageStimulusId, keptAnchors) ?? baseGroup;
  input.onTaskGroupChange(scopedGroup);
  input.interactions.forEach((interaction) => {
    const nextAnchorId = reconciled.get(interaction.interactionId);
    if ((interaction.primaryAnchorId?.trim() || undefined) !== nextAnchorId) {
      input.onInteractionChange(
        withInteractionPrimaryAnchor(
          interaction,
          nextAnchorId ? (nextAnchorId as ReadingV2AnchorId) : undefined,
        ),
      );
    }
  });
};

export interface MatchingHeadingPlacementControlProps {
  readonly displayMode: ReadingV2MatchingHeadingsDisplayMode;
  readonly availableParagraphs: readonly ReadingV2LabelledParagraphOption[];
  readonly linkedCount: number;
  readonly totalCount: number;
  readonly editingLocked: boolean;
  readonly onChangeDisplayMode: (nextMode: ReadingV2MatchingHeadingsDisplayMode) => void;
}

export function MatchingHeadingPlacementControl({
  displayMode,
  availableParagraphs,
  linkedCount,
  totalCount,
  editingLocked,
  onChangeDisplayMode,
}: MatchingHeadingPlacementControlProps) {
  return (
    <div className="rv2-ed-root" data-testid="matching-headings-placement-control">
      <div className="rv2-ed-row" aria-label="Heading display placement">
        <span className="rv2-ed-field" style={{ flex: '0 0 auto' }}>Heading placement</span>
        <div className="rv2-ed-seg-group" role="group" aria-label="Matching headings placement">
          <button
            type="button"
            className="rv2-ed-seg-btn"
            data-selected={displayMode === 'right-pane' ? 'true' : 'false'}
            aria-pressed={displayMode === 'right-pane'}
            disabled={editingLocked}
            onClick={() => onChangeDisplayMode('right-pane')}
          >
            Right pane (default)
          </button>
          <button
            type="button"
            className="rv2-ed-seg-btn"
            data-selected={displayMode === 'passage-inline' ? 'true' : 'false'}
            aria-pressed={displayMode === 'passage-inline'}
            disabled={editingLocked}
            onClick={() => onChangeDisplayMode('passage-inline')}
          >
            Inline above passage paragraphs
          </button>
        </div>
      </div>

      {displayMode === 'passage-inline' ? (
        <div className="rv2-ed-row" role="status">
          {availableParagraphs.length === 0 ? (
            <span className="rv2-ed-badge" data-tone="warn">
              No labelled paragraphs found in this passage. Add paragraph labels (A, B, C...) to link inline headings.
            </span>
          ) : (
            <span className="rv2-ed-badge" data-tone={linkedCount === totalCount && totalCount > 0 ? undefined : 'warn'}>
              {linkedCount}/{totalCount} questions linked to labelled paragraphs
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}

export type InlineParagraphLinkStatus = 'valid' | 'missing' | 'duplicate';

export const getInlineParagraphLinkStatus = (
  interaction: ReadingV2Interaction,
  interactions: readonly ReadingV2Interaction[],
  availableParagraphs: readonly ReadingV2LabelledParagraphOption[],
): InlineParagraphLinkStatus => {
  const anchorId = interaction.primaryAnchorId?.trim();
  if (!anchorId || !availableParagraphs.some((paragraph) => paragraph.anchorId === anchorId)) {
    return 'missing';
  }

  const duplicate = interactions.some(
    (candidate) =>
      candidate.interactionId !== interaction.interactionId
      && candidate.primaryAnchorId?.trim() === anchorId,
  );
  return duplicate ? 'duplicate' : 'valid';
};

export interface MatchingHeadingParagraphPickerProps {
  readonly interaction: ReadingV2Interaction;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly qNum: number;
  readonly availableParagraphs: readonly ReadingV2LabelledParagraphOption[];
  readonly editingLocked: boolean;
  readonly onSelectParagraph: (anchorId: ReadingV2AnchorId | undefined) => void;
}

export function MatchingHeadingParagraphPicker({
  interaction,
  interactions,
  qNum,
  availableParagraphs,
  editingLocked,
  onSelectParagraph,
}: MatchingHeadingParagraphPickerProps) {
  const status = getInlineParagraphLinkStatus(interaction, interactions, availableParagraphs);
  const currentAnchorId = interaction.primaryAnchorId?.trim() ?? '';
  const selectedValue = availableParagraphs.some((paragraph) => paragraph.anchorId === currentAnchorId)
    ? currentAnchorId
    : '';

  return (
    <label className="rv2-ed-field">
      Paragraph link
      <select
        aria-label={`Paragraph link for Question ${qNum}`}
        data-testid={`matching-heading-paragraph-link-${qNum}`}
        data-answer-state={status === 'valid' ? 'complete' : 'missing'}
        disabled={editingLocked}
        value={selectedValue}
        onChange={(event) => {
          const nextValue = event.currentTarget.value.trim();
          onSelectParagraph(nextValue ? (nextValue as ReadingV2AnchorId) : undefined);
        }}
      >
        <option value="">Choose labelled paragraph</option>
        {availableParagraphs.map((paragraph) => {
          const usedElsewhere = interactions.some(
            (candidate) =>
              candidate.interactionId !== interaction.interactionId
              && candidate.primaryAnchorId?.trim() === paragraph.anchorId,
          );
          return (
            <option key={paragraph.anchorId} value={paragraph.anchorId} disabled={usedElsewhere}>
              Paragraph {paragraph.label}{paragraph.textPreview ? ` — ${paragraph.textPreview}` : ''}
            </option>
          );
        })}
      </select>
    </label>
  );
}

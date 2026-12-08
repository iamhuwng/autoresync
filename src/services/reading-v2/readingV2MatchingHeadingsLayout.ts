import type {
  ReadingV2Document,
  ReadingV2StimulusContent,
  ReadingV2TaskGroup,
} from '../../types/readingV2.types';
import type {
  ReadingV2ProjectedStimulus,
  ReadingV2ProjectedTaskGroup,
} from './readingV2Projection.service';

export type ReadingV2MatchingHeadingsDisplayMode = 'right-pane' | 'passage-inline';

export interface ReadingV2MatchingHeadingsLayout {
  readonly kind: 'matching-headings-layout';
  readonly display: ReadingV2MatchingHeadingsDisplayMode;
}

export interface ReadingV2LabelledParagraphOption {
  readonly anchorId: string;
  readonly label: string;
  readonly rawLabel: string;
  readonly textPreview: string;
  readonly paragraphIndex: number;
}

export type ReadingV2MatchingHeadingsInlineIssueReason =
  | 'missing-passage-stimulus'
  | 'empty-interactions'
  | 'duplicate-interaction'
  | 'inconsistent-option-bank'
  | 'missing-anchor'
  | 'anchor-not-in-passage'
  | 'duplicate-passage-anchor'
  | 'unlabelled-paragraph'
  | 'duplicate-anchor';

export interface ReadingV2MatchingHeadingsInlineIssue {
  readonly reason: ReadingV2MatchingHeadingsInlineIssueReason;
  readonly interactionId?: string;
  readonly anchorId?: string;
  readonly message: string;
}

export interface ReadingV2MatchingHeadingsInlineResolution {
  readonly requestedDisplay: ReadingV2MatchingHeadingsDisplayMode;
  readonly effectiveDisplay: ReadingV2MatchingHeadingsDisplayMode;
  readonly isInlineActive: boolean;
  readonly passageStimulusId?: string;
  readonly availableParagraphs: readonly ReadingV2LabelledParagraphOption[];
  readonly anchorToInteractionId: ReadonlyMap<string, string>;
  readonly interactionToAnchorId: ReadonlyMap<string, string>;
  readonly issues: readonly ReadingV2MatchingHeadingsInlineIssue[];
}

export interface ResolveMatchingHeadingsInlineInput {
  readonly officialTaskType: string;
  readonly layoutHint?: string;
  readonly interactions: readonly {
    readonly interactionId: string;
    readonly primaryAnchorId?: string;
    readonly responseShapeKind?: string;
    readonly optionSetId?: string;
  }[];
  readonly optionSets?: readonly {
    readonly optionSetId: string;
    readonly options: readonly unknown[];
  }[];
  readonly passageStimulus?: {
    readonly stimulusId: string;
    readonly content: ReadingV2StimulusContent;
  };
}

const DEFAULT_LAYOUT: ReadingV2MatchingHeadingsLayout = {
  kind: 'matching-headings-layout',
  display: 'right-pane',
};

export const getMatchingHeadingsParagraphLabel = (label: string | undefined): string | null => {
  const trimmed = label?.trim();
  if (!trimmed) {
    return null;
  }

  const letterMatch = trimmed.match(/^(?:paragraph\s*)?([a-z])$/i);
  if (letterMatch?.[1]) {
    return letterMatch[1].toUpperCase();
  }

  const numericMatch = trimmed.match(/^(?:paragraph\s*)?\d+$/i);
  if (numericMatch) {
    return null;
  }

  return trimmed;
};

export const parseMatchingHeadingsLayout = (
  layoutHint: unknown,
): ReadingV2MatchingHeadingsLayout => {
  if (typeof layoutHint !== 'string' || !layoutHint.trim()) {
    return DEFAULT_LAYOUT;
  }

  try {
    const parsed = JSON.parse(layoutHint) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const keys = Object.keys(parsed);
      const hasOnlySupportedKeys = keys.length === 2
        && keys.every((key) => key === 'kind' || key === 'display');
      if (hasOnlySupportedKeys && parsed.kind === 'matching-headings-layout') {
        if (parsed.display === 'passage-inline') {
          return { kind: 'matching-headings-layout', display: 'passage-inline' };
        }
        if (parsed.display === 'right-pane') {
          return DEFAULT_LAYOUT;
        }
      }
    }
  } catch {
    // Unrecognized or malformed layout hints always fall back safely to right-pane.
  }

  return DEFAULT_LAYOUT;
};

export const serializeMatchingHeadingsLayout = (
  display: ReadingV2MatchingHeadingsDisplayMode,
): string => JSON.stringify({
  kind: 'matching-headings-layout',
  display: display === 'passage-inline' ? 'passage-inline' : 'right-pane',
});

const buildTextPreview = (text: string): string => {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 64) {
    return normalized;
  }
  return `${normalized.slice(0, 61)}...`;
};

export const extractPassageLabelledParagraphs = (
  passageStimulus?: {
    readonly stimulusId: string;
    readonly content: ReadingV2StimulusContent;
  },
): readonly ReadingV2LabelledParagraphOption[] => {
  if (!passageStimulus || passageStimulus.content.kind !== 'passage-content') {
    return [];
  }

  const anchorCounts = new Map<string, number>();
  passageStimulus.content.paragraphs.forEach((paragraph) => {
    const anchorId = paragraph.anchorId?.trim();
    if (anchorId) {
      anchorCounts.set(anchorId, (anchorCounts.get(anchorId) ?? 0) + 1);
    }
  });

  const options: ReadingV2LabelledParagraphOption[] = [];
  passageStimulus.content.paragraphs.forEach((paragraph, paragraphIndex) => {
    const anchorId = paragraph.anchorId?.trim();
    const visibleLabel = getMatchingHeadingsParagraphLabel(paragraph.label);
    if (!anchorId || !visibleLabel || (anchorCounts.get(anchorId) ?? 0) > 1) {
      return;
    }

    options.push({
      anchorId,
      label: visibleLabel,
      rawLabel: paragraph.label?.trim() ?? visibleLabel,
      textPreview: buildTextPreview(paragraph.text),
      paragraphIndex,
    });
  });

  return options;
};

export const resolveMatchingHeadingsInlineLayout = (
  input: ResolveMatchingHeadingsInlineInput,
): ReadingV2MatchingHeadingsInlineResolution => {
  const availableParagraphs = extractPassageLabelledParagraphs(input.passageStimulus);
  const passageStimulusId = input.passageStimulus?.content.kind === 'passage-content'
    ? input.passageStimulus.stimulusId
    : undefined;

  if (input.officialTaskType !== 'matching-headings') {
    return {
      requestedDisplay: 'right-pane',
      effectiveDisplay: 'right-pane',
      isInlineActive: false,
      passageStimulusId,
      availableParagraphs,
      anchorToInteractionId: new Map(),
      interactionToAnchorId: new Map(),
      issues: [],
    };
  }

  const parsed = parseMatchingHeadingsLayout(input.layoutHint);
  if (parsed.display !== 'passage-inline') {
    return {
      requestedDisplay: 'right-pane',
      effectiveDisplay: 'right-pane',
      isInlineActive: false,
      passageStimulusId,
      availableParagraphs,
      anchorToInteractionId: new Map(),
      interactionToAnchorId: new Map(),
      issues: [],
    };
  }

  const issues: ReadingV2MatchingHeadingsInlineIssue[] = [];
  const passageContent = input.passageStimulus?.content.kind === 'passage-content'
    ? input.passageStimulus.content
    : undefined;

  if (!passageContent || passageContent.paragraphs.length === 0) {
    issues.push({
      reason: 'missing-passage-stimulus',
      message: 'Inline Matching Headings requires a passage stimulus with labelled paragraphs.',
    });
  }

  if (input.interactions.length === 0) {
    issues.push({
      reason: 'empty-interactions',
      message: 'Inline Matching Headings requires at least one question linked to a passage paragraph.',
    });
  }

  const paragraphByAnchorId = new Map<string, { readonly label: string | null }>();
  const duplicatePassageAnchors = new Set<string>();
  if (passageContent) {
    passageContent.paragraphs.forEach((paragraph) => {
      const anchorId = paragraph.anchorId?.trim();
      if (!anchorId) {
        return;
      }
      if (paragraphByAnchorId.has(anchorId)) {
        duplicatePassageAnchors.add(anchorId);
      } else {
        paragraphByAnchorId.set(anchorId, {
          label: getMatchingHeadingsParagraphLabel(paragraph.label),
        });
      }
    });
  }

  const anchorToInteractionId = new Map<string, string>();
  const interactionToAnchorId = new Map<string, string>();
  const seenInteractionIds = new Set<string>();
  const checkMatchingBank = input.interactions.some((interaction) => interaction.responseShapeKind !== undefined);
  let sharedOptionSetId: string | undefined;
  const optionSetById = input.optionSets
    ? new Map(input.optionSets.map((set) => [set.optionSetId, set]))
    : null;

  input.interactions.forEach((interaction) => {
    if (seenInteractionIds.has(interaction.interactionId)) {
      issues.push({
        reason: 'duplicate-interaction',
        interactionId: interaction.interactionId,
        message: `Interaction ${interaction.interactionId} appears more than once in this inline Matching Headings group.`,
      });
      return;
    }
    seenInteractionIds.add(interaction.interactionId);

    if (checkMatchingBank) {
      const optionSetId = interaction.optionSetId?.trim();
      const matchingBank = optionSetId && optionSetById ? optionSetById.get(optionSetId) : undefined;
      const bankMissing = Boolean(optionSetById && (!matchingBank || matchingBank.options.length === 0));
      if (interaction.responseShapeKind !== 'matching' || !optionSetId || bankMissing) {
        issues.push({
          reason: 'inconsistent-option-bank',
          interactionId: interaction.interactionId,
          message: `Interaction ${interaction.interactionId} must use a matching heading bank for inline Matching Headings.`,
        });
      } else if (!sharedOptionSetId) {
        sharedOptionSetId = optionSetId;
      } else if (sharedOptionSetId !== optionSetId) {
        issues.push({
          reason: 'inconsistent-option-bank',
          interactionId: interaction.interactionId,
          message: `Interaction ${interaction.interactionId} uses a different heading bank (${optionSetId}) than the rest of this inline Matching Headings group (${sharedOptionSetId}).`,
        });
      }
    }

    const anchorId = interaction.primaryAnchorId?.trim();
    if (!anchorId) {
      issues.push({
        reason: 'missing-anchor',
        interactionId: interaction.interactionId,
        message: `Interaction ${interaction.interactionId} must be linked to a labelled passage paragraph for inline Matching Headings.`,
      });
      return;
    }

    if (passageContent) {
      if (duplicatePassageAnchors.has(anchorId)) {
        issues.push({
          reason: 'duplicate-passage-anchor',
          interactionId: interaction.interactionId,
          anchorId,
          message: `Interaction ${interaction.interactionId} references a duplicate paragraph anchor (${anchorId}) in this passage.`,
        });
        return;
      }

      const targetParagraph = paragraphByAnchorId.get(anchorId);
      if (!targetParagraph) {
        issues.push({
          reason: 'anchor-not-in-passage',
          interactionId: interaction.interactionId,
          anchorId,
          message: `Interaction ${interaction.interactionId} is not linked to a paragraph in this passage.`,
        });
        return;
      }

      if (!targetParagraph.label) {
        issues.push({
          reason: 'unlabelled-paragraph',
          interactionId: interaction.interactionId,
          anchorId,
          message: `Interaction ${interaction.interactionId} is linked to an unlabelled paragraph. Add a visible paragraph label (such as A, B, C) or choose a labelled paragraph.`,
        });
        return;
      }
    }

    if (anchorToInteractionId.has(anchorId)) {
      issues.push({
        reason: 'duplicate-anchor',
        interactionId: interaction.interactionId,
        anchorId,
        message: `Interaction ${interaction.interactionId} shares a paragraph link with another question in this inline Matching Headings group.`,
      });
      return;
    }

    anchorToInteractionId.set(anchorId, interaction.interactionId);
    interactionToAnchorId.set(interaction.interactionId, anchorId);
  });

  const isInlineActive = issues.length === 0;
  return {
    requestedDisplay: 'passage-inline',
    effectiveDisplay: isInlineActive ? 'passage-inline' : 'right-pane',
    isInlineActive,
    passageStimulusId,
    availableParagraphs,
    anchorToInteractionId: isInlineActive ? anchorToInteractionId : new Map(),
    interactionToAnchorId: isInlineActive ? interactionToAnchorId : new Map(),
    issues,
  };
};

export const findDocumentSectionPassageStimulus = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
) => {
  const section = document.sections[taskGroup.sectionId];
  const sectionStimuli = (section?.stimulusIds ?? [])
    .map((stimulusId) => document.stimuli[stimulusId])
    .filter((stimulus): stimulus is NonNullable<typeof stimulus> => Boolean(stimulus));

  const sectionPassage = sectionStimuli.find((stimulus) => stimulus.content.kind === 'passage-content');
  if (sectionPassage) {
    return sectionPassage;
  }

  return taskGroup.stimulusRefs
    .map((ref) => document.stimuli[ref.stimulusId])
    .find((stimulus) => stimulus?.content.kind === 'passage-content');
};

export const resolveDocumentMatchingHeadingsInlineLayout = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): ReadingV2MatchingHeadingsInlineResolution => {
  const passageStimulus = findDocumentSectionPassageStimulus(document, taskGroup);
  const interactions = taskGroup.interactionIds
    .map((interactionId) => document.interactions[interactionId])
    .filter((interaction): interaction is NonNullable<typeof interaction> => Boolean(interaction))
    .map((interaction) => ({
      interactionId: interaction.interactionId,
      primaryAnchorId: interaction.primaryAnchorId,
      responseShapeKind: interaction.responseShape.kind,
      optionSetId: interaction.responseShape.kind === 'matching' ? interaction.responseShape.optionSetId : undefined,
    }));

  return resolveMatchingHeadingsInlineLayout({
    officialTaskType: taskGroup.officialTaskType,
    layoutHint: taskGroup.layoutHint,
    interactions,
    optionSets: Object.values(document.optionSets),
    passageStimulus,
  });
};

export const findProjectedSectionPassageStimulus = (
  section: { readonly stimulusIds: readonly string[] } | undefined,
  stimuli: readonly ReadingV2ProjectedStimulus[],
  taskGroup: ReadingV2ProjectedTaskGroup,
): ReadingV2ProjectedStimulus | undefined => {
  if (section) {
    const sectionPassage = section.stimulusIds
      .map((stimulusId) => stimuli.find((stimulus) => stimulus.stimulusId === stimulusId))
      .find((stimulus) => stimulus?.content.kind === 'passage-content');
    if (sectionPassage) {
      return sectionPassage;
    }
  }

  return taskGroup.stimulusRefs
    .map((ref) => stimuli.find((stimulus) => stimulus.stimulusId === ref.stimulusId))
    .find((stimulus) => stimulus?.content.kind === 'passage-content');
};

export const resolveProjectedMatchingHeadingsInlineLayout = (
  section: { readonly stimulusIds: readonly string[] } | undefined,
  stimuli: readonly ReadingV2ProjectedStimulus[],
  taskGroup: ReadingV2ProjectedTaskGroup,
  optionSets?: readonly { readonly optionSetId: string; readonly options: readonly unknown[] }[],
): ReadingV2MatchingHeadingsInlineResolution =>
  resolveMatchingHeadingsInlineLayout({
    officialTaskType: taskGroup.officialTaskType,
    layoutHint: taskGroup.layoutHint,
    interactions: taskGroup.interactions.map((interaction) => ({
      interactionId: interaction.interactionId,
      primaryAnchorId: interaction.primaryAnchorId,
      responseShapeKind: interaction.responseShape.kind,
      optionSetId: interaction.responseShape.kind === 'matching' ? interaction.responseShape.optionSetId : undefined,
    })),
    ...(optionSets ? { optionSets } : {}),
    passageStimulus: findProjectedSectionPassageStimulus(section, stimuli, taskGroup),
  });

/**
 * Extracts an explicit paragraph label mentioned in a matching-headings prompt
 * (e.g. "Paragraph B", "Section C", or standalone "A").
 */
export const extractPromptParagraphLabel = (promptText: string | undefined): string | null => {
  const trimmed = promptText?.trim();
  if (!trimmed) {
    return null;
  }

  const explicitMatch = trimmed.match(/\b(?:paragraph|section)\s+([a-z])\b/i);
  if (explicitMatch?.[1]) {
    return explicitMatch[1].toUpperCase();
  }

  const standaloneLetter = trimmed.match(/^([a-z])$/i);
  if (standaloneLetter?.[1]) {
    return standaloneLetter[1].toUpperCase();
  }

  return null;
};

/**
 * Reconciles interaction `primaryAnchorId`s when switching a matching-headings group
 * from `right-pane` to `passage-inline`.
 * Never silently trusts legacy positional cycling: keeps an existing `primaryAnchorId`
 * ONLY when it uniquely references a labelled paragraph in this passage AND matches
 * the prompt's explicit paragraph label (if one is present). Otherwise clears it so
 * the teacher explicitly confirms each paragraph link before publishing.
 */
export const reconcileMatchingHeadingsInlineAnchors = <
  T extends { readonly interactionId: string; readonly primaryAnchorId?: string; readonly promptText?: string },
>(
  interactions: readonly T[],
  availableParagraphs: readonly ReadingV2LabelledParagraphOption[],
): ReadonlyMap<string, string | undefined> => {
  const paragraphByAnchorId = new Map(
    availableParagraphs.map((paragraph) => [paragraph.anchorId, paragraph]),
  );
  const claimedAnchorIds = new Set<string>();
  const resolved = new Map<string, string | undefined>();

  for (const interaction of interactions) {
    const existingAnchorId = interaction.primaryAnchorId?.trim();
    if (!existingAnchorId) {
      resolved.set(interaction.interactionId, undefined);
      continue;
    }

    const paragraph = paragraphByAnchorId.get(existingAnchorId);
    if (!paragraph || claimedAnchorIds.has(existingAnchorId)) {
      resolved.set(interaction.interactionId, undefined);
      continue;
    }

    const promptLabel = extractPromptParagraphLabel(interaction.promptText);
    if (!promptLabel || promptLabel !== paragraph.label.toUpperCase()) {
      resolved.set(interaction.interactionId, undefined);
      continue;
    }

    claimedAnchorIds.add(existingAnchorId);
    resolved.set(interaction.interactionId, existingAnchorId);
  }

  return resolved;
};

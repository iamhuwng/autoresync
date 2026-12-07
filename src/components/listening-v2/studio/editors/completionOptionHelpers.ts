import type {
  ListeningV2Document,
  ListeningV2FlowchartCompletionListGroup,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2SummaryCompletionListGroup,
} from '../../../../types/listeningV2.types';
import type { DerivedListeningV2Numbering } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  findOptionReuseConflicts,
  type OptionReuseEntry,
} from '../../../../services/listening-v2/listeningV2OptionReuse';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import { hasCanonicalRichMarkup, removeRichTemplateBlanks } from '../../../../services/listening-v2/listeningV2RichText';
import {
  collectGroupTemplates,
  type BlankPillInfo,
  type BlankPillTone,
  type GroupKeyAuditRow,
} from '../primitives';

export type ListeningV2OptionListCompletionGroup =
  | ListeningV2FlowchartCompletionListGroup
  | ListeningV2SummaryCompletionListGroup;

/**
 * Strips all `{{interactionId}}` tokens from a template string while preserving
 * ordinary leading/trailing whitespace (safe for controlled live text inputs).
 */
export function stripTemplateTokensPreservingWhitespace(template: string): string {
  return removeRichTemplateBlanks(template);
}

/**
 * Strips all `{{interactionId}}` tokens from a template string and normalizes
 * collapsed horizontal whitespace (for structural conversions like bullet → heading).
 */
export function stripTemplateTokens(template: string): string {
  if (hasCanonicalRichMarkup(template)) return removeRichTemplateBlanks(template, undefined, true);
  return stripTemplateTokensPreservingWhitespace(template)
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Creates a default option-list interaction with empty `acceptedAnswers`
 * (never silently defaulting to `'A'`).
 */
export function createOptionListInteraction(
  interactionId: string,
  taskGroupId: string,
  partId: string,
  optionSetId: string,
): ListeningV2Interaction {
  return {
    interactionId,
    taskGroupId,
    partId,
    optionSetId,
    scoringRule: {
      acceptedAnswers: [],
    },
  };
}

/**
 * Builds `OptionReuseEntry[]` for all group-owned interactions in an option-list group.
 */
export function buildOptionReuseEntries(
  doc: ListeningV2Document,
  group: ListeningV2OptionListCompletionGroup,
): OptionReuseEntry[] {
  const entries: OptionReuseEntry[] = [];
  for (const interactionId of group.interactionIds) {
    const interaction = doc.interactions[interactionId];
    if (!interaction || interaction.taskGroupId !== group.taskGroupId) continue;
    entries.push({
      id: interactionId,
      acceptedLabels: interaction.scoringRule.acceptedAnswers ?? [],
    });
  }
  return entries;
}

/**
 * Builds the `BlankPillContext` lookup map for all option-list interactions in `group`.
 */
export function buildOptionListBlankPills(
  doc: ListeningV2Document,
  group: ListeningV2OptionListCompletionGroup,
  optionSet: ListeningV2OptionSet | undefined,
  numbering: DerivedListeningV2Numbering,
  selectedInteractionId?: string | null,
): Record<string, BlankPillInfo> {
  const pills: Record<string, BlankPillInfo> = {};
  const validLabels = new Set(
    (optionSet?.items ?? [])
      .map((item) => item.label.trim().toUpperCase())
      .filter(Boolean),
  );
  const reuseConflict = !group.allowReuse
    ? findOptionReuseConflicts(buildOptionReuseEntries(doc, group))
    : null;

  for (const interactionId of group.interactionIds) {
    const interaction = doc.interactions[interactionId];
    if (!interaction || interaction.taskGroupId !== group.taskGroupId) continue;

    const normalized = Array.from(
      new Set(
        (interaction.scoringRule.acceptedAnswers ?? [])
          .map((ans) => ans.trim().toUpperCase())
          .filter(Boolean),
      ),
    );
    const unknownLabels =
      validLabels.size > 0
        ? normalized.filter((label) => !validLabels.has(label))
        : [];
    const validSelected =
      validLabels.size > 0
        ? normalized.filter((label) => validLabels.has(label))
        : normalized;

    let tone: BlankPillTone = 'ok';
    let toneTooltip: string | undefined;
    if (normalized.length === 0) {
      tone = 'missing-key';
      toneTooltip = 'No option selected';
    } else if (unknownLabels.length > 0) {
      tone = 'missing-key';
      toneTooltip = `Unknown option ${unknownLabels.join(', ')} — select a valid option`;
    } else if (
      reuseConflict?.hasConflict &&
      reuseConflict.conflictingIds.includes(interactionId)
    ) {
      tone = 'reuse-conflict';
      toneTooltip = `Option ${reuseConflict.conflictingLabels.join(', ')} reused while reuse is off`;
    }

    const answerPreview =
      validSelected.length > 0 ? validSelected.join(' / ') : normalized.join(' / ');
    const questionLabel = numbering.byInteractionId[interactionId]?.displayRange ?? '?';

    pills[interactionId] = {
      interactionId,
      questionLabel,
      answerPreview,
      synonymCount: 0,
      caseSensitive: false,
      tone,
      toneTooltip,
      isSelected: selectedInteractionId === interactionId,
    };
  }

  for (const tpl of collectGroupTemplates(group) ?? []) {
    for (const id of extractTemplateInteractionIds(tpl)) {
      if (!(id in pills)) {
        pills[id] = {
          interactionId: id,
          questionLabel: '?',
          answerPreview: '',
          tone: 'missing-key',
          toneTooltip: 'Unregistered blank placeholder — edit or remove to repair',
          isSelected: selectedInteractionId === id,
        };
      }
    }
  }

  return pills;
}

/**
 * Builds `GroupKeyAuditRow[]` sorted in ascending question order for option-list groups.
 */
export function buildOptionListAuditRows(
  doc: ListeningV2Document,
  group: ListeningV2OptionListCompletionGroup,
  optionSet: ListeningV2OptionSet | undefined,
  numbering: DerivedListeningV2Numbering,
  contextByInteractionId: Readonly<Record<string, string>>,
): GroupKeyAuditRow[] {
  const pills = buildOptionListBlankPills(doc, group, optionSet, numbering);

  return group.interactionIds
    .map((interactionId, idx): GroupKeyAuditRow => {
      const numInfo = numbering.byInteractionId[interactionId];
      const pill = pills[interactionId];
      const interaction = doc.interactions[interactionId];
      const normalized = Array.from(
        new Set(
          (interaction?.scoringRule.acceptedAnswers ?? [])
            .map((ans) => ans.trim().toUpperCase())
            .filter(Boolean),
        ),
      );

      return {
        interactionId,
        questionLabel: numInfo?.displayRange ?? String(idx + 1),
        sortOrder: numInfo?.numbers[0] ?? idx + 1,
        contextLabel: contextByInteractionId[interactionId] ?? '',
        answerText: normalized.join(' / '),
        status: pill?.tone ?? 'missing-key',
        statusDetail: pill?.toneTooltip,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export type ParsedOptionAuditInput =
  | { readonly ok: true; readonly labels: readonly string[] }
  | { readonly ok: false; readonly invalidLabels: readonly string[] };

/**
 * Parses and validates uppercase option letters entered in `GroupKeysAuditTable`.
 */
export function parseOptionListAuditInput(
  rawInput: string,
  optionSet: ListeningV2OptionSet | undefined,
): ParsedOptionAuditInput {
  const trimmed = rawInput.trim();
  if (!trimmed) return { ok: true, labels: [] };

  const tokens = Array.from(
    new Set(
      trimmed
        .split(/[,/\s]+/)
        .map((part) => part.trim().toUpperCase())
        .filter(Boolean),
    ),
  );
  const validLabels = new Set(
    (optionSet?.items ?? [])
      .map((item) => item.label.trim().toUpperCase())
      .filter(Boolean),
  );
  const invalidLabels = tokens.filter((label) => !validLabels.has(label));
  if (invalidLabels.length > 0) {
    return { ok: false, invalidLabels };
  }
  return { ok: true, labels: tokens };
}

/**
 * Purely updates an option-list interaction's accepted labels if owned by `taskGroupId`.
 */
export function patchOptionInteractionAnswers(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
  nextLabels: readonly string[],
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  const target = doc.interactions[interactionId];
  if (
    !group ||
    !target ||
    target.taskGroupId !== taskGroupId ||
    !group.interactionIds.includes(interactionId)
  ) {
    return doc;
  }
  const existing = target.scoringRule.acceptedAnswers ?? [];
  if (
    existing.length === nextLabels.length &&
    existing.every((label, idx) => label === nextLabels[idx])
  ) {
    return doc;
  }
  return {
    ...doc,
    interactions: {
      ...doc.interactions,
      [interactionId]: {
        ...target,
        scoringRule: { ...target.scoringRule, acceptedAnswers: [...nextLabels] },
      },
    },
  };
}

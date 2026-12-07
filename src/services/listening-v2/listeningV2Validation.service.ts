import {
  isTextEntryTaskGroup,
  type ListeningV2Document,
  type ListeningV2OptionSet,
  type ListeningV2PartAudio,
  type ListeningV2PartNumber,
  type ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../types/listeningV2Taxonomy';
import { deriveListeningV2Numbers, getInteractionSlotCount } from './listeningV2Numbering.service';
import { isGenericListeningPartTitle } from './listeningV2PartPackages.service';
import {
  expandOptionalParentheticals,
  extractTemplateInteractionIds,
  satisfiesListeningWordLimit,
} from './listeningV2TextNormalization';
import { validateListeningV2GroupAdvisories } from './listeningV2AdvisoryValidation';
import { findOptionReuseConflicts } from './listeningV2OptionReuse';
import { validateListeningV2TableGeometry } from './listeningV2TableValidation';
import type {
  ListeningV2IssueCode,
  ListeningV2IssueSeverity,
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
  ValidateListeningV2Options,
} from './listeningV2Validation.types';

export type {
  ListeningV2IssueCode,
  ListeningV2IssueSeverity,
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
  ValidateListeningV2Options,
};

const RADIO_MATRIX_MAX_RECOMMENDED_LABEL_LENGTH = 40;

function hasPartAudio(audio: ListeningV2PartAudio | undefined): boolean {
  if (!audio) return false;
  return Boolean(
    audio.audioUrl.trim()
    || audio.assetId?.trim()
    || audio.externalAudio?.assetId?.trim(),
  );
}

function collectGroupTemplates(group: ListeningV2TaskGroup): string[] {
  switch (group.taskType) {
    case 'form-completion':
      return group.rows.flatMap((row) => [row.label, row.template]);
    case 'note-completion':
      return group.blocks.map((block) => block.template);
    case 'table-completion':
      return group.rows.flatMap((row) => row.map((cell) => cell.template));
    case 'sentence-completion':
      return group.items.map((item) => item.template);
    case 'summary-completion-text':
    case 'summary-completion-list':
      return [...group.paragraphs];
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return group.steps.map((step) => step.template);
    default:
      return [];
  }
}

function isTemplateGroup(group: ListeningV2TaskGroup): boolean {
  return (
    group.taskType === 'form-completion'
    || group.taskType === 'note-completion'
    || group.taskType === 'table-completion'
    || group.taskType === 'sentence-completion'
    || group.taskType === 'summary-completion-text'
    || group.taskType === 'summary-completion-list'
    || group.taskType === 'flowchart-completion-text'
    || group.taskType === 'flowchart-completion-list'
  );
}

function collectGroupItemInteractionIds(group: ListeningV2TaskGroup): readonly string[] | null {
  switch (group.taskType) {
    case 'multiple-choice':
    case 'matching':
    case 'visual-labelling':
    case 'short-answer':
    case 'sentence-completion':
      return group.items.map((item) => item.interactionId);
    case 'multiple-select':
      return [group.interactionId];
    default:
      return null;
  }
}

function validateOptionSet(
  optionSet: ListeningV2OptionSet | undefined,
  optionSetId: string,
  context: { partNumber: ListeningV2PartNumber; taskGroupId: string },
  issues: ListeningV2ReviewIssue[],
  validatedOptionSetIds: Set<string>,
): Set<string> | null {
  if (!optionSet) {
    issues.push({
      code: 'missing-option-set',
      severity: 'publish-blocker',
      message: `Option set "${optionSetId}" does not exist.`,
      ...context,
      optionSetId,
    });
    return null;
  }

  const labelSet = new Set<string>();
  if (validatedOptionSetIds.has(optionSetId)) {
    for (const item of optionSet.items) {
      const normalized = item.label.trim().toUpperCase();
      if (normalized) labelSet.add(normalized);
    }
    return labelSet;
  }
  validatedOptionSetIds.add(optionSetId);

  if (optionSet.items.length === 0) {
    issues.push({
      code: 'empty-option-set',
      severity: 'publish-blocker',
      message: `Option set "${optionSetId}" must contain at least one option.`,
      ...context,
      optionSetId,
    });
    return labelSet;
  }

  for (const item of optionSet.items) {
    const normalized = item.label.trim().toUpperCase();
    if (!normalized) {
      issues.push({
        code: 'blank-option-label',
        severity: 'publish-blocker',
        message: `Option set "${optionSetId}" contains an option with a blank label.`,
        ...context,
        optionSetId,
      });
      continue;
    }
    if (labelSet.has(normalized)) {
      issues.push({
        code: 'duplicate-option-label',
        severity: 'publish-blocker',
        message: `Option set "${optionSetId}" has duplicate option label "${normalized}".`,
        ...context,
        optionSetId,
      });
    } else {
      labelSet.add(normalized);
    }
  }

  return labelSet;
}

function checkCanonicalAnswerWordLimit(
  acceptedAnswers: readonly string[],
  rule: ListeningV2WordLimitRule,
  context: { partNumber: ListeningV2PartNumber; taskGroupId: string; interactionId: string },
  issues: ListeningV2ReviewIssue[],
): void {
  const spec = LISTENING_V2_WORD_LIMIT_SPECS[rule];
  for (const rawAnswer of acceptedAnswers) {
    const { variants } = expandOptionalParentheticals(rawAnswer);
    const violating = variants.find((variant) => !satisfiesListeningWordLimit(variant, rule));
    if (violating) {
      issues.push({
        code: 'answer-violates-word-limit',
        severity: 'publish-blocker',
        message: `Canonical answer "${rawAnswer}" (expanded: "${violating}") violates word-limit rule "${spec.instructionText}".`,
        ...context,
      });
    }
  }
}

function hasOutOfRangeQuestionMention(instructions: string, totalQuestions: number): boolean {
  const matches = instructions.matchAll(/\bquestions?\s+(\d{1,2})(?:\s*(?:-|–|—|to)\s*(\d{1,2}))?/giu);
  for (const match of matches) {
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end > totalQuestions) return true;
  }
  return false;
}

export function validateListeningV2Document(
  doc: ListeningV2Document,
  options?: ValidateListeningV2Options,
): ListeningV2ValidationReport {
  const issues: ListeningV2ReviewIssue[] = [];
  const validatedOptionSetIds = new Set<string>();
  const claimedInteractionOwners = new Map<string, string>();
  const numbering = deriveListeningV2Numbers(doc);
  const populatedPartCount = doc.parts.filter((p) => (numbering.byPartId[p.partId]?.count ?? 0) > 0).length;
  const isStandalonePart = options?.isStandalonePart ?? false;

  if (!doc.title.trim()) {
    issues.push({
      code: 'missing-title',
      severity: 'publish-blocker',
      message: isStandalonePart ? 'Listening Part title is required before publishing.' : 'Test title is required before publishing.',
    });
  } else if (isStandalonePart && isGenericListeningPartTitle(doc.title)) {
    issues.push({
      code: 'generic-title',
      severity: 'publish-blocker',
      message: 'Give this Listening Part a descriptive title instead of a generic label like "Part 1".',
    });
  }

  if (numbering.totalQuestions === 0) {
    issues.push({
      code: 'no-questions',
      severity: 'publish-blocker',
      message: 'Add at least one question before publishing.',
    });
  } else if (!isStandalonePart && populatedPartCount > 1 && numbering.totalQuestions !== 40) {
    issues.push({
      code: 'non-standard-total-questions',
      severity: 'suggestion',
      message: `Standard IELTS Listening tests have 40 questions (currently ${numbering.totalQuestions}).`,
    });
  }

  for (const part of doc.parts) {
    const partNumbering = numbering.byPartId[part.partId];
    const partQuestionCount = partNumbering?.count ?? 0;

    if (part.taskGroupIds.length === 0) {
      if (!isStandalonePart && populatedPartCount !== 1) {
        issues.push({
          code: 'empty-part',
          severity: 'suggestion',
          message: `Part ${part.partNumber} has no question groups yet.`,
          partNumber: part.partNumber,
        });
      }
      continue;
    }

    if (!hasPartAudio(part.audio)) {
      issues.push({
        code: 'missing-part-audio',
        severity: 'publish-blocker',
        message: `Part ${part.partNumber} has question groups but no audio recording attached.`,
        partNumber: part.partNumber,
      });
    }

    if (partQuestionCount !== 10) {
      issues.push({
        code: 'non-standard-part-count',
        severity: 'suggestion',
        message: `Part ${part.partNumber} has ${partQuestionCount} questions (standard IELTS Listening parts have 10).`,
        partNumber: part.partNumber,
      });
    }

    for (const taskGroupId of part.taskGroupIds) {
      const group = doc.taskGroups[taskGroupId];
      if (!group) {
        issues.push({
          code: 'missing-task-group',
          severity: 'publish-blocker',
          message: `Part ${part.partNumber} references missing task group "${taskGroupId}".`,
          partNumber: part.partNumber,
          taskGroupId,
        });
        continue;
      }
      if (isStandalonePart && group.instructions && hasOutOfRangeQuestionMention(group.instructions, numbering.totalQuestions)) {
        issues.push({
          code: 'standalone-instruction-question-range',
          severity: 'suggestion',
          message: `Instructions reference question numbers outside 1–${numbering.totalQuestions}. Standalone Parts always number questions from 1.`,
          partNumber: part.partNumber,
          taskGroupId,
        });
      }

      const groupContext = { partNumber: part.partNumber, taskGroupId };

      if (group.partId !== part.partId) {
        issues.push({
          code: 'mismatched-parent-reference',
          severity: 'publish-blocker',
          message: `Task group "${taskGroupId}" has partId "${group.partId}" instead of "${part.partId}".`,
          ...groupContext,
        });
      }

      if (group.interactionIds.length === 0) {
        issues.push({
          code: 'empty-task-group',
          severity: 'publish-blocker',
          message: `Question group in Part ${part.partNumber} has no questions or blanks yet.`,
          ...groupContext,
        });
      }

      // Suggest adding a wordLimitRule on text-entry groups that omit it
      const isTextEntry = isTextEntryTaskGroup(group);
      if (isTextEntry && !group.wordLimitRule) {
        issues.push({
          code: 'missing-word-limit-rule',
          severity: 'suggestion',
          message: `Text-entry group "${taskGroupId}" does not specify an official IELTS word-limit rule.`,
          ...groupContext,
        });
      }

      // Table cell rowSpan / colSpan & grid geometry integrity
      if (group.taskType === 'table-completion') {
        issues.push(...validateListeningV2TableGeometry(group, groupContext));
      }

      // Sentence-completion: every item template must contain its own {{item.interactionId}} exactly once
      const sentenceMismatchIds = new Set<string>();
      if (group.taskType === 'sentence-completion') {
        for (const item of group.items) {
          const itemTokens = extractTemplateInteractionIds(item.template);
          const isExactSelfToken = itemTokens.length === 1 && itemTokens[0] === item.interactionId;
          if (!isExactSelfToken) {
            sentenceMismatchIds.add(item.interactionId);
            issues.push({
              code: 'sentence-item-token-mismatch',
              severity: 'publish-blocker',
              message: `Sentence item "${item.interactionId}" must contain its own placeholder "{{${item.interactionId}}}" exactly once.`,
              ...groupContext,
              interactionId: item.interactionId,
            });
          }
        }
      }

      // Items <-> group.interactionIds structural match
      const itemInteractionIds = collectGroupItemInteractionIds(group);
      if (itemInteractionIds !== null) {
        const itemSet = new Set(itemInteractionIds);
        const declaredSet = new Set(group.interactionIds);
        const sameLength = itemInteractionIds.length === group.interactionIds.length;
        const exactMatch =
          sameLength
          && itemInteractionIds.every((id) => declaredSet.has(id))
          && group.interactionIds.every((id) => itemSet.has(id));
        if (!exactMatch) {
          issues.push({
            code: 'group-items-interaction-mismatch',
            severity: 'publish-blocker',
            message: `Task group "${taskGroupId}" items do not match its declared interactionIds.`,
            ...groupContext,
          });
        }
      }

      // Template placeholder <-> interactionIds integrity (including duplicate token detection)
      if (isTemplateGroup(group)) {
        const templates = collectGroupTemplates(group);
        const tokenIds = templates.flatMap(extractTemplateInteractionIds);
        const tokenCounts = new Map<string, number>();
        for (const tokenId of tokenIds) {
          tokenCounts.set(tokenId, (tokenCounts.get(tokenId) ?? 0) + 1);
        }
        const declaredSet = new Set(group.interactionIds);

        for (const [tokenId, count] of tokenCounts.entries()) {
          if (count > 1) {
            issues.push({
              code: 'duplicate-template-token',
              severity: 'publish-blocker',
              message: `Template placeholder "{{${tokenId}}}" appears ${count} times in group "${taskGroupId}".`,
              ...groupContext,
              interactionId: tokenId,
            });
          }
          if (!declaredSet.has(tokenId) || !doc.interactions[tokenId]) {
            issues.push({
              code: 'unresolved-template-token',
              severity: 'publish-blocker',
              message: `Template placeholder "{{${tokenId}}}" does not match a valid interaction in this group.`,
              ...groupContext,
              interactionId: tokenId,
            });
          }
        }
        for (const interactionId of declaredSet) {
          if (!tokenCounts.has(interactionId) && !sentenceMismatchIds.has(interactionId)) {
            issues.push({
              code: 'orphan-group-interaction',
              severity: 'publish-blocker',
              message: `Interaction "${interactionId}" is listed in the group but missing from its template text.`,
              ...groupContext,
              interactionId,
            });
          }
        }
      }

      // Group-level option set & visual-spatial checks
      let groupOptionLabels: Set<string> | null = null;
      if (
        group.taskType === 'summary-completion-list'
        || group.taskType === 'flowchart-completion-list'
        || group.taskType === 'multiple-select'
        || group.taskType === 'matching'
      ) {
        groupOptionLabels = validateOptionSet(
          doc.optionSets[group.optionSetId],
          group.optionSetId,
          groupContext,
          issues,
          validatedOptionSetIds,
        );
      }

      if (group.taskType === 'matching' && group.layout === 'radio-matrix') {
        const optionSet = doc.optionSets[group.optionSetId];
        const hasLongOption = optionSet?.items.some(
          (item) => item.text.trim().length > RADIO_MATRIX_MAX_RECOMMENDED_LABEL_LENGTH,
        );
        if (hasLongOption) {
          issues.push({
            code: 'radio-matrix-long-options',
            severity: 'suggestion',
            message: 'Radio matrix layout is best for short option labels (≤ 40 chars). Consider switching to drag-bank layout.',
            ...groupContext,
            optionSetId: group.optionSetId,
          });
        }
      }

      if (group.taskType === 'visual-labelling') {
        if (!group.imageUrl.trim()) {
          issues.push({
            code: 'missing-visual-image',
            severity: 'publish-blocker',
            message: `Visual labelling group "${taskGroupId}" requires a map, plan, or diagram image.`,
            ...groupContext,
          });
        }
        if (group.presentation !== 'text-entry') {
          if (!group.optionSetId) {
            issues.push({
              code: 'missing-option-set',
              severity: 'publish-blocker',
              message: `Visual labelling (${group.presentation}) requires an option set.`,
              ...groupContext,
            });
          } else {
            groupOptionLabels = validateOptionSet(
              doc.optionSets[group.optionSetId],
              group.optionSetId,
              groupContext,
              issues,
              validatedOptionSetIds,
            );
          }
        }
        if (group.presentation === 'hotspot-drag') {
          for (const item of group.items) {
            const hs = item.hotspot;
            const validHotspot =
              hs !== undefined
              && Number.isFinite(hs.x)
              && Number.isFinite(hs.y)
              && hs.x >= 0
              && hs.x <= 100
              && hs.y >= 0
              && hs.y <= 100;
            if (!validHotspot) {
              issues.push({
                code: 'missing-hotspot-coordinates',
                severity: 'publish-blocker',
                message: `Hotspot item "${item.label || item.interactionId}" requires valid (0–100%) coordinates.`,
                ...groupContext,
                interactionId: item.interactionId,
              });
            }
          }
        }
      }

      // Group-level non-gating advisory suggestions
      issues.push(...validateListeningV2GroupAdvisories(group, doc, groupContext));

      // Group-level option-reuse conflict check (when allowReuse is not true; matches runtime defaults)
      const isOptionReuseRestricted =
        (group.taskType === 'matching' && group.allowReuse !== true)
        || (group.taskType === 'summary-completion-list' && group.allowReuse !== true)
        || (group.taskType === 'flowchart-completion-list' && group.allowReuse !== true)
        || (
          group.taskType === 'visual-labelling'
          && group.presentation !== 'text-entry'
          && group.allowReuse !== true
        );
      if (isOptionReuseRestricted) {
        const reuseEntries = group.interactionIds
          .map((interactionId) => {
            const interaction = doc.interactions[interactionId];
            if (!interaction) return null;
            return {
              id: interactionId,
              acceptedLabels: interaction.scoringRule.acceptedAnswers,
            };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
        const reuseConflict = findOptionReuseConflicts(reuseEntries);
        if (reuseConflict.hasConflict) {
          const groupOptionSetId = 'optionSetId' in group ? group.optionSetId : undefined;
          for (const comp of reuseConflict.components) {
            const qRefs = comp.ids.map((id) => {
              const range = numbering.byInteractionId[id];
              return range ? `Q${range.start}` : id;
            });
            issues.push({
              code: 'duplicate-option-when-reuse-off',
              severity: 'publish-blocker',
              message: `Option reuse is off, but ${qRefs.join(', ')} (${comp.ids.join(', ')}) cannot be assigned distinct answers from [${comp.labels.join(', ')}]. Re-key a question or enable Allow reuse.`,
              ...groupContext,
              interactionId: comp.ids[0],
              ...(groupOptionSetId ? { optionSetId: groupOptionSetId } : {}),
            });
          }
        }
      }

      // Per-interaction checks
      for (const interactionId of group.interactionIds) {
        const existingOwner = claimedInteractionOwners.get(interactionId);
        if (existingOwner !== undefined) {
          issues.push({
            code: 'duplicate-interaction-reference',
            severity: 'publish-blocker',
            message: `Interaction "${interactionId}" is referenced by multiple task groups ("${existingOwner}" and "${taskGroupId}").`,
            ...groupContext,
            interactionId,
          });
        } else {
          claimedInteractionOwners.set(interactionId, taskGroupId);
        }

        const interaction = doc.interactions[interactionId];
        if (!interaction) {
          issues.push({
            code: 'missing-interaction',
            severity: 'publish-blocker',
            message: `Task group "${taskGroupId}" references missing interaction "${interactionId}".`,
            ...groupContext,
            interactionId,
          });
          continue;
        }

        const interactionContext = { ...groupContext, interactionId };

        if (interaction.taskGroupId !== taskGroupId || interaction.partId !== part.partId) {
          issues.push({
            code: 'mismatched-parent-reference',
            severity: 'publish-blocker',
            message: `Interaction "${interactionId}" parent references (${interaction.partId}/${interaction.taskGroupId}) do not match (${part.partId}/${taskGroupId}).`,
            ...interactionContext,
          });
        }

        const slotCount = getInteractionSlotCount(group, interactionId);

        // Multi-slot short-answer uses `acceptedAnswerGroups` (1 synonym group per distinct slot)
        if (group.taskType === 'short-answer' && slotCount > 1) {
          const rawGroups = interaction.scoringRule.acceptedAnswerGroups ?? [];
          const cleanedGroups = rawGroups.map((grp) =>
            grp.map((ans) => ans.trim()).filter(Boolean),
          );
          if (cleanedGroups.length < slotCount || cleanedGroups.some((grp) => grp.length === 0)) {
            issues.push({
              code: 'multi-slot-pool-mismatch',
              severity: 'publish-blocker',
              message: `Multi-slot short-answer requires at least ${slotCount} non-empty acceptedAnswerGroups (one synonym group per distinct item).`,
              ...interactionContext,
            });
          } else if (group.wordLimitRule) {
            for (const synGroup of cleanedGroups) {
              checkCanonicalAnswerWordLimit(synGroup, group.wordLimitRule, interactionContext, issues);
            }
          }
          continue;
        }

        const accepted = interaction.scoringRule.acceptedAnswers
          .map((answer) => answer.trim())
          .filter(Boolean);

        if (accepted.length === 0) {
          issues.push({
            code: 'missing-answer-key',
            severity: 'publish-blocker',
            message: `Question "${interactionId}" is missing an answer key.`,
            ...interactionContext,
          });
          continue;
        }

        // Option-based answer validation
        let effectiveOptionLabels = groupOptionLabels;
        if (group.taskType === 'multiple-choice') {
          const item = group.items.find((entry) => entry.interactionId === interactionId);
          const optSetId = item?.optionSetId ?? interaction.optionSetId;
          if (!optSetId) {
            issues.push({
              code: 'missing-option-set',
              severity: 'publish-blocker',
              message: `Multiple-choice question "${interactionId}" requires an option set.`,
              ...interactionContext,
            });
          } else {
            effectiveOptionLabels = validateOptionSet(
              doc.optionSets[optSetId],
              optSetId,
              groupContext,
              issues,
              validatedOptionSetIds,
            );
          }
        }

        if (effectiveOptionLabels && effectiveOptionLabels.size > 0) {
          for (const answer of accepted) {
            const normalizedLabel = answer.toUpperCase();
            if (!effectiveOptionLabels.has(normalizedLabel)) {
              issues.push({
                code: 'unknown-option-answer',
                severity: 'publish-blocker',
                message: `Answer key "${answer}" does not match any option label in its option set.`,
                ...interactionContext,
              });
            }
          }
        }

        // Multi-select limit & pool count check (rejects incomplete keys and duplicate entries like ['A','A','C'])
        if (group.taskType === 'multiple-select') {
          if (group.selectionLimit !== 2 && group.selectionLimit !== 3) {
            issues.push({
              code: 'invalid-multi-select-limit',
              severity: 'publish-blocker',
              message: `Multiple-select question must require 2 or 3 selections (found ${String(group.selectionLimit)}).`,
              ...interactionContext,
            });
          }
          const uniqueAccepted = new Set(accepted.map((a) => a.toUpperCase()));
          if (accepted.length !== group.selectionLimit || uniqueAccepted.size !== group.selectionLimit) {
            issues.push({
              code: 'multi-select-pool-mismatch',
              severity: 'publish-blocker',
              message: `Multiple-select question requires exactly ${group.selectionLimit} unique correct answers without duplicates (found ${accepted.length} entries, ${uniqueAccepted.size} unique).`,
              ...interactionContext,
            });
          }
        }

        // Word-limit validation for single-slot text-entry questions
        if (isTextEntry && group.wordLimitRule) {
          checkCanonicalAnswerWordLimit(accepted, group.wordLimitRule, interactionContext, issues);
        }
      }
    }
  }

  const blockers = issues.filter((issue) => issue.severity === 'publish-blocker');
  const suggestions = issues.filter((issue) => issue.severity === 'suggestion');

  return {
    canPublish: blockers.length === 0,
    blockers,
    suggestions,
    issues,
  };
}

import type {
  ReadingV2Document,
  ReadingV2PublishBlockCode,
} from '../../types/readingV2.types';
import type {
  ReadingV2AuthoringFinding,
  ReadingV2AuthoringFindingTier,
  ReadingV2FindingTarget,
} from './readingV2AuthoringQuality.service';

export type ReadingV2CanonicalValidationIssueCode =
  | ReadingV2PublishBlockCode
  | 'duplicate-stimulus-anchor'
  | 'student-visible-structured-mismatch'
  | 'completion-answer-rule-mismatch'
  | 'instruction-response-rule-mismatch'
  | 'missing-media-source'
  | 'invalid-matching-headings-inline-layout';

export type ReadingV2StructuralIssueCode =
  | 'metadata-title-required'
  | 'passage-title-required'
  | 'passage-text-required'
  | 'question-group-required'
  | 'option-text-required'
  | 'question-text-required';

export type ReadingV2SourceAuthoringIssueCode =
  | 'source-unavailable'
  | 'source-answer-key-unbound'
  | 'source-answer-key-variants-unapproved'
  | 'source-answer-key-invalid'
  | 'source-instruction-mismatch'
  | 'source-question-association-invalid'
  | 'source-passage-missing'
  | 'source-question-missing'
  | 'source-answer-slot-missing'
  | 'source-bank-missing'
  | 'source-passage-incomplete'
  | 'source-bank-association-invalid'
  | 'source-bank-mismatch'
  | 'source-task-type-mismatch'
  | 'source-content-unbound';

export type ReadingV2IssueCode =
  | ReadingV2CanonicalValidationIssueCode
  | ReadingV2StructuralIssueCode
  | ReadingV2SourceAuthoringIssueCode;

export type ReadingV2IssueRouteTargetKind =
  | 'document-title'
  | 'document-top-bar'
  | 'passage-title'
  | 'passage-text'
  | 'passage-header'
  | 'task-group'
  | 'task-group-instructions'
  | 'task-group-structure'
  | 'option-set'
  | 'interaction'
  | 'interaction-answer';

/**
 * Compile-time exhaustive routing map for every Reading V2 issue code.
 * Adding a new `ReadingV2IssueCode` without a route entry fails `tsc --noEmit`.
 */
export const READING_V2_ISSUE_ROUTE_MAP = {
  // Canonical validation codes
  'orphan-interaction': 'interaction',
  'orphan-anchor-reference': 'task-group-structure',
  'unresolved-draft-placeholder': 'interaction-answer',
  'missing-scoring-response-shape': 'interaction-answer',
  'duplicate-numbering': 'interaction',
  'unsupported-import-structure': 'document-top-bar',
  'unresolved-import-uncertainty': 'document-top-bar',
  'missing-primary-stimulus-reference': 'task-group',
  'deleted-stimulus-or-anchor-reference': 'task-group-structure',
  'invalid-packaged-material-assembly': 'document-top-bar',
  'duplicate-stimulus-anchor': 'passage-text',
  'student-visible-structured-mismatch': 'task-group-structure',
  'completion-answer-rule-mismatch': 'interaction-answer',
  'instruction-response-rule-mismatch': 'task-group-instructions',
  'missing-media-source': 'task-group-structure',
  'invalid-matching-headings-inline-layout': 'task-group-structure',

  // Structural readiness codes
  'metadata-title-required': 'document-title',
  'passage-title-required': 'passage-title',
  'passage-text-required': 'passage-text',
  'question-group-required': 'passage-header',
  'option-text-required': 'option-set',
  'question-text-required': 'interaction',

  // Source authoring quality codes
  'source-unavailable': 'document-top-bar',
  'source-answer-key-unbound': 'interaction-answer',
  'source-answer-key-variants-unapproved': 'interaction-answer',
  'source-answer-key-invalid': 'interaction-answer',
  'source-instruction-mismatch': 'task-group-instructions',
  'source-question-association-invalid': 'interaction',
  'source-passage-missing': 'passage-header',
  'source-question-missing': 'task-group',
  'source-answer-slot-missing': 'interaction-answer',
  'source-bank-missing': 'option-set',
  'source-passage-incomplete': 'passage-text',
  'source-bank-association-invalid': 'option-set',
  'source-bank-mismatch': 'option-set',
  'source-task-type-mismatch': 'task-group',
  'source-content-unbound': 'passage-header',
} as const satisfies Record<ReadingV2IssueCode, ReadingV2IssueRouteTargetKind>;

export type ReadingV2IssueJumpTier = 'group' | 'passage' | 'document';

export interface ReadingV2IssueJumpTarget {
  readonly tier: ReadingV2IssueJumpTier;
  readonly targetKind: ReadingV2IssueRouteTargetKind;
  readonly sectionId?: string;
  readonly passageNumber?: number;
  readonly stimulusId?: string;
  readonly taskGroupId?: string;
  readonly interactionId?: string;
  readonly optionId?: string;
  readonly field?: ReadingV2FindingTarget['field'];
}

export interface ReadingV2RoutableFinding {
  readonly code: string;
  readonly target: ReadingV2FindingTarget;
}

const OPTION_TEXT_REQUIRED_PREFIX = 'option-text-required:';

export function normalizeReadingV2IssueCode(rawCode: string): {
  readonly code: ReadingV2IssueCode | null;
  readonly optionId?: string;
} {
  if (rawCode.startsWith(OPTION_TEXT_REQUIRED_PREFIX)) {
    const optionId = rawCode.slice(OPTION_TEXT_REQUIRED_PREFIX.length).trim();
    return {
      code: 'option-text-required',
      ...(optionId ? { optionId } : {}),
    };
  }

  if (Object.prototype.hasOwnProperty.call(READING_V2_ISSUE_ROUTE_MAP, rawCode)) {
    return { code: rawCode as ReadingV2IssueCode };
  }

  return { code: null };
}

function resolveSectionAndPassage(
  document: ReadingV2Document,
  sectionId: string | undefined,
  stimulusId: string | undefined,
  sourcePassageNumber?: number,
): { readonly sectionId?: string; readonly passageNumber?: number; readonly stimulusId?: string } {
  let resolvedSectionId = sectionId && document.sections[sectionId] ? sectionId : undefined;

  if (!resolvedSectionId && stimulusId) {
    resolvedSectionId = document.sectionIds.find((id) =>
      document.sections[id]?.stimulusIds.some((candidate) => candidate === stimulusId),
    );
  }

  if (!resolvedSectionId && sourcePassageNumber !== undefined && sourcePassageNumber >= 1) {
    const candidateSectionId = document.sectionIds[sourcePassageNumber - 1];
    if (candidateSectionId && document.sections[candidateSectionId]) {
      resolvedSectionId = candidateSectionId;
    }
  }

  const passageIndex = resolvedSectionId ? document.sectionIds.indexOf(resolvedSectionId as never) : -1;
  const resolvedStimulusId = stimulusId && document.stimuli[stimulusId]
    ? stimulusId
    : resolvedSectionId
      ? document.sections[resolvedSectionId]?.stimulusIds[0]
      : undefined;

  return {
    ...(resolvedSectionId ? { sectionId: resolvedSectionId } : {}),
    ...(passageIndex >= 0 ? { passageNumber: passageIndex + 1 } : {}),
    ...(resolvedStimulusId ? { stimulusId: resolvedStimulusId } : {}),
  };
}

/**
 * Resolves a Reading V2 authoring finding to an actionable Studio jump target with 3-tier fallback:
 * 1. `group` — Interaction / option / instruction / structure inside an existing `taskGroupId`.
 * 2. `passage` — Passage title, text, or header for an existing section/stimulus.
 * 3. `document` — Document title or top bar fallback.
 */
export function resolveReadingV2IssueJumpTarget(
  document: ReadingV2Document,
  finding: ReadingV2RoutableFinding,
): ReadingV2IssueJumpTarget {
  const { code, optionId } = normalizeReadingV2IssueCode(finding.code);
  const mappedKind: ReadingV2IssueRouteTargetKind = code
    ? READING_V2_ISSUE_ROUTE_MAP[code]
    : 'document-top-bar';

  const interaction = finding.target.interactionId ? document.interactions[finding.target.interactionId] : undefined;
  const resolvedTaskGroupId = finding.target.taskGroupId && document.taskGroups[finding.target.taskGroupId]
    ? finding.target.taskGroupId
    : interaction && document.taskGroups[interaction.taskGroupId]
      ? interaction.taskGroupId
      : undefined;
  const taskGroup = resolvedTaskGroupId ? document.taskGroups[resolvedTaskGroupId] : undefined;

  // Tier 1: Group-scoped target
  if (taskGroup) {
    const sectionInfo = resolveSectionAndPassage(
      document,
      finding.target.sectionId ?? taskGroup.sectionId,
      finding.target.stimulusId,
      finding.target.sourcePassageNumber,
    );
    const hasInteraction = Boolean(interaction);
    const targetKind: ReadingV2IssueRouteTargetKind =
      mappedKind === 'option-set' || optionId
        ? 'option-set'
        : hasInteraction && (mappedKind === 'interaction' || mappedKind === 'interaction-answer')
          ? mappedKind
          : hasInteraction && finding.target.field === 'answer'
            ? 'interaction-answer'
            : hasInteraction && (mappedKind === 'document-top-bar' || mappedKind === 'passage-header')
              ? 'interaction'
              : !hasInteraction && (mappedKind === 'interaction' || mappedKind === 'interaction-answer')
                ? 'task-group'
                : mappedKind === 'document-title'
                  || mappedKind === 'document-top-bar'
                  || mappedKind === 'passage-title'
                  || mappedKind === 'passage-text'
                  || mappedKind === 'passage-header'
                  ? 'task-group'
                  : mappedKind;

    return {
      tier: 'group',
      targetKind,
      ...(sectionInfo.sectionId ? { sectionId: sectionInfo.sectionId } : {}),
      ...(sectionInfo.passageNumber !== undefined ? { passageNumber: sectionInfo.passageNumber } : {}),
      ...(sectionInfo.stimulusId ? { stimulusId: sectionInfo.stimulusId } : {}),
      taskGroupId: taskGroup.taskGroupId,
      ...(hasInteraction ? { interactionId: interaction!.interactionId } : {}),
      ...(optionId ? { optionId } : {}),
      ...(finding.target.field ? { field: finding.target.field } : {}),
    };
  }

  // Tier 2: Passage-scoped target
  const validSectionId = finding.target.sectionId && document.sections[finding.target.sectionId]
    ? finding.target.sectionId
    : finding.target.sourceSectionId;
  const passageInfo = resolveSectionAndPassage(
    document,
    validSectionId,
    finding.target.stimulusId,
    finding.target.sourcePassageNumber,
  );
  if (passageInfo.sectionId || passageInfo.stimulusId) {
    const targetKind: ReadingV2IssueRouteTargetKind =
      mappedKind === 'passage-title' || mappedKind === 'passage-text'
        ? mappedKind
        : code === 'student-visible-structured-mismatch'
          ? 'passage-title'
          : 'passage-header';

    return {
      tier: 'passage',
      targetKind,
      ...(passageInfo.sectionId ? { sectionId: passageInfo.sectionId } : {}),
      ...(passageInfo.passageNumber !== undefined ? { passageNumber: passageInfo.passageNumber } : {}),
      ...(passageInfo.stimulusId ? { stimulusId: passageInfo.stimulusId } : {}),
      ...(optionId ? { optionId } : {}),
      ...(finding.target.field ? { field: finding.target.field } : {}),
    };
  }

  // Tier 3: Document-scoped fallback
  const targetKind: ReadingV2IssueRouteTargetKind =
    mappedKind === 'document-title' ? 'document-title' : 'document-top-bar';

  return {
    tier: 'document',
    targetKind,
    ...(optionId ? { optionId } : {}),
    ...(finding.target.field ? { field: finding.target.field } : {}),
  };
}

const TIER_PRIORITY: Readonly<Record<ReadingV2AuthoringFindingTier, number>> = {
  blocker: 0,
  'grading-blocker': 1,
  advisory: 2,
};

/**
 * Deterministic review triage order: Tier 1 blockers -> Tier 2 grading-blockers -> Tier 3 advisories.
 */
export function orderReadingV2AuthoringFindings(
  findings: readonly ReadingV2AuthoringFinding[],
): readonly ReadingV2AuthoringFinding[] {
  return [...findings].sort((left, right) => TIER_PRIORITY[left.tier] - TIER_PRIORITY[right.tier]);
}

/**
 * Selects the next finding for `Next ▸ J` stepping:
 * - Advances from `currentId` (wrapping around).
 * - If `currentId` was resolved, selects the next remaining finding while prioritizing blockers.
 */
export function getNextReadingV2AuthoringFinding(
  ordered: readonly ReadingV2AuthoringFinding[],
  currentId: string | null,
  previousIndex?: number,
): ReadingV2AuthoringFinding | null {
  if (ordered.length === 0) return null;
  if (currentId === null) return ordered[0]!;

  const currentIdx = ordered.findIndex((entry) => entry.id === currentId);
  if (currentIdx !== -1) {
    return ordered[(currentIdx + 1) % ordered.length]!;
  }

  if (previousIndex !== undefined && previousIndex >= 0 && previousIndex < ordered.length) {
    const candidate = ordered[previousIndex]!;
    if (!candidate.blocking && ordered[0]!.blocking) {
      return ordered[0]!;
    }
    return candidate;
  }

  return ordered[0]!;
}

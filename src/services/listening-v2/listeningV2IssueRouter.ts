import type {
  ListeningV2Document,
  ListeningV2PartNumber,
} from '../../types/listeningV2.types';
import type {
  ListeningV2IssueCode,
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
} from './listeningV2Validation.types';

export type ListeningV2IssueRouteTargetKind =
  | 'document-title'
  | 'document-duration'
  | 'document-top-bar'
  | 'part-audio'
  | 'part-header'
  | 'task-group'
  | 'task-group-instructions'
  | 'task-group-word-limit'
  | 'task-group-visual'
  | 'task-group-table'
  | 'option-set'
  | 'interaction';

/**
 * Compile-time exhaustive routing map for every Listening V2 issue code.
 * Adding a new `ListeningV2IssueCode` without a route entry fails `tsc --noEmit`.
 */
export const LISTENING_V2_ISSUE_ROUTE_MAP = {
  // Document & Part validation
  'missing-title': 'document-title',
  'generic-title': 'document-title',
  'no-questions': 'document-top-bar',
  'non-standard-total-questions': 'document-top-bar',
  'empty-part': 'part-header',
  'missing-part-audio': 'part-audio',
  'non-standard-part-count': 'part-header',
  'missing-task-group': 'part-header',
  'empty-task-group': 'task-group',
  'standalone-instruction-question-range': 'task-group-instructions',
  'mismatched-parent-reference': 'task-group',
  // Structural, template & table validation
  'missing-word-limit-rule': 'task-group-word-limit',
  'invalid-table-span': 'task-group-table',
  'invalid-table-geometry': 'task-group-table',
  'group-items-interaction-mismatch': 'task-group',
  'sentence-item-token-mismatch': 'interaction',
  'duplicate-template-token': 'interaction',
  'unresolved-template-token': 'task-group',
  'orphan-group-interaction': 'interaction',
  // Option-set & visual-labelling
  'missing-option-set': 'option-set',
  'empty-option-set': 'option-set',
  'blank-option-label': 'option-set',
  'duplicate-option-label': 'option-set',
  'duplicate-option-when-reuse-off': 'interaction',
  'option-image-unsafe-url': 'option-set',
  'radio-matrix-long-options': 'option-set',
  'missing-visual-image': 'task-group-visual',
  'missing-hotspot-coordinates': 'interaction',
  // Interaction & scoring
  'duplicate-interaction-reference': 'interaction',
  'missing-interaction': 'task-group',
  'multi-slot-pool-mismatch': 'interaction',
  'missing-answer-key': 'interaction',
  'unknown-option-answer': 'interaction',
  'invalid-multi-select-limit': 'interaction',
  'multi-select-pool-mismatch': 'interaction',
  'answer-violates-word-limit': 'interaction',
  // M1b advisory suggestions
  'missing-image-alt': 'task-group-visual',
  'matching-fewer-options-than-items': 'option-set',
  'ms-prompt-count-mismatch': 'interaction',
  'short-answer-prompt-count-mismatch': 'interaction',
  // Cross-part assembly & visual URL guards
  ASSEMBLY_INVALID_VISUAL_URL: 'task-group-visual',
  ASSEMBLY_TEMP_VISUAL_URL: 'task-group-visual',
  MASTER_MIN_PARTS_REQUIRED: 'document-top-bar',
  ASSEMBLY_SLOT_COUNT: 'document-top-bar',
  ASSEMBLY_DUPLICATE_PART_REF: 'part-header',
  ASSEMBLY_SLOT_ORDER: 'part-header',
  ASSEMBLY_DUPLICATE_PART_ID: 'part-header',
  ASSEMBLY_DUPLICATE_GROUP_ID: 'task-group',
  ASSEMBLY_DUPLICATE_OPTION_SET_ID: 'option-set',
  ASSEMBLY_DUPLICATE_INTERACTION_ID: 'interaction',
  // Publish-time lifecycle guards
  ARCHIVED_PART_EDITED: 'part-header',
  COLLECTION_PIN_UNAVAILABLE: 'part-header',
  STANDALONE_LIBRARY_DUPLICATE: 'part-header',
  // Session-only import review notes
  'import-answer-review': 'interaction',
  'import-warning': 'task-group',
  'import-ai-note': 'interaction',
  'import-evidence': 'part-header',
} as const satisfies Record<ListeningV2IssueCode, ListeningV2IssueRouteTargetKind>;

export type ListeningV2IssueJumpTier = 'group' | 'part' | 'document';

export interface ListeningV2IssueJumpTarget {
  readonly tier: ListeningV2IssueJumpTier;
  readonly targetKind: ListeningV2IssueRouteTargetKind;
  readonly partNumber?: ListeningV2PartNumber;
  readonly taskGroupId?: string;
  readonly interactionId?: string;
  readonly optionSetId?: string;
  readonly expandTaskGroup: boolean;
}

function findPartNumberForTaskGroup(
  doc: ListeningV2Document,
  taskGroupId: string,
): ListeningV2PartNumber | undefined {
  const byList = doc.parts.find((part) => part.taskGroupIds.includes(taskGroupId));
  if (byList) return byList.partNumber;
  const group = doc.taskGroups[taskGroupId];
  if (!group) return undefined;
  return doc.parts.find((part) => part.partId === group.partId)?.partNumber;
}

/**
 * Resolves a review issue to an actionable Studio jump target with 3-tier fallback:
 * 1. Interaction / optionSet / control inside `taskGroupId` (expands target group).
 * 2. `partNumber` (switches to target Part, focuses part audio/header control).
 * 3. Document top bar (`document-title` / `document-duration` / `document-top-bar`).
 */
function getIssueRouteTargetKind(code: ListeningV2IssueCode): ListeningV2IssueRouteTargetKind {
  return LISTENING_V2_ISSUE_ROUTE_MAP[code];
}

export function resolveListeningV2IssueJumpTarget(
  issue: ListeningV2ReviewIssue,
  doc: ListeningV2Document,
): ListeningV2IssueJumpTarget {
  const mappedKind = getIssueRouteTargetKind(issue.code);

  // Tier 1: Interaction / optionSet / control inside an existing taskGroupId
  if (issue.taskGroupId && doc.taskGroups[issue.taskGroupId]) {
    const resolvedPartNumber =
      findPartNumberForTaskGroup(doc, issue.taskGroupId) ?? issue.partNumber;
    const hasInteraction = Boolean(
      issue.interactionId && doc.interactions[issue.interactionId],
    );
    const hasOptionSet = Boolean(
      issue.optionSetId && doc.optionSets[issue.optionSetId],
    );

    const targetKind: ListeningV2IssueRouteTargetKind =
      mappedKind === 'option-set' && hasOptionSet
        ? 'option-set'
        : hasOptionSet && issue.code === 'ASSEMBLY_TEMP_VISUAL_URL'
          ? 'option-set'
          : hasInteraction && (mappedKind === 'interaction' || mappedKind === 'task-group')
            ? 'interaction'
            : mappedKind === 'document-title'
              || mappedKind === 'document-duration'
              || mappedKind === 'document-top-bar'
              || mappedKind === 'part-audio'
              || mappedKind === 'part-header'
              ? 'task-group'
              : mappedKind;

    return {
      tier: 'group',
      targetKind,
      ...(resolvedPartNumber ? { partNumber: resolvedPartNumber } : {}),
      taskGroupId: issue.taskGroupId,
      ...(hasInteraction ? { interactionId: issue.interactionId } : {}),
      ...(hasOptionSet ? { optionSetId: issue.optionSetId } : {}),
      expandTaskGroup: true,
    };
  }

  // Tier 2: Existing Part slot fallback
  if (issue.partNumber && doc.parts.some((part) => part.partNumber === issue.partNumber)) {
    const targetKind: ListeningV2IssueRouteTargetKind =
      mappedKind === 'part-audio' ? 'part-audio' : 'part-header';
    return {
      tier: 'part',
      targetKind,
      partNumber: issue.partNumber,
      expandTaskGroup: false,
    };
  }

  // Tier 3: Document top bar fallback
  const targetKind: ListeningV2IssueRouteTargetKind =
    mappedKind === 'document-title' || mappedKind === 'document-duration'
      ? mappedKind
      : 'document-top-bar';
  return {
    tier: 'document',
    targetKind,
    expandTaskGroup: false,
  };
}

export type ListeningV2ReviewIssueBucket = 'blocker' | 'suggestion' | 'session-import';

export interface ListeningV2OrderedReviewIssue {
  readonly key: string;
  readonly bucket: ListeningV2ReviewIssueBucket;
  readonly issue: ListeningV2ReviewIssue;
}

function makeIssueBaseKey(
  bucket: ListeningV2ReviewIssueBucket,
  issue: ListeningV2ReviewIssue,
): string {
  return [
    bucket,
    issue.code,
    issue.detailCode ?? '',
    issue.partNumber ?? '',
    issue.taskGroupId ?? '',
    issue.interactionId ?? '',
    issue.optionSetId ?? '',
    issue.message,
  ].join('|');
}

/**
 * Deterministic review triage order: Blockers → Suggestions → Session Import Notes,
 * with stable unique keys for `Next ▸ J` stepping.
 */
export function orderListeningV2ReviewIssues(
  report: ListeningV2ValidationReport,
  sessionImportIssues: readonly ListeningV2ReviewIssue[] = [],
): readonly ListeningV2OrderedReviewIssue[] {
  const ordered: ListeningV2OrderedReviewIssue[] = [];
  const counts = new Map<string, number>();

  const pushBucket = (
    bucket: ListeningV2ReviewIssueBucket,
    list: readonly ListeningV2ReviewIssue[],
  ) => {
    for (const issue of list) {
      const base = makeIssueBaseKey(bucket, issue);
      const occurrence = counts.get(base) ?? 0;
      counts.set(base, occurrence + 1);
      ordered.push({
        key: `${base}#${occurrence}`,
        bucket,
        issue,
      });
    }
  };

  pushBucket('blocker', report.blockers);
  pushBucket('suggestion', report.suggestions);
  pushBucket('session-import', sessionImportIssues);
  return ordered;
}

/**
 * Selects the next review issue for `Next ▸ J` stepping:
 * - If `currentKey` is still present, advances to the next entry (wrapping around).
 * - If `currentKey` was resolved by a repair, selects the next remaining issue at/after
 *   `previousIndex` — prioritizing the first remaining blocker if any blocker remains.
 */
export function getNextListeningV2ReviewIssue(
  ordered: readonly ListeningV2OrderedReviewIssue[],
  currentKey: string | null,
  previousIndex?: number,
): ListeningV2OrderedReviewIssue | null {
  if (ordered.length === 0) return null;
  if (currentKey === null) return ordered[0]!;

  const currentIdx = ordered.findIndex((entry) => entry.key === currentKey);
  if (currentIdx !== -1) {
    return ordered[(currentIdx + 1) % ordered.length]!;
  }

  // Current issue was resolved; keep triage continuity.
  if (previousIndex !== undefined && previousIndex >= 0 && previousIndex < ordered.length) {
    const candidate = ordered[previousIndex]!;
    if (candidate.bucket !== 'blocker' && ordered[0]!.bucket === 'blocker') {
      return ordered[0]!;
    }
    return candidate;
  }

  return ordered[0]!;
}

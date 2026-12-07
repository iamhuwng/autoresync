import type { ListeningV2PartNumber } from '../../types/listeningV2.types';

export type ListeningV2IssueSeverity = 'publish-blocker' | 'suggestion';

/**
 * Exhaustive union of every Listening V2 validation, assembly, publish, and
 * session-import review issue code. Enforced at compile time by
 * `LISTENING_V2_ISSUE_ROUTE_MAP` in `listeningV2IssueRouter.ts`.
 */
export type ListeningV2IssueCode =
  // Document & Part validation codes
  | 'missing-title'
  | 'generic-title'
  | 'no-questions'
  | 'non-standard-total-questions'
  | 'empty-part'
  | 'missing-part-audio'
  | 'non-standard-part-count'
  | 'missing-task-group'
  | 'empty-task-group'
  | 'standalone-instruction-question-range'
  | 'mismatched-parent-reference'
  // Structural, template & table validation codes
  | 'missing-word-limit-rule'
  | 'invalid-table-span'
  | 'invalid-table-geometry'
  | 'group-items-interaction-mismatch'
  | 'sentence-item-token-mismatch'
  | 'duplicate-template-token'
  | 'unresolved-template-token'
  | 'orphan-group-interaction'
  // Option-set & visual-labelling validation codes
  | 'missing-option-set'
  | 'empty-option-set'
  | 'blank-option-label'
  | 'duplicate-option-label'
  | 'duplicate-option-when-reuse-off'
  | 'option-image-unsafe-url'
  | 'radio-matrix-long-options'
  | 'missing-visual-image'
  | 'missing-hotspot-coordinates'
  // Interaction & scoring validation codes
  | 'duplicate-interaction-reference'
  | 'missing-interaction'
  | 'multi-slot-pool-mismatch'
  | 'missing-answer-key'
  | 'unknown-option-answer'
  | 'invalid-multi-select-limit'
  | 'multi-select-pool-mismatch'
  | 'answer-violates-word-limit'
  // Non-gating M1b advisory suggestions
  | 'missing-image-alt'
  | 'matching-fewer-options-than-items'
  | 'ms-prompt-count-mismatch'
  | 'short-answer-prompt-count-mismatch'
  // Cross-part assembly & visual URL guards
  | 'ASSEMBLY_INVALID_VISUAL_URL'
  | 'ASSEMBLY_TEMP_VISUAL_URL'
  | 'MASTER_MIN_PARTS_REQUIRED'
  | 'ASSEMBLY_SLOT_COUNT'
  | 'ASSEMBLY_DUPLICATE_PART_REF'
  | 'ASSEMBLY_SLOT_ORDER'
  | 'ASSEMBLY_DUPLICATE_PART_ID'
  | 'ASSEMBLY_DUPLICATE_GROUP_ID'
  | 'ASSEMBLY_DUPLICATE_OPTION_SET_ID'
  | 'ASSEMBLY_DUPLICATE_INTERACTION_ID'
  // Publish-time lifecycle guards
  | 'ARCHIVED_PART_EDITED'
  | 'COLLECTION_PIN_UNAVAILABLE'
  | 'STANDALONE_LIBRARY_DUPLICATE'
  // Session-only import review notes
  | 'import-answer-review'
  | 'import-warning'
  | 'import-ai-note'
  | 'import-evidence';

export interface ListeningV2ReviewIssue {
  readonly code: ListeningV2IssueCode;
  readonly severity: ListeningV2IssueSeverity;
  readonly message: string;
  readonly detailCode?: string;
  readonly partNumber?: ListeningV2PartNumber;
  readonly taskGroupId?: string;
  readonly interactionId?: string;
  readonly optionSetId?: string;
}

export interface ListeningV2ValidationReport {
  readonly canPublish: boolean;
  readonly blockers: readonly ListeningV2ReviewIssue[];
  readonly suggestions: readonly ListeningV2ReviewIssue[];
  readonly issues: readonly ListeningV2ReviewIssue[];
}

export interface ValidateListeningV2Options {
  readonly isStandalonePart?: boolean;
}

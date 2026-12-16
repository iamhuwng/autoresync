export interface SoloPracticeCleanupPatchInput {
  readonly resultId: unknown;
  readonly attemptId: unknown;
  readonly syntheticUid: unknown;
  readonly sessionCode: unknown;
  readonly contextType: unknown;
}

export function buildSoloPracticeCleanupPatch(
  input?: SoloPracticeCleanupPatchInput,
): Record<string, null>;

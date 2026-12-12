export type ReadingV2MatchingDisplayMode = 'drag-and-drop' | 'radio-matrix';

export interface ReadingV2MatchingLayout {
  readonly kind: 'matching-layout';
  readonly display: ReadingV2MatchingDisplayMode;
}

const DEFAULT_MATCHING_LAYOUT: ReadingV2MatchingLayout = {
  kind: 'matching-layout',
  display: 'drag-and-drop',
};

const MATRIX_CAPABLE_TASK_TYPES = new Set([
  'matching-information',
  'matching-features',
  'matching-sentence-endings',
]);

export const isReadingV2MatrixCapableTaskType = (taskType: string | undefined): boolean =>
  Boolean(taskType && MATRIX_CAPABLE_TASK_TYPES.has(taskType));

export const parseReadingV2MatchingLayout = (
  layoutHint: unknown,
): ReadingV2MatchingLayout => {
  if (typeof layoutHint !== 'string' || !layoutHint.trim()) {
    return DEFAULT_MATCHING_LAYOUT;
  }

  try {
    const parsed = JSON.parse(layoutHint) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const keys = Object.keys(parsed);
      const hasOnlySupportedKeys = keys.length === 2
        && keys.every((key) => key === 'kind' || key === 'display');
      if (hasOnlySupportedKeys && parsed.kind === 'matching-layout') {
        if (parsed.display === 'radio-matrix') {
          return { kind: 'matching-layout', display: 'radio-matrix' };
        }
        if (parsed.display === 'drag-and-drop') {
          return DEFAULT_MATCHING_LAYOUT;
        }
      }
    }
  } catch {
    // Unrecognized or malformed layout hints fall back safely to drag-and-drop.
  }

  return DEFAULT_MATCHING_LAYOUT;
};

export const serializeReadingV2MatchingLayout = (
  display: ReadingV2MatchingDisplayMode,
): string => JSON.stringify({
  kind: 'matching-layout',
  display: display === 'radio-matrix' ? 'radio-matrix' : 'drag-and-drop',
});

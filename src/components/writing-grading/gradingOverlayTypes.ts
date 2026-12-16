/**
 * Shared overlay arbiter types for WritingGradingPage (Contract 2).
 *
 * @module components/writing-grading/gradingOverlayTypes
 */

export type ActiveGradingOverlay =
    | { kind: 'quick-comments' }
    | { kind: 'correction-popup' }
    | { kind: 'cluster-menu'; clusterKey: string }
    | { kind: 'card-category-picker'; commentId: string }
    | { kind: 'card-overflow-menu'; commentId: string }
    | { kind: 'band-guide' }
    | null;

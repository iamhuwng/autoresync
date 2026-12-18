export { IntegrityAttemptProvider, useIntegrityAttempt } from './IntegrityAttemptProvider';
export type { IntegrityAttemptProviderProps } from './IntegrityAttemptProvider';
export { SafeContextMenu } from './SafeContextMenu';
export { attachInputGuard, normalizeClipboardText, countWords, isEditableTarget, isAnswerSurface } from './inputGuard';
export { attachAwayTracker } from './awayTracker';
export { createIntegrityOutbox } from './integrityOutbox';
export { createWritingTimelineTracker } from './writingTimelineTracker';
export { createAudioWakeLockController } from './audioWakeLock';
export { INACTIVE_GUARD_FLAGS } from './types';
export type {
  IntegrityGuardFlags,
  IntegrityFlushResult,
  IntegrityRuntimeConfig,
  IntegrityAttemptContextValue,
} from './types';

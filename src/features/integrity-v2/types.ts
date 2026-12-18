import type { IntegritySkill, WritingTimelinePoint } from '../../../shared/integrity/assessmentIntegrity.types';
import type { HomeworkAttemptMode } from '../../services/homeworkAttemptClient';

export interface IntegrityGuardFlags {
  readonly pastePrevention: boolean;
  readonly copyOutDetection: boolean;
  readonly bulkInputDetection: boolean;
}

export interface IntegrityFlushResult {
  readonly finalSeq: number;
  readonly batchChainHash: string;
  readonly telemetryIncomplete: boolean;
}

export interface IntegrityRuntimeConfig {
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly mode: HomeworkAttemptMode;
  readonly timed: boolean;
  readonly skill: IntegritySkill;
  readonly guardFlags: IntegrityGuardFlags;
  readonly attemptToken?: string;
  readonly resumed?: boolean;
  readonly flushIntervalMs?: number;
  readonly workerOrigin?: string;
}

export interface IntegrityAttemptContextValue {
  readonly active: boolean;
  readonly attemptId: string | null;
  readonly mode: HomeworkAttemptMode | null;
  readonly skill: IntegritySkill | null;
  readonly guardFlags: IntegrityGuardFlags;
  readonly flushNow: (options?: { keepalive?: boolean }) => Promise<IntegrityFlushResult | null>;
  readonly recordWritingActivity: (wordCount: number, isTyping?: boolean) => void;
  readonly setAudioPlaying: (playing: boolean) => void;
  readonly getInternalClipboard: () => string | null;
  readonly setInternalClipboard: (text: string) => void;
}

export const INACTIVE_GUARD_FLAGS: IntegrityGuardFlags = Object.freeze({
  pastePrevention: false,
  copyOutDetection: false,
  bulkInputDetection: false,
});

export type WritingSnapshotInput = Omit<WritingTimelinePoint, 'at'>;

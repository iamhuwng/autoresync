import type { THCSTest } from '../../src/types/thcs-test.types';

export const V2_ATTEMPT_ID_PATTERN = /^hw_att_[A-Za-z0-9_-]{1,128}$/u;

export function isV2AttemptId(value: unknown): value is string {
  return typeof value === 'string' && V2_ATTEMPT_ID_PATTERN.test(value);
}

export interface ThcsStudentReadWireResponse {
  readonly document: THCSTest;
  readonly serverShuffled: boolean;
  readonly shuffleSeed: string;
  readonly versionId?: string;
}

export interface ThcsStudentSubmitWireResponse {
  readonly resultId: string;
  readonly attemptId?: string;
  readonly replayed?: boolean;
  readonly totalScore: number;
  readonly maxScore: number;
  readonly percentage: number;
  readonly scaledScore: number;
  readonly pendingWritingCount: number;
  readonly gradingStatus: 'auto-graded' | 'fully-graded';
  readonly questionCorrectMap: Record<string, boolean>;
}

export interface WritingHomeworkTaskWireInput {
  readonly taskNumber: 1 | 2;
  readonly essayText: string;
  readonly activeTimeSeconds?: number;
  readonly timeSpentSeconds?: number;
}

export interface WritingHomeworkSubmitWireRequest {
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly testId: string;
  readonly tasks: readonly WritingHomeworkTaskWireInput[];
  readonly totalElapsedTimeSeconds?: number;
  readonly studentNote?: string;
  readonly inlineBatch?: Record<string, unknown>;
}

export interface ReadingV2HomeworkSubmitWireExtras {
  readonly attemptId: string;
  readonly homeworkId: string;
  readonly timeElapsed?: number;
  readonly inlineBatch?: Record<string, unknown>;
}

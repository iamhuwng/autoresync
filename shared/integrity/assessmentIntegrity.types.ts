/** Exam is reserved for Live Sessions and cannot be frozen onto Homework. */
export type IntegrityMode = 'open' | 'monitored' | 'exam';
export type IntegrityLevel = 'Clear' | 'Notice' | 'High';
export type IntegritySkill = 'reading' | 'listening' | 'writing' | 'thcs';

export interface FrozenIntegrityPolicy {
    readonly mode: Exclude<IntegrityMode, 'exam'>;
    readonly timed: boolean;
    readonly accommodated: boolean;
    readonly accommodationScope?: 'all-monitored-homework' | 'homework';
    readonly thresholdVersion: 1;
}

export type IntegrityLedgerEvent = {
    readonly at: number;
    readonly clientId?: string;
    readonly seq?: number;
} & (
    | { readonly type: 'attempt_started' | 'attempt_submitted' | 'attempt_sealed' | 'session_resume' }
    | { readonly type: 'blocked_paste' | 'blocked_drop' | 'bulk_input_detected' | 'blocked_copy_out' }
    | { readonly type: 'exit_started' | 'exit_ended'; readonly duringAudio?: boolean }
);

/** Only coarse counts and elapsed time are part of a Writing Timeline. */
export interface WritingTimelinePoint {
    readonly at: number;
    readonly wordCount: number;
    readonly activeTypingSeconds: number;
}

export interface IntegrityCounters {
    readonly blockedPasteCount: number;
    readonly blockedDropCount: number;
    readonly bulkInputDetectedCount: number;
    readonly blockedCopyOutCount: number;
    readonly extendedExitCount: number;
    readonly totalExitCount: number;
    readonly totalAwayMs: number;
    readonly resumeCount: number;
}

/** Teacher-only. Clear describes the recorded signals, never verified conduct. */
export interface IntegritySummaryV2 extends IntegrityCounters {
    readonly level: IntegrityLevel;
    readonly thresholdVersion: 1;
    readonly telemetryIncomplete: boolean;
    readonly timed: boolean;
}

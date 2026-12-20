/**
 * IELTS Writing Test Data Model
 * 
 * PRD-0030: IELTS Writing Test System
 * Defines all interfaces and types for writing test creation,
 * submission, grading, annotations, and audit trail.
 * 
 * @module types/ielts-writing.types
 */

import type { MaterialSoloConfig } from './solo.types';

// ═══════════════════════════════════════════════════════════════
// TASK TYPE ENUMS
// ═══════════════════════════════════════════════════════════════

/**
 * Task 1 visual types (metadata tag only — no UI change)
 */
export type WritingTask1Type =
    | 'bar-chart'
    | 'line-graph'
    | 'pie-chart'
    | 'table'
    | 'process-diagram'
    | 'map'
    | 'mixed';

/**
 * Task 2 essay types (metadata tag only — no UI change)
 */
export type WritingTask2Type =
    | 'opinion'
    | 'discussion'
    | 'problem-solution'
    | 'advantages-disadvantages'
    | 'two-part-question';

// ═══════════════════════════════════════════════════════════════
// WRITING TASK
// ═══════════════════════════════════════════════════════════════

/**
 * A single writing task (Task 1 or Task 2)
 */
export interface WritingTask {
    taskNumber: 1 | 2;
    taskType: WritingTask1Type | WritingTask2Type;
    promptText: string;              // The essay prompt/instruction
    promptImageUrl?: string;         // Task 1 only: graph/chart/diagram image
    promptImageCaption?: string;     // Optional alt text for the image
    wordMinimum: number;             // Default: 150 (Task 1), 250 (Task 2)
    recommendedTimeMinutes: number;  // Default: 20 (Task 1), 40 (Task 2)
    modelAnswer?: string;            // Optional: teacher's sample answer
    showModelAnswerToStudent: boolean; // Toggle: show after grading
    rubricNotes?: {                  // Optional: per-criteria notes for self-reference
        TA?: string;  // Task Achievement (Task 1) / Task Response (Task 2)
        CC?: string;  // Coherence & Cohesion
        LR?: string;  // Lexical Resource
        GRA?: string; // Grammatical Range & Accuracy
    };
}

// ═══════════════════════════════════════════════════════════════
// WRITING TEST FORMAT & METADATA
// ═══════════════════════════════════════════════════════════════

/**
 * Writing test format
 */
export type WritingTestFormat = 'task1-only' | 'task2-only' | 'full-test';

/**
 * Writing test metadata
 */
export interface WritingTestMetadata {
    title: string;
    description?: string;
    duration: number;               // Minutes (total, shared timer)
    format: WritingTestFormat;
    difficulty?: 'beginner' | 'intermediate' | 'advanced';
    targetBand?: number;            // e.g., 6.5
    tags?: string[];
}

// ═══════════════════════════════════════════════════════════════
// COMPLETE WRITING TEST (Published — RTDB)
// ═══════════════════════════════════════════════════════════════

/**
 * Complete IELTS Writing test (published, stored in RTDB)
 */
export interface IELTSWritingTest {
    id: string;
    type?: 'IELTS';                  // Compatibility mirror for legacy material consumers
    testType: 'IELTS';
    skill: 'Writing';               // Discriminator within IELTS tests
    title?: string;                 // Compatibility mirror for legacy cards / pickers
    duration?: number;              // Compatibility mirror for legacy cards / pickers
    questionCount?: number;         // Compatibility mirror; equals active task count
    metadata: WritingTestMetadata;
    tasks: WritingTask[];            // 1 or 2 tasks based on format
    createdBy: string;               // Teacher UID
    ownerId: string;
    sourceDraftId?: string;          // Firestore draft used for future edits
    isPublic: boolean;
    createdAt: number;
    updatedAt: number;
    publishedAt?: number;
    stats?: {
        attempts: number;
        averageBand: number;
        completionRate: number;
    };

    // Solo/homework configuration (PRD-0025 MaterialSoloConfig)
    soloConfig?: MaterialSoloConfig;
}

// ═══════════════════════════════════════════════════════════════
// WRITING TEST DRAFT (Firestore)
// ═══════════════════════════════════════════════════════════════

/**
 * Writing test draft (Firestore)
 */
export interface WritingTestDraft {
    id: string;
    userId: string;
    testType: 'IELTS';
    skill: 'Writing';
    metadata: WritingTestMetadata;
    tasks: WritingTask[];
    isPublic?: boolean;
    status: 'editing' | 'review' | 'published';
    publishedTestId?: string;
    createdAt: Date;
    updatedAt: Date;
}

// ═══════════════════════════════════════════════════════════════
// WRITING SUBMISSION (Firestore — Self-Contained)
// ═══════════════════════════════════════════════════════════════

/**
 * Student writing submission (Firestore: writing_submissions/{submissionId})
 * 
 * This is the primary document for a student's writing attempt.
 * Contains: essays, grading, annotations, feedback, and audit trail.
 * Single document per submission (~20KB worst case, well within 1MB limit).
 */
export interface WritingSubmission {
    id: string;                      // = resultId for cross-reference
    studentId: string;
    studentName: string;

    // Context: how this submission originated
    context: {
        type: 'solo-practice' | 'homework';
        sessionCode?: string;          // Optional saved-result correlation key
        homeworkId?: string;           // Homework only
        homeworkSubmissionId?: string; // Homework attempt record in homework_submissions
        assigningTeacherId?: string;   // Homework: auto-assigned teacher
        isLate?: boolean;              // Homework: submitted after effective due date
        selectedTeacherId?: string;    // Solo: student-chosen teacher
        studentNote?: string;          // Solo: optional message to teacher
        classId?: string;
        className?: string;
        courseId?: string;
        courseName?: string;
        moduleId?: string;
        moduleName?: string;
        attemptNumber?: number;
        externalImport?: {
            source: 'external-admin-import';
            importedByTeacherId: string;
            importedAt: number;
            sourceNote?: string;
        };
    };

    // Test metadata (embedded — self-contained)
    testMeta: {
        testId: string;
        testTitle: string;
        format: WritingTestFormat;
        duration: number;
    };

    // Student's essays (embedded task prompts + essays)
    tasks: WritingSubmissionTask[];

    // Timing
    submittedAt: number;
    totalElapsedTimeSeconds: number;
    pasteAttemptCount: number;       // External paste attempts logged

    // Grading status
    markingStatus: 'pending-review' | 'graded';

    // Canonical published grading artifact
    publishedGrading?: PublishedWritingGrading | null;

    // Metadata for an unpublished private grading draft
    gradingDraftMeta?: WritingGradingDraftMeta | null;

    // Grading result (populated when teacher grades)
    grading?: WritingGradingResult;

    // Annotations on the essay (populated during grading)
    annotations: WritingAnnotation[];

    // Grading audit trail
    auditTrail: WritingGradingAudit[];
}

/**
 * A single task within a writing submission
 */
export interface WritingSubmissionTask {
    taskNumber: 1 | 2;
    taskType: WritingTask1Type | WritingTask2Type;
    promptText: string;              // Embedded from test (immutable snapshot)
    promptImageUrl?: string;         // Embedded from test
    promptImageCaption?: string;     // Optional alt text / caption embedded from test
    wordMinimum: number;
    essayText: string;               // Student's essay
    wordCount: number;
    activeTimeSeconds: number;       // Active writing time (keystroke-gap tracked)
    modelAnswer?: string;            // Optional teacher model answer snapshot
    showModelAnswerToStudent?: boolean; // Snapshot of student model-answer visibility flag
    rubricNotes?: {                  // Optional teacher rubric notes snapshot
        TA?: string;
        CC?: string;
        LR?: string;
        GRA?: string;
    };
}

// ═══════════════════════════════════════════════════════════════
// GRADING
// ═══════════════════════════════════════════════════════════════

/**
 * Grading result
 */
export interface WritingGradingResult {
    teacherId: string;
    teacherName: string;
    gradedAt: number;
    overallBand: number;             // Weighted average, rounded per IELTS rules

    perTask: WritingTaskGradingResult[];

    feedback: {
        overall: string;               // Rich HTML
        perCriteria: {
            TA?: string;                 // Rich HTML — Task 1
            TR?: string;                 // Rich HTML — Task 2
            CC: string;                  // Rich HTML
            LR: string;                  // Rich HTML
            GRA: string;                 // Rich HTML
        };
    };
}

/**
 * Per-task grading result
 */
export interface WritingTaskGradingResult {
    taskNumber: 1 | 2;
    isVoided: boolean;
    voidReason?: string;
    criteriaScores: {
        TA?: number;                   // Task Achievement (Task 1 only) — whole number 0-9
        TR?: number;                   // Task Response (Task 2 only) — whole number 0-9
        CC: number;                    // Coherence & Cohesion — whole number 0-9
        LR: number;                    // Lexical Resource — whole number 0-9
        GRA: number;                   // Grammatical Range & Accuracy — whole number 0-9
    };
    taskBand: number;                // Average of 4 criteria, rounded DOWN to nearest 0.5
}

export type CommentCategoryId =
    | 'gra'
    | 'lr'
    | 'cc'
    | 'ta'
    | 'tr'
    | 'uncategorized';

export interface CommentCategoryDefinition {
    id: CommentCategoryId;
    label: string;
    color: string;
}

export const COMMENT_CATEGORIES: Record<CommentCategoryId, CommentCategoryDefinition> = {
    gra: { id: 'gra', label: 'GRA', color: '#9B5A72' },
    lr: { id: 'lr', label: 'LR', color: '#6B7330' },
    cc: { id: 'cc', label: 'CC', color: '#6A67A6' },
    ta: { id: 'ta', label: 'TA', color: '#4F7A8C' },
    tr: { id: 'tr', label: 'TR', color: '#4F7A8C' },
    uncategorized: { id: 'uncategorized', label: 'General', color: '#77786D' },
};

export const COMMENT_HIGHLIGHT_COLOR = '#facc15';

export interface QuickCommentPreset {
    id: string;
    text: string;
    categoryId: CommentCategoryId;
    categoryLabel: string;
    color: string;
    isDefault: boolean;
    taskScope?: 1 | 2 | 'both';
    createdByTeacherId?: string;
    createdAt?: number;
    updatedAt?: number;
}

export interface GradingComment {
    id: string;
    taskNumber: 1 | 2;
    text: string;
    categoryId: CommentCategoryId;
    categoryLabel: string;
    color: string;
    status: 'active' | 'resolved' | 'deleted';
    anchorText: string;
    from: number;
    to: number;
    createdAt: number;
    updatedAt: number;
    resolvedAt?: number;
    deletedAt?: number;
}

export interface GradingCorrection {
    id: string;
    taskNumber: 1 | 2;
    anchorText: string;
    correctionText: string;
    from: number;
    to: number;
    createdAt: number;
    updatedAt: number;
}

export interface WritingTaskMarkupState {
    taskNumber: 1 | 2;
    markedContent: Record<string, any> | null;
    comments: GradingComment[];
    corrections: GradingCorrection[];
    isVoided: boolean;
    voidReason?: string;
    criteriaScores: {
        TA?: number;
        TR?: number;
        CC?: number;
        LR?: number;
        GRA?: number;
    };
    taskBand: number | null;
    taskSummary: string;
    perCriteriaFeedback: {
        TA?: string;
        TR?: string;
        CC: string;
        LR: string;
        GRA: string;
    };
}

export interface WritingPendingCommentDraft {
    commentId: string;
    taskNumber: 1 | 2;
    anchorText: string;
    from: number;
    to: number;
    anchorViewportTop?: number | null;
    categoryId: CommentCategoryId;
    html: string;
}

export interface WritingGradingDraft {
    submissionId: string;
    version: number;
    ownerTeacherId: string;
    ownerTeacherName: string;
    basedOnPublishedVersion: number;
    createdAt: number;
    updatedAt: number;
    overallSummary: string;
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>;
    pendingCommentDrafts?: Partial<Record<1 | 2, WritingPendingCommentDraft>>;
}

export interface WritingGradingDraftMeta {
    ownerTeacherId: string;
    ownerTeacherName: string;
    version: number;
    basedOnPublishedVersion: number;
    updatedAt: number;
}

export interface PublishedWritingGrading {
    teacherId: string;
    teacherName: string;
    gradedAt: number;
    updatedAt: number;
    overallBand: number;
    overallSummary: string;
    auditVersion: number;
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>;
}

export interface WritingSubmissionForGrading {
    submission: WritingSubmission;
    publishedGrading: PublishedWritingGrading | null;
    gradingDraft: WritingGradingDraft | null;
}
export type WritingSuggestionCacheStatus = 'generating' | 'ready' | 'failed' | 'incomplete' | 'interrupted';

export type WritingSuggestionFocus = 'grammar' | 'vocabulary-expression';

export type WritingSuggestionKind = 'comment' | 'correction';

export type WritingSuggestionIssueFamily =
    | 'tense'
    | 'agreement'
    | 'article'
    | 'plural'
    | 'preposition'
    | 'punctuation'
    | 'sentence-structure'
    | 'capitalization'
    | 'pronoun'
    | 'word-choice'
    | 'collocation'
    | 'word-form'
    | 'spelling'
    | 'register'
    | 'awkward-phrase'
    | 'task1-reporting';

export type WritingSuggestionReviewStatus = 'pending' | 'approved' | 'dismissed';

export type WritingSuggestionGenerationSource = 'open' | 'force' | 'continue';

export type WritingSuggestionRunScope =
    | 'combined'
    | 'grammar-correction'
    | 'grammar-improvement'
    | 'vocabulary-correction'
    | 'vocabulary-improvement';

export type WritingSuggestionRunStatus = 'idle' | 'generating' | 'complete' | 'incomplete' | 'interrupted' | 'failed';

export type WritingSuggestionReviewStateByTask = Partial<Record<1 | 2, Record<string, WritingSuggestionReviewStatus>>>;

export interface WritingSuggestionReviewLink {
    commentId?: string;
    correctionId?: string;
}

export type WritingSuggestionReviewLinksByTask = Partial<Record<1 | 2, Record<string, WritingSuggestionReviewLink>>>;

export type WritingSuggestionBucketId =
    | 'grammar-comments'
    | 'grammar-corrections'
    | 'vocabulary-comments'
    | 'vocabulary-corrections';

export type WritingSuggestionDropReason =
    | 'invalid-response-shape'
    | 'missing-required-fields'
    | 'missing-proposal'
    | 'anchor-not-found'
    | 'anchor-ambiguous'
    | 'duplicate'
    | 'overlap'
    | 'cap-reached'
    | 'cross-bucket-duplicate'
    | 'covered-by-correction'
    | 'invalid-issue-family'
    | 'invalid-focus'
    | 'invalid-kind';

export interface WritingSuggestionBucketDiagnostic {
    rawItemCount: number;
    acceptedItemCount: number;
    droppedItemCount: number;
    droppedByReason: Partial<Record<WritingSuggestionDropReason, number>>;
}

export type WritingSuggestionDiagnosticsByTask = Partial<
    Record<1 | 2, Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>>>
>;

export interface WritingSuggestionItem {
    id: string;
    reviewKey: string;
    reviewStatus: WritingSuggestionReviewStatus;
    taskNumber: 1 | 2;
    kind: WritingSuggestionKind;
    focus: WritingSuggestionFocus;
    issueFamily: WritingSuggestionIssueFamily;
    confidence: number;
    sentenceIndex: number;
    anchorText: string;
    from: number;
    to: number;
    title: string;
    reason: string;
    suggestedCommentText?: string;
    replacementText?: string;
    categoryId: CommentCategoryId;
}

export interface WritingSuggestionItemSet {
    comments: WritingSuggestionItem[];
    corrections: WritingSuggestionItem[];
}

export interface WritingSuggestionTaskResult {
    taskNumber: 1 | 2;
    grammar: WritingSuggestionItemSet;
    vocabularyExpression: WritingSuggestionItemSet;
}

export interface WritingSuggestionGenerationLease {
    runId: string;
    ownerSessionId: string;
    startedAt: number;
    heartbeatAt: number;
    phase: string;
}

export interface WritingSuggestionTaskRunState {
    status: WritingSuggestionRunStatus;
    updatedAt: number;
    runId?: string;
    phase?: string;
    acceptedCount: number;
    lastRunSource?: WritingSuggestionGenerationSource;
    lastRunAcceptedCount?: number;
    lastRunHasMorePotential?: boolean | null;
    error?: string;
    lease?: WritingSuggestionGenerationLease | null;
}

export type WritingSuggestionRunStateByTask = Partial<Record<1 | 2, WritingSuggestionTaskRunState>>;

export interface WritingSuggestionRunArtifact {
    taskNumber: 1 | 2;
    runId: string;
    attemptId: string;
    source: WritingSuggestionGenerationSource;
    scope: WritingSuggestionRunScope;
    provider?: 'gemini' | 'groq' | 'workers-ai';
    model?: string;
    promptVersion: string;
    tokenBudget: number;
    rawPrompt: string;
    rawResponse: string;
    repairedParsedJson?: unknown;
    acceptedFindingsCount: number;
    droppedByReason?: Partial<Record<WritingSuggestionDropReason, number>>;
    finishReason?: string | null;
    usageMetadata?: Record<string, unknown> | null;
    hasMorePotential?: boolean | null;
    createdAt: number;
    expiresAt: number;
}

export interface WritingSuggestionCacheDoc {
    submissionId: string;
    status: WritingSuggestionCacheStatus;
    generatedAt?: number;
    updatedAt: number;
    error?: string;
    perTask: Partial<Record<1 | 2, WritingSuggestionTaskResult>>;
    generatedFromEssayHashByTask: Partial<Record<1 | 2, string>>;
    reviewStateByTask: WritingSuggestionReviewStateByTask;
    reviewLinksByTask?: WritingSuggestionReviewLinksByTask;
    diagnosticsByTask?: WritingSuggestionDiagnosticsByTask;
    runStateByTask?: WritingSuggestionRunStateByTask;
}

// ═══════════════════════════════════════════════════════════════
// ANNOTATIONS
// ═══════════════════════════════════════════════════════════════

/**
 * Annotation on student essay
 */
export interface WritingAnnotation {
    id: string;
    taskNumber: 1 | 2;
    type: 'highlight' | 'comment' | 'strikethrough' | 'correction' | 'textColor';
    startOffset: number;             // Character offset in essay text
    endOffset: number;
    color: string;                   // Hex color (e.g., '#3b82f6')
    categoryId: string;              // e.g., 'TA', 'CC', 'SPL', 'FMT'
    categoryLabel: string;           // e.g., 'Task Achievement', 'Spelling'
    commentText?: string;            // For 'comment' type
    correctionText?: string;         // For 'correction' type — suggested replacement
    createdAt: number;
}

/**
 * Custom annotation category (per-teacher, Firestore)
 * Stored at: users/{teacherId}/settings/writingAnnotationCategories
 */
export interface AnnotationCategory {
    id: string;                      // e.g., 'SPL', 'FMT'
    label: string;                   // e.g., 'Spelling'
    color: string;                   // Hex color
    isDefault: boolean;              // true for 4 IELTS criteria presets
}

// ═══════════════════════════════════════════════════════════════
// AUDIT TRAIL
// ═══════════════════════════════════════════════════════════════

/**
 * Grading audit entry
 */
export interface WritingGradingAudit {
    version: number;
    gradedAt: number;
    teacherId: string;
    teacherName?: string;
    action?: 'published' | 'regraded' | 'discarded-draft';
    reason: string;                  // Required when re-grading
    previousScores: {
        overallBand: number;
        perTask: Array<{
            taskNumber: number;
            criteriaScores: Record<string, number>;
            taskBand: number;
            isVoided: boolean;
        }>;
    };
}

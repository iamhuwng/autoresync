import { collection, doc, getDoc, setDoc, Timestamp } from 'firebase/firestore';
// @ts-ignore - JS service file
import { firestore as db } from './firebase';
import { deepRemoveUndefined } from './draftCloudService';
import { withRestoreGuard } from './restoreGuard';
import { runWritingSuggestions } from './ai-port';
import type { AiPortErrorCode } from './ai-port/client';
import { getAIAvailability } from './ai-status.service';
import { segmentEssayIntoSentences, type SentenceSegment } from '../utils/writingEssaySentences';
import {
    isWritingSuggestionRunLeaseActive,
    WRITING_SUGGESTION_STALE_LEASE_MS,
} from '../utils/writingSuggestionLease';
export { isWritingSuggestionRunLeaseActive, segmentEssayIntoSentences, type SentenceSegment };
import type { Result } from '../types/result.types';
import type {
    CommentCategoryId,
    WritingSubmission,
    WritingSubmissionTask,
    WritingSuggestionBucketDiagnostic,
    WritingSuggestionBucketId,
    WritingSuggestionCacheDoc,
    WritingSuggestionDiagnosticsByTask,
    WritingSuggestionDropReason,
    WritingSuggestionFocus,
    WritingSuggestionGenerationLease,
    WritingSuggestionGenerationSource,
    WritingSuggestionIssueFamily,
    WritingSuggestionItem,
    WritingSuggestionItemSet,
    WritingSuggestionKind,
    WritingSuggestionReviewLink,
    WritingSuggestionReviewLinksByTask,
    WritingSuggestionReviewStateByTask,
    WritingSuggestionReviewStatus,
    WritingSuggestionRunArtifact,
    WritingSuggestionRunScope,
    WritingSuggestionRunStateByTask,
    WritingSuggestionTaskResult,
    WritingSuggestionTaskRunState,
} from '../types/ielts-writing.types';
import type {
    WritingSuggestionBatchRequest,
    WritingSuggestionBatchResponse,
    WritingSuggestionFinding,
    WritingSuggestionLedgerItem,
    WritingSuggestionParagraphInput,
    WritingSuggestionScope,
} from './ai/ai.service';

const WRITING_SUGGESTION_CACHE_COLLECTION = 'writing_grading_ai_cache';
const WRITING_SUGGESTION_ARTIFACTS_SUBCOLLECTION = 'generation_runs';
const WRITING_SUGGESTION_PROMPT_VERSION = 'gateway-v3';
const WRITING_SUGGESTION_RUN_CAP = 24;
const WRITING_SUGGESTION_SPLIT_SCOPE_CAP = 12;
const WRITING_SUGGESTION_ARTIFACT_TTL_MS = 24 * 60 * 60 * 1000;
const WRITING_SUGGESTION_COMBINED_TOKEN_BUDGET = 16_384;
const WRITING_SUGGESTION_SPLIT_TOKEN_BUDGET = 8_192;

const VALID_GRAMMAR_FAMILIES = new Set<WritingSuggestionIssueFamily>([
    'tense',
    'agreement',
    'article',
    'plural',
    'preposition',
    'punctuation',
    'sentence-structure',
    'capitalization',
    'pronoun',
]);

const VALID_VOCABULARY_FAMILIES = new Set<WritingSuggestionIssueFamily>([
    'word-choice',
    'collocation',
    'word-form',
    'spelling',
    'register',
    'awkward-phrase',
    'task1-reporting',
]);

// Errors where splitting into 4 focused quadrants cannot help and would cause a 5x retry storm.
const NON_RETRYABLE_SUGGESTION_ERRORS = new Set<AiPortErrorCode>([
    'rate_limited',
    'denied',
    'unavailable',
    'too_large',
    'invalid_request',
    'blocked',
]);

interface NormalizedSuggestionTaskResult {
    taskResult: WritingSuggestionTaskResult;
    diagnosticsByBucket: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>>;
}

interface NormalizationContext {
    task: WritingSubmissionTask;
    sentences: SentenceSegment[];
    currentTaskResult?: WritingSuggestionTaskResult;
    currentReviewState?: Record<string, WritingSuggestionReviewStatus>;
}

interface NormalizationResult {
    taskResult: WritingSuggestionTaskResult;
    diagnosticsByBucket: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>>;
    acceptedCount: number;
    droppedByReason: Partial<Record<WritingSuggestionDropReason, number>>;
}

interface GenerateTaskSuggestionsOptions {
    taskNumber: 1 | 2;
    force?: boolean;
    source?: WritingSuggestionGenerationSource;
    sessionId?: string;
}

interface WritingSuggestionAttemptPlan {
    scope: WritingSuggestionScope;
    maxFindings: number;
    tokenBudget: number;
}

function createRunId() {
    return `wsr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createAttemptId(scope: WritingSuggestionScope) {
    return `${scope}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function getSuggestionCacheRef(submissionId: string) {
    return doc(db, WRITING_SUGGESTION_CACHE_COLLECTION, submissionId);
}

function getSuggestionArtifactRef(submissionId: string, runId: string, attemptId: string) {
    return doc(collection(getSuggestionCacheRef(submissionId), WRITING_SUGGESTION_ARTIFACTS_SUBCOLLECTION), `${runId}__${attemptId}`);
}

function createEmptyItemSet(): WritingSuggestionItemSet {
    return {
        comments: [],
        corrections: [],
    };
}

function createEmptyTaskResult(taskNumber: 1 | 2): WritingSuggestionTaskResult {
    return {
        taskNumber,
        grammar: createEmptyItemSet(),
        vocabularyExpression: createEmptyItemSet(),
    };
}

function createEmptyBucketDiagnostic(): WritingSuggestionBucketDiagnostic {
    return {
        rawItemCount: 0,
        acceptedItemCount: 0,
        droppedItemCount: 0,
        droppedByReason: {},
    };
}

function mergeBucketDiagnostics(
    base: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>>,
    incoming: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>>,
): Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>> {
    const bucketIds: WritingSuggestionBucketId[] = [
        'grammar-comments',
        'grammar-corrections',
        'vocabulary-comments',
        'vocabulary-corrections',
    ];
    const merged: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>> = {};
    for (const id of bucketIds) {
        const a = base[id];
        const b = incoming[id];
        if (!a && !b) continue;
        const droppedByReason: Partial<Record<WritingSuggestionDropReason, number>> = {
            ...(a?.droppedByReason || {}),
        };
        for (const [reason, count] of Object.entries(b?.droppedByReason || {})) {
            const key = reason as WritingSuggestionDropReason;
            droppedByReason[key] = (droppedByReason[key] || 0) + (count || 0);
        }
        merged[id] = {
            rawItemCount: (a?.rawItemCount || 0) + (b?.rawItemCount || 0),
            acceptedItemCount: (a?.acceptedItemCount || 0) + (b?.acceptedItemCount || 0),
            droppedItemCount: (a?.droppedItemCount || 0) + (b?.droppedItemCount || 0),
            droppedByReason,
        };
    }
    return merged;
}

function incrementDroppedReason(
    diagnostics: WritingSuggestionBucketDiagnostic,
    droppedByReason: Partial<Record<WritingSuggestionDropReason, number>>,
    reason: WritingSuggestionDropReason,
) {
    diagnostics.droppedItemCount += 1;
    diagnostics.droppedByReason[reason] = (diagnostics.droppedByReason[reason] || 0) + 1;
    droppedByReason[reason] = (droppedByReason[reason] || 0) + 1;
}

function djb2Hash(value: string, seed = 5381): number {
    let hash = seed;
    for (let index = 0; index < value.length; index += 1) {
        hash = ((hash << 5) + hash) + value.charCodeAt(index);
        hash &= hash;
    }
    return hash >>> 0;
}

function fnv1aHash(value: string): number {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

export function createWritingSuggestionEssayHash(essayText: string): string {
    const normalized = `${WRITING_SUGGESTION_PROMPT_VERSION}::${essayText.replace(/\r\n/g, '\n')}`;
    return `essay_${djb2Hash(normalized).toString(36)}_${fnv1aHash(normalized).toString(36)}`;
}

function createArtifactExpiresAt(now: number): number | Timestamp {
    const millis = now + WRITING_SUGGESTION_ARTIFACT_TTL_MS;
    if (Timestamp && typeof Timestamp.fromMillis === 'function') {
        return Timestamp.fromMillis(millis);
    }
    return millis;
}

function buildEssayParagraphs(sentences: SentenceSegment[]): WritingSuggestionParagraphInput[] {
    const grouped = new Map<number, WritingSuggestionParagraphInput>();
    for (const sentence of sentences) {
        const paragraph = grouped.get(sentence.paragraphIndex) || {
            paragraphIndex: sentence.paragraphIndex,
            sentences: [],
        };
        paragraph.sentences.push({
            sentenceIndex: sentence.index,
            text: sentence.text,
        });
        grouped.set(sentence.paragraphIndex, paragraph);
    }

    return [...grouped.values()].sort((left, right) => left.paragraphIndex - right.paragraphIndex);
}

export function inferTask1SuggestionType(task: WritingSubmissionTask): 'Academic' | 'GeneralTraining' {
    const prompt = `${task.promptText}\n${task.essayText}`.toLowerCase();
    const generalTrainingSignals = [
        'write a letter',
        'formal letter',
        'informal letter',
        'semi-formal',
        'dear ',
        'friend',
    ];

    return generalTrainingSignals.some((signal) => prompt.includes(signal))
        ? 'GeneralTraining'
        : 'Academic';
}

function isWordChar(char: string | undefined): boolean {
    return Boolean(char && /[A-Za-z0-9]/.test(char));
}

function findAnchorMatchOffsets(sentenceText: string, anchorText: string): number[] {
    if (!anchorText) return [];

    const allMatches: number[] = [];
    let searchIndex = sentenceText.indexOf(anchorText);
    while (searchIndex !== -1) {
        allMatches.push(searchIndex);
        searchIndex = sentenceText.indexOf(anchorText, searchIndex + Math.max(1, anchorText.length));
    }

    if (allMatches.length <= 1) {
        return allMatches;
    }

    // Prefer exact word-boundary matches so short grammar anchors ("is", "a", "in", "to")
    // do not collide with substrings inside words like "th[is]" or "ch[a]rt".
    const startsWithWord = isWordChar(anchorText[0]);
    const endsWithWord = isWordChar(anchorText[anchorText.length - 1]);
    if (startsWithWord || endsWithWord) {
        const boundaryMatches = allMatches.filter((offset) => {
            const beforeOk = !startsWithWord || !isWordChar(sentenceText[offset - 1]);
            const afterOk = !endsWithWord || !isWordChar(sentenceText[offset + anchorText.length]);
            return beforeOk && afterOk;
        });
        if (boundaryMatches.length > 0) {
            return boundaryMatches;
        }
    }

    return allMatches;
}

export function resolveSuggestionAnchor(
    sentences: SentenceSegment[],
    sentenceIndex: number,
    anchorText: string,
): { from: number; to: number } | null {
    const sentence = sentences[sentenceIndex];
    if (!sentence || !anchorText) {
        return null;
    }

    const matches = findAnchorMatchOffsets(sentence.text, anchorText);
    if (matches.length !== 1) {
        return null;
    }

    const offset = matches[0];
    if (offset === undefined) {
        return null;
    }

    return {
        from: sentence.start + offset,
        to: sentence.start + offset + anchorText.length,
    };
}

function resolveAnchorStatus(
    sentences: SentenceSegment[],
    sentenceIndex: number,
    anchorText: string,
): 'resolved' | 'not-found' | 'ambiguous' {
    const sentence = sentences[sentenceIndex];
    if (!sentence || !anchorText) {
        return 'not-found';
    }

    const matches = findAnchorMatchOffsets(sentence.text, anchorText);
    if (matches.length === 1) {
        return 'resolved';
    }

    return matches.length === 0 ? 'not-found' : 'ambiguous';
}

function getSuggestionBucketId(focus: WritingSuggestionFocus, kind: WritingSuggestionKind): WritingSuggestionBucketId {
    if (focus === 'grammar') {
        return kind === 'comment' ? 'grammar-comments' : 'grammar-corrections';
    }

    return kind === 'comment' ? 'vocabulary-comments' : 'vocabulary-corrections';
}

function getSuggestionCategoryId(focus: WritingSuggestionFocus): CommentCategoryId {
    return focus === 'grammar' ? 'gra' : 'lr';
}

function normalizeIssueFamily(value: unknown): WritingSuggestionIssueFamily | null {
    if (typeof value !== 'string') {
        return null;
    }

    const normalized = value.trim().toLowerCase() as WritingSuggestionIssueFamily;
    return VALID_GRAMMAR_FAMILIES.has(normalized) || VALID_VOCABULARY_FAMILIES.has(normalized)
        ? normalized
        : null;
}

function resolveFocusFromIssueFamily(family: WritingSuggestionIssueFamily): WritingSuggestionFocus {
    return VALID_GRAMMAR_FAMILIES.has(family) ? 'grammar' : 'vocabulary-expression';
}

function isIssueFamilyValidForFocus(focus: WritingSuggestionFocus, family: WritingSuggestionIssueFamily) {
    return focus === 'grammar'
        ? VALID_GRAMMAR_FAMILIES.has(family)
        : VALID_VOCABULARY_FAMILIES.has(family);
}

function shouldKeepCorrection(anchorText: string, replacementText?: string) {
    if (!replacementText) {
        return false;
    }

    const trimmed = replacementText.trim();
    if (!trimmed || trimmed === anchorText.trim()) {
        return false;
    }

    return trimmed.split(/\s+/).length <= 4;
}

function buildSuggestedCommentText(
    finding: WritingSuggestionFinding,
    kind: WritingSuggestionKind,
): string | undefined {
    if (kind !== 'comment') {
        return undefined;
    }

    if (finding.replacementText && shouldKeepCorrection(finding.anchorText, finding.replacementText)) {
        return `Consider revising this to "${finding.replacementText.trim()}" here.`;
    }

    return finding.reason.trim() || `Review this ${finding.focus === 'grammar' ? 'grammar' : 'wording'} issue.`;
}

/**
 * Compact, Firestore-safe deterministic key (<= 24 chars, alphanumeric + underscore,
 * zero dots or slashes so dotted map paths and Firestore 1,500-byte field key limits never break).
 */
function createReviewKey(item: Pick<
    WritingSuggestionItem,
    'taskNumber' | 'focus' | 'kind' | 'sentenceIndex' | 'anchorText' | 'issueFamily' | 'title'
> & { proposal?: string }) {
    const raw = [
        item.taskNumber,
        item.focus,
        item.kind,
        item.sentenceIndex,
        item.anchorText.trim(),
        item.issueFamily,
        item.title.trim(),
        (item.proposal || '').trim(),
    ].join('::');
    return `sk_${item.taskNumber}_${djb2Hash(raw).toString(36)}_${fnv1aHash(raw).toString(36)}`;
}

function createSuggestionItem(
    taskNumber: 1 | 2,
    finding: WritingSuggestionFinding,
    range: { from: number; to: number },
): WritingSuggestionItem {
    const kind: WritingSuggestionKind = shouldKeepCorrection(finding.anchorText, finding.replacementText)
        ? finding.kind
        : 'comment';
    const suggestedCommentText = buildSuggestedCommentText(finding, kind);
    const proposal = kind === 'correction'
        ? finding.replacementText?.trim()
        : suggestedCommentText;
    const reviewKey = createReviewKey({
        taskNumber,
        focus: finding.focus,
        kind,
        sentenceIndex: finding.sentenceIndex,
        anchorText: finding.anchorText,
        issueFamily: finding.issueFamily,
        title: finding.title,
        proposal,
    });

    return {
        id: reviewKey,
        reviewKey,
        reviewStatus: 'pending',
        taskNumber,
        kind,
        focus: finding.focus,
        issueFamily: finding.issueFamily,
        confidence: Math.max(0, Math.min(100, Number.isFinite(finding.confidence) ? Math.round(finding.confidence) : 50)),
        sentenceIndex: finding.sentenceIndex,
        anchorText: finding.anchorText,
        from: range.from,
        to: range.to,
        title: finding.title.trim(),
        reason: finding.reason.trim(),
        suggestedCommentText,
        replacementText: kind === 'correction' ? finding.replacementText?.trim() : undefined,
        categoryId: getSuggestionCategoryId(finding.focus),
    };
}

function collectTaskSuggestions(taskResult?: WritingSuggestionTaskResult | null): WritingSuggestionItem[] {
    if (!taskResult) {
        return [];
    }

    return [
        ...taskResult.grammar.comments,
        ...taskResult.grammar.corrections,
        ...taskResult.vocabularyExpression.comments,
        ...taskResult.vocabularyExpression.corrections,
    ];
}

function sortSuggestions(items: WritingSuggestionItem[]) {
    return [...items].sort((left, right) => {
        if (left.sentenceIndex !== right.sentenceIndex) {
            return left.sentenceIndex - right.sentenceIndex;
        }
        if (left.from !== right.from) {
            return left.from - right.from;
        }
        return left.title.localeCompare(right.title);
    });
}

function buildTaskResultFromSuggestions(taskNumber: 1 | 2, items: WritingSuggestionItem[]): WritingSuggestionTaskResult {
    const result = createEmptyTaskResult(taskNumber);
    for (const item of items) {
        if (item.focus === 'grammar') {
            if (item.kind === 'comment') {
                result.grammar.comments.push(item);
            } else {
                result.grammar.corrections.push(item);
            }
        } else if (item.kind === 'comment') {
            result.vocabularyExpression.comments.push(item);
        } else {
            result.vocabularyExpression.corrections.push(item);
        }
    }

    result.grammar.comments = sortSuggestions(result.grammar.comments);
    result.grammar.corrections = sortSuggestions(result.grammar.corrections);
    result.vocabularyExpression.comments = sortSuggestions(result.vocabularyExpression.comments);
    result.vocabularyExpression.corrections = sortSuggestions(result.vocabularyExpression.corrections);
    return result;
}

function applyReviewStateToTaskResult(
    taskResult: WritingSuggestionTaskResult,
    reviewState: Record<string, WritingSuggestionReviewStatus> | undefined,
): WritingSuggestionTaskResult {
    const apply = (items: WritingSuggestionItem[]) => items.map((item) => ({
        ...item,
        reviewStatus: reviewState?.[item.reviewKey] || 'pending',
    }));

    return {
        taskNumber: taskResult.taskNumber,
        grammar: {
            comments: apply(taskResult.grammar.comments),
            corrections: apply(taskResult.grammar.corrections),
        },
        vocabularyExpression: {
            comments: apply(taskResult.vocabularyExpression.comments),
            corrections: apply(taskResult.vocabularyExpression.corrections),
        },
    };
}

function mergeReviewStateForTask(
    items: WritingSuggestionItem[],
    existingState?: Record<string, WritingSuggestionReviewStatus>,
): Record<string, WritingSuggestionReviewStatus> {
    const nextState: Record<string, WritingSuggestionReviewStatus> = {};
    for (const item of items) {
        nextState[item.reviewKey] = existingState?.[item.reviewKey] || item.reviewStatus || 'pending';
    }
    return nextState;
}

function createRunState(
    status: WritingSuggestionTaskRunState['status'],
    updatedAt: number,
    overrides: Partial<WritingSuggestionTaskRunState> = {},
): WritingSuggestionTaskRunState {
    return {
        status,
        updatedAt,
        acceptedCount: overrides.acceptedCount ?? 0,
        ...overrides,
    };
}

function createGeneratingLease(runId: string, sessionId: string, phase: string, now: number): WritingSuggestionGenerationLease {
    return {
        runId,
        ownerSessionId: sessionId,
        startedAt: now,
        heartbeatAt: now,
        phase,
    };
}

function isRunStateStale(runState?: WritingSuggestionTaskRunState | null) {
    if (runState?.status !== 'generating') {
        return false;
    }

    return !isWritingSuggestionRunLeaseActive(runState);
}

function deriveCacheStatus(runState?: WritingSuggestionTaskRunState): WritingSuggestionCacheDoc['status'] {
    switch (runState?.status) {
        case 'generating':
            return 'generating';
        case 'failed':
            return 'failed';
        case 'incomplete':
            return 'incomplete';
        case 'interrupted':
            return 'interrupted';
        default:
            return 'ready';
    }
}

function normalizeRawReviewStateByTask(
    value: unknown,
): WritingSuggestionReviewStateByTask {
    if (!value || typeof value !== 'object') {
        return {};
    }

    const next: WritingSuggestionReviewStateByTask = {};
    for (const [taskKey, rawState] of Object.entries(value as Record<string, unknown>)) {
        const taskNumber = Number(taskKey);
        if ((taskNumber !== 1 && taskNumber !== 2) || !rawState || typeof rawState !== 'object') {
            continue;
        }

        next[taskNumber as 1 | 2] = Object.entries(rawState as Record<string, unknown>).reduce((acc, [reviewKey, status]) => {
            if (status === 'pending' || status === 'approved' || status === 'dismissed') {
                acc[reviewKey] = status;
            }
            return acc;
        }, {} as Record<string, WritingSuggestionReviewStatus>);
    }

    return next;
}

function normalizeRawReviewLinksByTask(value: unknown): WritingSuggestionReviewLinksByTask {
    if (!value || typeof value !== 'object') {
        return {};
    }

    const next: WritingSuggestionReviewLinksByTask = {};
    for (const [taskKey, rawLinks] of Object.entries(value as Record<string, unknown>)) {
        const taskNumber = Number(taskKey);
        if ((taskNumber !== 1 && taskNumber !== 2) || !rawLinks || typeof rawLinks !== 'object') {
            continue;
        }
        const taskLinks: Record<string, WritingSuggestionReviewLink> = {};
        for (const [reviewKey, entry] of Object.entries(rawLinks as Record<string, unknown>)) {
            if (!entry || typeof entry !== 'object') continue;
            const obj = entry as Record<string, unknown>;
            const commentId = typeof obj.commentId === 'string' && obj.commentId ? obj.commentId : undefined;
            const correctionId = typeof obj.correctionId === 'string' && obj.correctionId ? obj.correctionId : undefined;
            if (commentId || correctionId) {
                taskLinks[reviewKey] = {
                    ...(commentId ? { commentId } : {}),
                    ...(correctionId ? { correctionId } : {}),
                };
            }
        }
        next[taskNumber as 1 | 2] = taskLinks;
    }
    return next;
}

function normalizeDiagnosticsByTask(value: unknown): WritingSuggestionDiagnosticsByTask {
    if (!value || typeof value !== 'object') {
        return {};
    }

    return value as WritingSuggestionDiagnosticsByTask;
}

function normalizeRunStateByTask(value: unknown): WritingSuggestionRunStateByTask {
    if (!value || typeof value !== 'object') {
        return {};
    }

    return value as WritingSuggestionRunStateByTask;
}

function mapCacheDoc(submissionId: string, value: Record<string, unknown>): WritingSuggestionCacheDoc {
    return {
        submissionId,
        status: (value.status as WritingSuggestionCacheDoc['status']) || 'ready',
        generatedAt: typeof value.generatedAt === 'number' ? value.generatedAt : undefined,
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : Date.now(),
        error: typeof value.error === 'string' ? value.error : undefined,
        perTask: (value.perTask as WritingSuggestionCacheDoc['perTask']) || {},
        generatedFromEssayHashByTask: (value.generatedFromEssayHashByTask as WritingSuggestionCacheDoc['generatedFromEssayHashByTask']) || {},
        reviewStateByTask: normalizeRawReviewStateByTask(value.reviewStateByTask),
        reviewLinksByTask: normalizeRawReviewLinksByTask(value.reviewLinksByTask),
        diagnosticsByTask: normalizeDiagnosticsByTask(value.diagnosticsByTask),
        runStateByTask: normalizeRunStateByTask(value.runStateByTask),
    };
}

async function persistSuggestionArtifact(
    submissionId: string,
    artifact: Omit<WritingSuggestionRunArtifact, 'expiresAt'> & { expiresAt: number | Timestamp },
): Promise<void> {
    try {
        await setDoc(getSuggestionArtifactRef(submissionId, artifact.runId, artifact.attemptId), deepRemoveUndefined(artifact));
    } catch (error) {
        // Artifact logging is best-effort telemetry; never abort suggestion generation or strand a generating lease.
        console.warn('[WritingSuggestions] Failed to persist generation artifact (continuing):', error);
    }
}

/**
 * Task-scoped merge write so concurrent Task 1 / Task 2 runs or review clicks
 * never clobber sibling task maps in `writing_grading_ai_cache/{submissionId}`.
 */
async function persistTaskCachePatch(
    submissionId: string,
    patch: Record<string, unknown>,
): Promise<void> {
    await setDoc(getSuggestionCacheRef(submissionId), deepRemoveUndefined(patch), { merge: true });
}

function createSuggestionLedger(taskResult?: WritingSuggestionTaskResult): WritingSuggestionLedgerItem[] {
    return collectTaskSuggestions(taskResult).map((item) => ({
        focus: item.focus,
        kind: item.kind,
        sentenceIndex: item.sentenceIndex,
        anchorText: item.anchorText,
        issueFamily: item.issueFamily,
        title: item.title,
        replacementText: item.replacementText,
    }));
}

function resolveTaskTypeLabel(task: WritingSubmissionTask): string {
    if (task.taskNumber === 1) {
        return inferTask1SuggestionType(task) === 'GeneralTraining'
            ? 'General Training Task 1 Letter'
            : `Academic Task 1 (${task.taskType || 'Report'})`;
    }
    return `Task 2 (${task.taskType || 'Essay'})`;
}

function buildSuggestionRequest(
    task: WritingSubmissionTask,
    scope: WritingSuggestionScope,
    maxFindings: number,
    priorFindingsLedger: WritingSuggestionLedgerItem[],
    sentences: SentenceSegment[],
): WritingSuggestionBatchRequest {
    return {
        taskPrompt: task.promptText,
        taskType: resolveTaskTypeLabel(task),
        essay: {
            taskNumber: task.taskNumber,
            paragraphs: buildEssayParagraphs(sentences),
        },
        scope,
        maxFindings,
        priorFindingsLedger,
    };
}

function parseScopeFocus(scope: WritingSuggestionScope): WritingSuggestionFocus | null {
    if (scope.startsWith('grammar')) {
        return 'grammar';
    }
    if (scope.startsWith('vocabulary')) {
        return 'vocabulary-expression';
    }
    return null;
}

function parseScopeKind(scope: WritingSuggestionScope): WritingSuggestionKind | null {
    if (scope.endsWith('correction')) {
        return 'correction';
    }
    if (scope.endsWith('improvement')) {
        return 'comment';
    }
    return null;
}

function normalizeFindingsForTask(
    findings: unknown[],
    context: NormalizationContext,
): NormalizationResult {
    const existingSuggestions = collectTaskSuggestions(context.currentTaskResult);
    const suggestionMap = new Map(existingSuggestions.map((item) => [item.reviewKey, item]));
    const occupiedSpanKeys = new Set(
        existingSuggestions.map((item) => `${item.sentenceIndex}:${item.from}:${item.to}:${item.kind}`),
    );
    const droppedByReason: Partial<Record<WritingSuggestionDropReason, number>> = {};
    const diagnosticsByBucket: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>> = {
        'grammar-comments': createEmptyBucketDiagnostic(),
        'grammar-corrections': createEmptyBucketDiagnostic(),
        'vocabulary-comments': createEmptyBucketDiagnostic(),
        'vocabulary-corrections': createEmptyBucketDiagnostic(),
    };
    let acceptedCount = 0;

    for (const rawFinding of findings) {
        const candidate = rawFinding as Partial<WritingSuggestionFinding>;
        const issueFamily = normalizeIssueFamily(candidate.issueFamily);
        const focus = issueFamily
            ? resolveFocusFromIssueFamily(issueFamily)
            : candidate.focus;
        const kind = candidate.kind;

        if (focus !== 'grammar' && focus !== 'vocabulary-expression') {
            incrementDroppedReason(diagnosticsByBucket['grammar-comments']!, droppedByReason, 'invalid-focus');
            continue;
        }

        if (kind !== 'comment' && kind !== 'correction') {
            incrementDroppedReason(diagnosticsByBucket[getSuggestionBucketId(focus, 'comment')]!, droppedByReason, 'invalid-kind');
            continue;
        }

        if (!issueFamily || !isIssueFamilyValidForFocus(focus, issueFamily)) {
            incrementDroppedReason(diagnosticsByBucket[getSuggestionBucketId(focus, kind)]!, droppedByReason, 'invalid-issue-family');
            continue;
        }

        const bucketId = getSuggestionBucketId(focus, kind);
        const bucketDiagnostics = diagnosticsByBucket[bucketId]!;
        bucketDiagnostics.rawItemCount += 1;

        if (
            typeof candidate.sentenceIndex !== 'number'
            || !Number.isInteger(candidate.sentenceIndex)
            || typeof candidate.anchorText !== 'string'
            || !candidate.anchorText.trim()
            || typeof candidate.title !== 'string'
            || !candidate.title.trim()
            || typeof candidate.reason !== 'string'
            || !candidate.reason.trim()
        ) {
            incrementDroppedReason(bucketDiagnostics, droppedByReason, 'missing-required-fields');
            continue;
        }

        const normalizedReplacement = typeof candidate.replacementText === 'string' && candidate.replacementText.trim()
            ? candidate.replacementText.trim()
            : undefined;

        // Drop no-op corrections where replacement equals the original anchor text
        if (kind === 'correction' && normalizedReplacement && normalizedReplacement === candidate.anchorText.trim()) {
            incrementDroppedReason(bucketDiagnostics, droppedByReason, 'invalid-kind');
            continue;
        }

        const anchorStatus = resolveAnchorStatus(context.sentences, candidate.sentenceIndex, candidate.anchorText);
        if (anchorStatus === 'not-found') {
            incrementDroppedReason(bucketDiagnostics, droppedByReason, 'anchor-not-found');
            continue;
        }
        if (anchorStatus === 'ambiguous') {
            incrementDroppedReason(bucketDiagnostics, droppedByReason, 'anchor-ambiguous');
            continue;
        }

        const range = resolveSuggestionAnchor(context.sentences, candidate.sentenceIndex, candidate.anchorText);
        if (!range) {
            incrementDroppedReason(bucketDiagnostics, droppedByReason, 'anchor-not-found');
            continue;
        }

        const suggestion = createSuggestionItem(context.task.taskNumber, {
            focus,
            kind,
            sentenceIndex: candidate.sentenceIndex,
            anchorText: candidate.anchorText,
            issueFamily,
            title: candidate.title,
            reason: candidate.reason,
            replacementText: kind === 'comment' ? undefined : normalizedReplacement,
            confidence: typeof candidate.confidence === 'number' ? candidate.confidence : 50,
        }, range);

        const spanKey = `${suggestion.sentenceIndex}:${suggestion.from}:${suggestion.to}:${suggestion.kind}`;
        if (suggestionMap.has(suggestion.reviewKey) || occupiedSpanKeys.has(spanKey)) {
            incrementDroppedReason(bucketDiagnostics, droppedByReason, 'duplicate');
            continue;
        }

        suggestion.reviewStatus = context.currentReviewState?.[suggestion.reviewKey] || 'pending';
        suggestionMap.set(suggestion.reviewKey, suggestion);
        occupiedSpanKeys.add(spanKey);
        bucketDiagnostics.acceptedItemCount += 1;
        acceptedCount += 1;
    }

    return {
        taskResult: applyReviewStateToTaskResult(
            buildTaskResultFromSuggestions(context.task.taskNumber, [...suggestionMap.values()]),
            mergeReviewStateForTask([...suggestionMap.values()], context.currentReviewState),
        ),
        diagnosticsByBucket,
        acceptedCount,
        droppedByReason,
    };
}

export function normalizeSuggestionTaskResult(
    task: WritingSubmissionTask,
    rawResults: Partial<Record<WritingSuggestionRunScope | WritingSuggestionFocus, unknown>>,
): NormalizedSuggestionTaskResult {
    const findings = Object.entries(rawResults).flatMap(([key, value]) => {
        if (!Array.isArray(value)) {
            return [];
        }

        return value.map((entry) => {
            const candidate = entry as Partial<WritingSuggestionFinding> & Record<string, unknown>;
            const inferredFocus: WritingSuggestionFocus =
                key.startsWith('vocabulary')
                || key === 'vocabulary-expression'
                    ? 'vocabulary-expression'
                    : 'grammar';
            const inferredKind: WritingSuggestionKind =
                key.endsWith('corrections') || key.endsWith('correction')
                    ? 'correction'
                    : key.endsWith('comments') || key.endsWith('improvement')
                        ? 'comment'
                        : typeof candidate.replacementText === 'string' && candidate.replacementText.trim()
                            ? 'correction'
                            : 'comment';

            return {
                ...candidate,
                focus: candidate.focus || inferredFocus,
                kind: candidate.kind || inferredKind,
                issueFamily: candidate.issueFamily || (inferredFocus === 'grammar' ? 'agreement' : 'word-choice'),
                confidence: typeof candidate.confidence === 'number' ? candidate.confidence : 80,
            };
        });
    });
    const normalized = normalizeFindingsForTask(findings, {
        task,
        sentences: segmentEssayIntoSentences(task.essayText),
    });

    return {
        taskResult: normalized.taskResult,
        diagnosticsByBucket: normalized.diagnosticsByBucket,
    };
}

export async function getWritingSuggestionCache(submissionId: string): Promise<WritingSuggestionCacheDoc | null> {
    const snapshot = await getDoc(getSuggestionCacheRef(submissionId));
    if (!snapshot.exists()) {
        return null;
    }

    return mapCacheDoc(submissionId, snapshot.data() as Record<string, unknown>);
}

async function recoverStaleRunIfNeeded(
    cache: WritingSuggestionCacheDoc,
    taskNumber: 1 | 2,
): Promise<WritingSuggestionCacheDoc> {
    const runState = cache.runStateByTask?.[taskNumber];
    if (!isRunStateStale(runState)) {
        return cache;
    }

    const now = Date.now();
    const nextTaskRunState = createRunState('interrupted', now, {
        runId: runState?.runId,
        phase: runState?.phase,
        acceptedCount: runState?.acceptedCount || 0,
        lastRunAcceptedCount: runState?.lastRunAcceptedCount,
        lastRunHasMorePotential: runState?.lastRunHasMorePotential ?? null,
        lastRunSource: runState?.lastRunSource,
        error: 'Suggestion generation was interrupted before completion.',
        lease: null,
    });

    const next: WritingSuggestionCacheDoc = {
        ...cache,
        status: 'interrupted',
        updatedAt: now,
        runStateByTask: {
            ...(cache.runStateByTask || {}),
            [taskNumber]: nextTaskRunState,
        },
        error: 'Suggestion generation was interrupted before completion.',
    };

    await persistTaskCachePatch(cache.submissionId, {
        submissionId: cache.submissionId,
        status: 'interrupted',
        updatedAt: now,
        error: next.error,
        runStateByTask: { [taskNumber]: nextTaskRunState },
    });
    return next;
}

async function writeGeneratingState(
    cache: WritingSuggestionCacheDoc,
    taskNumber: 1 | 2,
    runId: string,
    source: WritingSuggestionGenerationSource,
    sessionId: string,
    phase: string,
    essayHash: string,
): Promise<WritingSuggestionCacheDoc> {
    const now = Date.now();
    const nextTaskRunState = createRunState('generating', now, {
        runId,
        phase,
        acceptedCount: 0,
        lastRunSource: source,
        lastRunHasMorePotential: null,
        lease: createGeneratingLease(runId, sessionId, phase, now),
    });

    const next: WritingSuggestionCacheDoc = {
        ...cache,
        status: 'generating',
        updatedAt: now,
        error: undefined,
        generatedFromEssayHashByTask: {
            ...cache.generatedFromEssayHashByTask,
            [taskNumber]: essayHash,
        },
        runStateByTask: {
            ...(cache.runStateByTask || {}),
            [taskNumber]: nextTaskRunState,
        },
    };

    await persistTaskCachePatch(cache.submissionId, {
        submissionId: cache.submissionId,
        status: 'generating',
        updatedAt: now,
        generatedFromEssayHashByTask: { [taskNumber]: essayHash },
        runStateByTask: { [taskNumber]: nextTaskRunState },
    });
    return next;
}

async function updateRunHeartbeat(
    cache: WritingSuggestionCacheDoc,
    taskNumber: 1 | 2,
    phase: string,
    acceptedCount: number,
): Promise<WritingSuggestionCacheDoc> {
    const runState = cache.runStateByTask?.[taskNumber];
    if (!runState?.lease) {
        return cache;
    }

    const now = Date.now();
    const nextTaskRunState: WritingSuggestionTaskRunState = {
        ...runState,
        updatedAt: now,
        phase,
        acceptedCount,
        lease: {
            ...runState.lease,
            heartbeatAt: now,
            phase,
        },
    };

    const next: WritingSuggestionCacheDoc = {
        ...cache,
        updatedAt: now,
        runStateByTask: {
            ...(cache.runStateByTask || {}),
            [taskNumber]: nextTaskRunState,
        },
    };

    await persistTaskCachePatch(cache.submissionId, {
        submissionId: cache.submissionId,
        updatedAt: now,
        runStateByTask: { [taskNumber]: nextTaskRunState },
    });
    return next;
}

async function finalizeTaskCache(
    cache: WritingSuggestionCacheDoc,
    taskNumber: 1 | 2,
    params: {
        status: WritingSuggestionTaskRunState['status'];
        acceptedCount: number;
        hasMorePotential: boolean | null;
        taskResult: WritingSuggestionTaskResult;
        reviewState: Record<string, WritingSuggestionReviewStatus>;
        reviewLinks?: Record<string, WritingSuggestionReviewLink>;
        diagnostics: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>>;
        error?: string;
    },
): Promise<WritingSuggestionCacheDoc> {
    const now = Date.now();
    const previous = cache.runStateByTask?.[taskNumber];
    const nextRunState = createRunState(params.status, now, {
        runId: previous?.runId,
        phase: previous?.phase,
        acceptedCount: params.acceptedCount,
        lastRunAcceptedCount: params.acceptedCount,
        lastRunHasMorePotential: params.hasMorePotential,
        lastRunSource: previous?.lastRunSource,
        error: params.error,
        lease: null,
    });

    const nextStatus = deriveCacheStatus(nextRunState);
    const nextGeneratedAt = params.status === 'complete' || params.status === 'incomplete' ? now : cache.generatedAt;
    const next: WritingSuggestionCacheDoc = {
        ...cache,
        status: nextStatus,
        updatedAt: now,
        generatedAt: nextGeneratedAt,
        error: params.error,
        perTask: {
            ...cache.perTask,
            [taskNumber]: params.taskResult,
        },
        reviewStateByTask: {
            ...cache.reviewStateByTask,
            [taskNumber]: params.reviewState,
        },
        reviewLinksByTask: {
            ...(cache.reviewLinksByTask || {}),
            ...(params.reviewLinks !== undefined ? { [taskNumber]: params.reviewLinks } : {}),
        },
        diagnosticsByTask: {
            ...(cache.diagnosticsByTask || {}),
            [taskNumber]: params.diagnostics,
        },
        runStateByTask: {
            ...(cache.runStateByTask || {}),
            [taskNumber]: nextRunState,
        },
    };

    await persistTaskCachePatch(cache.submissionId, {
        submissionId: cache.submissionId,
        status: nextStatus,
        updatedAt: now,
        ...(nextGeneratedAt !== undefined ? { generatedAt: nextGeneratedAt } : {}),
        ...(params.error !== undefined ? { error: params.error } : { error: null }),
        perTask: { [taskNumber]: params.taskResult },
        reviewStateByTask: { [taskNumber]: params.reviewState },
        ...(params.reviewLinks !== undefined ? { reviewLinksByTask: { [taskNumber]: params.reviewLinks } } : {}),
        diagnosticsByTask: { [taskNumber]: params.diagnostics },
        runStateByTask: { [taskNumber]: nextRunState },
    });

    return next;
}

function appendTaskResult(
    task: WritingSubmissionTask,
    current: WritingSuggestionTaskResult | undefined,
    normalized: NormalizationResult,
    currentReviewState?: Record<string, WritingSuggestionReviewStatus>,
): { taskResult: WritingSuggestionTaskResult; reviewState: Record<string, WritingSuggestionReviewStatus> } {
    const mergedSuggestions = collectTaskSuggestions(current);
    const newSuggestions = collectTaskSuggestions(normalized.taskResult);
    const map = new Map<string, WritingSuggestionItem>();
    for (const suggestion of [...mergedSuggestions, ...newSuggestions]) {
        map.set(suggestion.reviewKey, suggestion);
    }

    const mergedItems = [...map.values()];
    const reviewState = mergeReviewStateForTask(mergedItems, currentReviewState);
    return {
        taskResult: applyReviewStateToTaskResult(buildTaskResultFromSuggestions(task.taskNumber, mergedItems), reviewState),
        reviewState,
    };
}

function createBaseCacheDoc(submission: WritingSubmission, existing?: WritingSuggestionCacheDoc | null): WritingSuggestionCacheDoc {
    return {
        submissionId: submission.id,
        status: existing?.status || 'ready',
        generatedAt: existing?.generatedAt,
        updatedAt: Date.now(),
        error: existing?.error,
        perTask: existing?.perTask || {},
        generatedFromEssayHashByTask: existing?.generatedFromEssayHashByTask || {},
        reviewStateByTask: existing?.reviewStateByTask || {},
        reviewLinksByTask: existing?.reviewLinksByTask || {},
        diagnosticsByTask: existing?.diagnosticsByTask || {},
        runStateByTask: existing?.runStateByTask || {},
    };
}

function buildCombinedAttemptPlan(): WritingSuggestionAttemptPlan {
    return {
        scope: 'combined',
        maxFindings: WRITING_SUGGESTION_RUN_CAP,
        tokenBudget: WRITING_SUGGESTION_COMBINED_TOKEN_BUDGET,
    };
}

function buildSplitAttemptPlans(): WritingSuggestionAttemptPlan[] {
    const scopes: WritingSuggestionScope[] = [
        'grammar-correction',
        'grammar-improvement',
        'vocabulary-correction',
        'vocabulary-improvement',
    ];

    return scopes.map((scope) => ({
        scope,
        maxFindings: WRITING_SUGGESTION_SPLIT_SCOPE_CAP,
        tokenBudget: WRITING_SUGGESTION_SPLIT_TOKEN_BUDGET,
    }));
}

function alignFindingToScope(
    finding: WritingSuggestionFinding,
    scope: WritingSuggestionScope,
): WritingSuggestionFinding {
    const scopeFocus = parseScopeFocus(scope);
    const scopeKind = parseScopeKind(scope);
    const normalizedFamily = normalizeIssueFamily(finding.issueFamily);
    const focus: WritingSuggestionFocus = normalizedFamily
        ? resolveFocusFromIssueFamily(normalizedFamily)
        : (finding.focus || scopeFocus || 'grammar');

    const trimmedReplacement = typeof finding.replacementText === 'string' && finding.replacementText.trim()
        ? finding.replacementText.trim()
        : undefined;

    let kind: WritingSuggestionKind = finding.kind;
    let replacementText: string | undefined = trimmedReplacement;

    if (scopeKind === 'comment') {
        kind = 'comment';
        replacementText = undefined;
    } else if (scopeKind === 'correction') {
        if (trimmedReplacement) {
            kind = 'correction';
        } else {
            kind = 'comment';
            replacementText = undefined;
        }
    } else if (kind === 'correction' && !trimmedReplacement) {
        kind = 'comment';
        replacementText = undefined;
    } else if (kind === 'comment') {
        replacementText = undefined;
    }

    return {
        ...finding,
        focus,
        kind,
        issueFamily: normalizedFamily || finding.issueFamily,
        replacementText,
    };
}

type SuggestionAttemptResult =
    | {
        success: true;
        data: WritingSuggestionBatchResponse & { scope: WritingSuggestionScope; attemptId: string };
    }
    | {
        success: false;
        error: string;
        errorCode?: AiPortErrorCode;
    };

async function runSuggestionAttempt(
    submissionId: string,
    task: WritingSubmissionTask,
    source: WritingSuggestionGenerationSource,
    runId: string,
    priorFindingsLedger: WritingSuggestionLedgerItem[],
    sentences: SentenceSegment[],
    plan: WritingSuggestionAttemptPlan,
): Promise<SuggestionAttemptResult> {
    const request = buildSuggestionRequest(task, plan.scope, plan.maxFindings, priorFindingsLedger, sentences);
    const attemptId = createAttemptId(plan.scope);
    const result = await runWritingSuggestions(request);

    if (!result.ok || !result.data) {
        const now = Date.now();
        await persistSuggestionArtifact(submissionId, {
            taskNumber: task.taskNumber,
            runId,
            attemptId,
            source,
            scope: plan.scope,
            provider: !result.ok ? result.provider : undefined,
            model: !result.ok ? result.model : undefined,
            promptVersion: WRITING_SUGGESTION_PROMPT_VERSION,
            tokenBudget: plan.tokenBudget,
            rawPrompt: JSON.stringify(request),
            rawResponse: !result.ok ? (result.rawText || result.error || '') : '',
            acceptedFindingsCount: 0,
            createdAt: now,
            expiresAt: createArtifactExpiresAt(now),
            hasMorePotential: null,
        });
        return {
            success: false,
            error: !result.ok ? (result.message || result.error || 'Suggestion attempt failed.') : 'Suggestion attempt failed.',
            ...(!result.ok ? { errorCode: result.error } : {}),
        };
    }

    const portData = result.data;
    const resultData: WritingSuggestionBatchResponse = {
        ...portData,
        provider: result.meta.provider,
        model: result.meta.model,
        rawPrompt: JSON.stringify(request),
        rawResponse: result.text,
        usageMetadata: (result.meta.usage as unknown as Record<string, unknown>) ?? null,
    };

    const findings = (resultData.findings || []).map((finding) => alignFindingToScope(finding, plan.scope));

    return {
        success: true,
        data: {
            ...resultData,
            findings,
            scope: plan.scope,
            attemptId,
        },
    };
}

const generateWritingSuggestionCacheGuarded = withRestoreGuard<Result<WritingSuggestionCacheDoc>>(
    'WritingSuggestionGeneration',
    { success: false, error: 'Writing suggestions are unavailable during restore.' },
)(async (
    submission: WritingSubmission,
    existingCache: WritingSuggestionCacheDoc | null = null,
    options: Required<GenerateTaskSuggestionsOptions>,
) => {
    const task = submission.tasks.find((entry) => entry.taskNumber === options.taskNumber);
    if (!task) {
        return { success: false, error: `Task ${options.taskNumber} not found.` };
    }

    const essayHash = createWritingSuggestionEssayHash(task.essayText);
    const sentences = segmentEssayIntoSentences(task.essayText);

    // Short-circuit empty/whitespace-only essays without burning an AI call
    if (sentences.length === 0) {
        const emptyCache = createBaseCacheDoc(submission, existingCache);
        emptyCache.generatedFromEssayHashByTask = {
            ...emptyCache.generatedFromEssayHashByTask,
            [task.taskNumber]: essayHash,
        };
        const finalized = await finalizeTaskCache(emptyCache, task.taskNumber, {
            status: 'complete',
            acceptedCount: 0,
            hasMorePotential: false,
            taskResult: createEmptyTaskResult(task.taskNumber),
            reviewState: {},
            reviewLinks: {},
            diagnostics: {},
        });
        return { success: true, data: finalized };
    }

    const availability = await getAIAvailability();
    if (!availability.available && !availability.inconclusive) {
        const failedBase = createBaseCacheDoc(submission, existingCache);
        const failMsg = availability.reason || 'AI suggestions are unavailable.';
        const finalized = await finalizeTaskCache(failedBase, task.taskNumber, {
            status: 'failed',
            acceptedCount: 0,
            hasMorePotential: null,
            taskResult: failedBase.perTask[task.taskNumber] || createEmptyTaskResult(task.taskNumber),
            reviewState: failedBase.reviewStateByTask[task.taskNumber] || {},
            diagnostics: failedBase.diagnosticsByTask?.[task.taskNumber] || {},
            error: failMsg,
        });
        return { success: true, data: finalized };
    }

    const runId = createRunId();
    const isFreshForceReset = options.force && options.source === 'force';
    let cache = createBaseCacheDoc(submission, existingCache);
    cache = await writeGeneratingState(cache, task.taskNumber, runId, options.source, options.sessionId, 'combined-scan', essayHash);

    // Explicit Force Regenerate clears stale findings for this task instead of appending onto them;
    // 'continue' ("Generate More") keeps prior findings and passes them in priorFindingsLedger.
    const currentTaskResult = isFreshForceReset ? undefined : cache.perTask[task.taskNumber];
    const currentReviewState = isFreshForceReset ? {} : (cache.reviewStateByTask[task.taskNumber] || {});
    let latestTaskResult = currentTaskResult;
    let latestReviewState = currentReviewState;
    let diagnosticsByBucket: Partial<Record<WritingSuggestionBucketId, WritingSuggestionBucketDiagnostic>> = isFreshForceReset
        ? {}
        : (cache.diagnosticsByTask?.[task.taskNumber] || {});
    const priorFindingsLedger = createSuggestionLedger(currentTaskResult);
    let acceptedCount = 0;

    const combinedAttempt = await runSuggestionAttempt(
        submission.id,
        task,
        options.source,
        runId,
        priorFindingsLedger,
        sentences,
        buildCombinedAttemptPlan(),
    );

    if (combinedAttempt.success && combinedAttempt.data) {
        const normalized = normalizeFindingsForTask(combinedAttempt.data.findings as unknown[], {
            task,
            sentences,
            currentTaskResult,
            currentReviewState,
        });
        acceptedCount = normalized.acceptedCount;
        diagnosticsByBucket = isFreshForceReset
            ? normalized.diagnosticsByBucket
            : mergeBucketDiagnostics(diagnosticsByBucket, normalized.diagnosticsByBucket);
        const appended = appendTaskResult(task, currentTaskResult, normalized, currentReviewState);
        latestTaskResult = appended.taskResult;
        latestReviewState = appended.reviewState;
        const hasMorePotential = combinedAttempt.data.hasMorePotential;
        const now = Date.now();

        await persistSuggestionArtifact(submission.id, {
            taskNumber: task.taskNumber,
            runId,
            attemptId: combinedAttempt.data.attemptId,
            source: options.source,
            scope: combinedAttempt.data.scope,
            provider: combinedAttempt.data.provider,
            model: combinedAttempt.data.model,
            promptVersion: WRITING_SUGGESTION_PROMPT_VERSION,
            tokenBudget: WRITING_SUGGESTION_COMBINED_TOKEN_BUDGET,
            rawPrompt: combinedAttempt.data.rawPrompt,
            rawResponse: combinedAttempt.data.rawResponse,
            repairedParsedJson: combinedAttempt.data.repairedParsedJson,
            acceptedFindingsCount: normalized.acceptedCount,
            droppedByReason: normalized.droppedByReason,
            finishReason: combinedAttempt.data.finishReason,
            usageMetadata: combinedAttempt.data.usageMetadata,
            hasMorePotential,
            createdAt: now,
            expiresAt: createArtifactExpiresAt(now),
        });

        cache = await finalizeTaskCache(cache, task.taskNumber, {
            status: 'complete',
            acceptedCount,
            hasMorePotential,
            taskResult: latestTaskResult,
            reviewState: latestReviewState,
            ...(isFreshForceReset ? { reviewLinks: {} } : {}),
            diagnostics: diagnosticsByBucket,
        });
        return { success: true, data: cache };
    }

    // Terminal / non-retryable gateway errors (rate_limited, denied, unavailable, too_large,
    // invalid_request, blocked) must short-circuit immediately instead of fanning out 4x.
    if (!combinedAttempt.success && combinedAttempt.errorCode && NON_RETRYABLE_SUGGESTION_ERRORS.has(combinedAttempt.errorCode)) {
        cache = await finalizeTaskCache(cache, task.taskNumber, {
            status: 'failed',
            acceptedCount: 0,
            hasMorePotential: null,
            taskResult: cache.perTask[task.taskNumber] || createEmptyTaskResult(task.taskNumber),
            reviewState: cache.reviewStateByTask[task.taskNumber] || {},
            diagnostics: cache.diagnosticsByTask?.[task.taskNumber] || {},
            error: combinedAttempt.error,
        });
        return { success: true, data: cache };
    }

    // Combined attempt failed with a retryable output/truncation error -> fall back sequentially
    // across the 4 focused quadrants, updating ledger, diagnostics sums, and lease heartbeats after EACH quadrant.
    cache = await updateRunHeartbeat(cache, task.taskNumber, 'split-retry', acceptedCount);
    const splitPlans = buildSplitAttemptPlans();
    let failedQuadrants = 0;
    let successfulQuadrants = 0;
    let hasTrustworthyContinuationSignal = false;
    let aggregatedHasMorePotential = false;
    let lastError = (!combinedAttempt.success ? combinedAttempt.error : null) || 'Suggestion generation failed.';

    for (let planIdx = 0; planIdx < splitPlans.length; planIdx += 1) {
        const plan = splitPlans[planIdx]!;
        let attemptResult: SuggestionAttemptResult;
        try {
            attemptResult = await runSuggestionAttempt(
                submission.id,
                task,
                options.source,
                runId,
                createSuggestionLedger(latestTaskResult),
                sentences,
                plan,
            );
        } catch (err) {
            failedQuadrants += 1;
            lastError = err instanceof Error ? err.message : lastError;
            continue;
        }

        if (!attemptResult.success) {
            lastError = attemptResult.error || lastError;
            if (attemptResult.errorCode && NON_RETRYABLE_SUGGESTION_ERRORS.has(attemptResult.errorCode)) {
                failedQuadrants += splitPlans.length - planIdx;
                break;
            }
            failedQuadrants += 1;
            cache = await updateRunHeartbeat(cache, task.taskNumber, `split-${plan.scope}`, acceptedCount);
            continue;
        }

        successfulQuadrants += 1;
        const attempt = attemptResult.data;
        const normalized = normalizeFindingsForTask(attempt.findings as unknown[], {
            task,
            sentences,
            currentTaskResult: latestTaskResult,
            currentReviewState: latestReviewState,
        });
        acceptedCount += normalized.acceptedCount;
        diagnosticsByBucket = mergeBucketDiagnostics(diagnosticsByBucket, normalized.diagnosticsByBucket);
        const appended = appendTaskResult(task, latestTaskResult, normalized, latestReviewState);
        latestTaskResult = appended.taskResult;
        latestReviewState = appended.reviewState;

        if (typeof attempt.hasMorePotential === 'boolean') {
            hasTrustworthyContinuationSignal = true;
            aggregatedHasMorePotential = aggregatedHasMorePotential || attempt.hasMorePotential;
        }

        const now = Date.now();
        await persistSuggestionArtifact(submission.id, {
            taskNumber: task.taskNumber,
            runId,
            attemptId: attempt.attemptId,
            source: options.source,
            scope: attempt.scope,
            provider: attempt.provider,
            model: attempt.model,
            promptVersion: WRITING_SUGGESTION_PROMPT_VERSION,
            tokenBudget: WRITING_SUGGESTION_SPLIT_TOKEN_BUDGET,
            rawPrompt: attempt.rawPrompt,
            rawResponse: attempt.rawResponse,
            repairedParsedJson: attempt.repairedParsedJson,
            acceptedFindingsCount: normalized.acceptedCount,
            droppedByReason: normalized.droppedByReason,
            finishReason: attempt.finishReason,
            usageMetadata: attempt.usageMetadata,
            hasMorePotential: attempt.hasMorePotential,
            createdAt: now,
            expiresAt: createArtifactExpiresAt(now),
        });

        cache = await updateRunHeartbeat(cache, task.taskNumber, `split-${plan.scope}`, acceptedCount);
    }

    const allQuadrantsFailed = successfulQuadrants === 0;
    const finalStatus: WritingSuggestionTaskRunState['status'] = allQuadrantsFailed
        ? 'failed'
        : (failedQuadrants > 0 ? 'incomplete' : 'complete');
    const finalError = allQuadrantsFailed
        ? lastError
        : (failedQuadrants > 0 ? 'Some suggestion categories could not be completed. Available findings were saved.' : undefined);
    const hasMorePotential = allQuadrantsFailed
        ? null
        : (hasTrustworthyContinuationSignal ? aggregatedHasMorePotential : null);

    cache = await finalizeTaskCache(cache, task.taskNumber, {
        status: finalStatus,
        acceptedCount,
        hasMorePotential,
        taskResult: latestTaskResult || createEmptyTaskResult(task.taskNumber),
        reviewState: latestReviewState,
        ...(isFreshForceReset ? { reviewLinks: {} } : {}),
        diagnostics: diagnosticsByBucket,
        error: finalError,
    });

    return { success: true, data: cache };
});

export async function getOrCreateWritingSuggestionCache(
    submission: WritingSubmission,
    options: GenerateTaskSuggestionsOptions = { taskNumber: submission.tasks[0]?.taskNumber || 1 },
): Promise<Result<WritingSuggestionCacheDoc>> {
    const source = options.source || (options.force ? 'force' : 'open');
    const sessionId = options.sessionId || `ws-session-${Math.random().toString(36).slice(2, 10)}`;
    let existing = await getWritingSuggestionCache(submission.id);
    if (existing) {
        existing = await recoverStaleRunIfNeeded(existing, options.taskNumber);
    }

    const task = submission.tasks.find((entry) => entry.taskNumber === options.taskNumber);
    const currentEssayHash = createWritingSuggestionEssayHash(task?.essayText || '');

    // Respect live non-stale generating leases from another tab/session so we never duplicate paid LLM runs
    const activeRunState = existing?.runStateByTask?.[options.taskNumber];
    if (
        existing
        && activeRunState?.status === 'generating'
        && !isRunStateStale(activeRunState)
        && activeRunState.lease?.ownerSessionId !== sessionId
    ) {
        return { success: true, data: existing };
    }

    if (!options.force && existing) {
        const cachedEssayHash = existing.generatedFromEssayHashByTask?.[options.taskNumber];
        const hasTaskData = Boolean(existing.perTask?.[options.taskNumber]);
        if (cachedEssayHash === currentEssayHash && hasTaskData && activeRunState?.status !== 'generating') {
            return { success: true, data: existing };
        }
    }

    return generateWritingSuggestionCacheGuarded(submission, existing, {
        taskNumber: options.taskNumber,
        force: options.force ?? false,
        source,
        sessionId,
    });
}

export async function updateWritingSuggestionReviewStatus(
    submissionId: string,
    taskNumber: 1 | 2,
    reviewKey: string,
    status: WritingSuggestionReviewStatus,
    reviewLink?: WritingSuggestionReviewLink | null,
): Promise<Result<WritingSuggestionCacheDoc>> {
    const existing = await getWritingSuggestionCache(submissionId);
    if (!existing) {
        return { success: false, error: 'Suggestion cache not found.' };
    }

    const now = Date.now();
    const nextTaskReviewState: Record<string, WritingSuggestionReviewStatus> = {
        ...(existing.reviewStateByTask?.[taskNumber] || {}),
        [reviewKey]: status,
    };

    const nextTaskReviewLinks: Record<string, WritingSuggestionReviewLink> = {
        ...(existing.reviewLinksByTask?.[taskNumber] || {}),
    };
    if (reviewLink === null) {
        delete nextTaskReviewLinks[reviewKey];
    } else if (reviewLink) {
        nextTaskReviewLinks[reviewKey] = reviewLink;
    }

    const taskResult = existing.perTask[taskNumber];
    const nextTaskResult = taskResult
        ? applyReviewStateToTaskResult(taskResult, nextTaskReviewState)
        : taskResult;

    const next: WritingSuggestionCacheDoc = {
        ...existing,
        updatedAt: now,
        reviewStateByTask: {
            ...existing.reviewStateByTask,
            [taskNumber]: nextTaskReviewState,
        },
        reviewLinksByTask: {
            ...(existing.reviewLinksByTask || {}),
            [taskNumber]: nextTaskReviewLinks,
        },
        perTask: nextTaskResult
            ? {
                ...existing.perTask,
                [taskNumber]: nextTaskResult,
            }
            : existing.perTask,
    };

    await persistTaskCachePatch(submissionId, {
        submissionId,
        updatedAt: now,
        reviewStateByTask: { [taskNumber]: nextTaskReviewState },
        reviewLinksByTask: { [taskNumber]: nextTaskReviewLinks },
        ...(nextTaskResult ? { perTask: { [taskNumber]: nextTaskResult } } : {}),
    });

    return { success: true, data: next };
}

import type { ListeningV2ImportIssue } from './listeningV2Import.types';
import { formatSourceTermImportErrors } from './listeningV2ImportFixPrompt';
import type { ListeningV2ImportPartCheckpoint } from './listeningV2ImportSession';

export const MAX_LISTENING_V2_PART_RETRIES = 2;
export type ListeningV2FailureCategory = 'layout_schema' | 'question_range' | 'truncated' | 'source_ocr' | 'transient' | 'quota_or_rate' | 'external_visual';
export type ListeningV2RetryStrategy = 'initial' | 'targeted-repair' | 'clean-slate-rebuild' | 'source-edited';
export type ListeningV2SolutionKind = 'retry_alternate' | 'retry_transient' | 'edit_part_source' | 'apply_ready_parts' | 'external_ai';
export interface ListeningV2RecoverySolution { readonly kind: ListeningV2SolutionKind; readonly label: string; readonly detail: string; readonly primary?: boolean; }
export interface ListeningV2PartBriefing {
  readonly category: ListeningV2FailureCategory; readonly headline: string; readonly summary: string; readonly triedSummary: string;
  readonly retryAllowed: boolean; readonly retriesUsed: number; readonly maxRetries: number; readonly retriesRemaining: number;
  readonly nextStrategy: ListeningV2RetryStrategy | null; readonly nextRetryLabel: string | null; readonly canEditSource: boolean;
  readonly showExternalAi: boolean; readonly solutions: readonly ListeningV2RecoverySolution[]; readonly technicalDetail?: string;
}

const QUESTION_CODES = new Set(['missing_question_numbers', 'unexpected_question_numbers', 'duplicate_question_number', 'non_contiguous_questions', 'non_contiguous_question_numbers', 'out_of_range_questions', 'question_count_mismatch', 'evidence_check_failed']);
const TRANSIENT_CODES = new Set(['ai_timeout', 'ai_busy', 'network_error', 'ai_unavailable', 'worker_unconfigured']);
const QUOTA_CODES = new Set(['ai_quota_exhausted', 'rate_limited', 'restore_in_progress', 'teacher_required', 'body_too_large']);

export function classifyListeningV2PartFailure(checkpoint: ListeningV2ImportPartCheckpoint): ListeningV2FailureCategory {
  if (checkpoint.routingHint?.route === 'external-ai') return 'external_visual';
  const code = checkpoint.errorCode ?? '';
  if (QUOTA_CODES.has(code)) return 'quota_or_rate';
  if (TRANSIENT_CODES.has(code)) return 'transient';
  if (code === 'ai_incomplete') return 'truncated';
  const source = checkpoint.sourceText.trim();
  if (source.length < 25 || (code === 'empty_group_questions' && !/(?:\bQ(?:uestion)?\s*\d+\b|\b\d+\s*[-–—]\s*\d+\b)/i.test(source))) return 'source_ocr';
  if (QUESTION_CODES.has(code) || checkpoint.issues?.some((issue) => QUESTION_CODES.has(issue.code) || /question\s*(?:number|range)/i.test(issue.code))) return 'question_range';
  return 'layout_schema';
}

function compactLines(issues: readonly ListeningV2ImportIssue[], errorMessage?: string): readonly string[] {
  const lines = issues.length > 0 ? formatSourceTermImportErrors(issues) : [errorMessage?.trim() || 'The previous response did not match the required JSON structure.'];
  return lines.map((line) => line.slice(0, 280)).filter(Boolean).slice(0, 10);
}

export function buildEscalatingRepairRequest(input: { readonly partNumber: number; readonly issues: readonly ListeningV2ImportIssue[]; readonly errorCode?: string; readonly errorMessage?: string; readonly expectedQuestions?: { readonly start: number; readonly end: number }; readonly strategy: 'targeted-repair' | 'clean-slate-rebuild'; readonly previousRawOutput?: string }): { readonly repairErrors: readonly string[]; readonly previousOutput?: string } {
  const code = input.errorCode ?? input.issues[0]?.code ?? '';
  const base = compactLines(input.issues, input.errorMessage);
  if (input.strategy === 'targeted-repair') {
    const lines = [...base];
    if (code === 'invalid_note_block' || code === 'note_heading_has_blank') lines.push('Note blocks require exact JSON keys {"kind":"heading"|"subheading"|"bullet","indent":0|1|2,"template":"..."}. Always include integer indent (0 for headings) and use "bullet" for every line with {{N}}.');
    if (code === 'invalid_table_cell') lines.push('Table cells require {"role":"header"|"body","template":"..."}.');
    return { repairErrors: lines.map((line) => line.slice(0, 280)).slice(0, 10), ...(code !== 'ai_incomplete' && input.previousRawOutput?.trim() ? { previousOutput: input.previousRawOutput.trim().slice(0, 24000) } : {}) };
  }
  const checkpoint: ListeningV2ImportPartCheckpoint = { partNumber: input.partNumber as ListeningV2ImportPartCheckpoint['partNumber'], sourceText: '', status: 'failed', attempts: 0 };
  const category = classifyListeningV2PartFailure({ ...checkpoint, errorCode: code, errorMessage: input.errorMessage, issues: input.issues, sourceText: input.expectedQuestions ? `Questions ${input.expectedQuestions.start}-${input.expectedQuestions.end} are present in the supplied source.` : 'The supplied source contains enough text for this diagnostic.' });
  let directive = `Previous repair anchored on invalid layout. Rebuild Part ${input.partNumber} cleanly from scratch using the simplest valid IELTS taskType matching the source; use indent 0 for headings and 0 or 1 for bullets, omit optional notes/title verbosity, and return ONLY compact valid lisv2-import-v1 JSON.`;
  if (category === 'question_range') directive = `Previous repair missed printed question numbers. Rebuild Part ${input.partNumber} cleanly from scratch and include every printed question Q${input.expectedQuestions?.start ?? '?'}-${input.expectedQuestions?.end ?? '?'} exactly once as {{N}} in order.`;
  else if (category === 'transient') directive = `Return ONLY compact valid lisv2-import-v1 JSON for Part ${input.partNumber} and omit optional verbosity so generation finishes quickly.`;
  return { repairErrors: [directive, ...base].map((line) => line.slice(0, 280)).slice(0, 10) };
}

export function buildListeningV2PartBriefing(checkpoint: ListeningV2ImportPartCheckpoint, context: { readonly readyCount: number; readonly totalParts: number }): ListeningV2PartBriefing {
  const category = classifyListeningV2PartFailure(checkpoint);
  const retriesUsed = Math.min(MAX_LISTENING_V2_PART_RETRIES, checkpoint.retriesUsed ?? 0);
  const retriesRemaining = Math.max(0, MAX_LISTENING_V2_PART_RETRIES - retriesUsed);
  const retryAllowed = retriesRemaining > 0 && !['quota_or_rate', 'external_visual', 'source_ocr'].includes(category);
  const nextStrategy = !retryAllowed ? null : category === 'transient' || checkpoint.lastStrategy === 'targeted-repair' || retriesUsed >= 1 ? 'clean-slate-rebuild' : 'targeted-repair';
  const canEditSource = Boolean(checkpoint.sourceText.trim()) && !checkpoint.editedSourceRetryUsed && (category === 'source_ocr' || category === 'question_range' || (!retryAllowed && category === 'layout_schema'));
  const nextRetryLabel = retryAllowed ? nextStrategy === 'clean-slate-rebuild' && category !== 'transient' ? `Try alternate rebuild (${retriesRemaining} left)` : `Retry Part ${checkpoint.partNumber} (${retriesRemaining} left)` : null;
  const headline = category === 'external_visual'
    ? `Part ${checkpoint.partNumber} contains a visual map or diagram.`
    : category === 'truncated'
      ? `Part ${checkpoint.partNumber} was too long for one pass.`
      : category === 'question_range'
        ? `Part ${checkpoint.partNumber} needs its question numbers checked.`
        : category === 'source_ocr'
          ? `Part ${checkpoint.partNumber} source text is too unclear.`
          : category === 'transient'
            ? `Part ${checkpoint.partNumber} could not finish right now.`
            : category === 'quota_or_rate'
              ? `Part ${checkpoint.partNumber} could not use the in-app AI budget.`
              : `Part ${checkpoint.partNumber} needs a cleaner layout.`;
  const summary = category === 'external_visual'
    ? 'Maps, plans, and diagrams need visual inspection — import ready Parts now or use External AI for this Part.'
    : category === 'truncated'
      ? 'The AI response cut off before completing Part JSON.'
      : category === 'question_range'
        ? 'The extracted structure did not preserve the printed question range.'
        : category === 'source_ocr'
          ? 'There is too little readable source text to safely rebuild this Part.'
          : category === 'transient'
            ? 'The AI service did not complete the extraction.'
            : category === 'quota_or_rate'
              ? 'Daily in-app AI limit was reached before this Part could finish.'
              : 'The AI response did not match the required Listening V2 structure.';
  const triedSummary = `We kept ${context.readyCount} of ${context.totalParts} ready Part${context.readyCount === 1 ? '' : 's'} and will not send those Parts again. ${checkpoint.attempts > 1 ? `Part ${checkpoint.partNumber} has already been attempted ${checkpoint.attempts} times.` : 'The initial extraction has been attempted.'}`;
  const solutions: ListeningV2RecoverySolution[] = [];
  if (context.readyCount > 0) solutions.push({ kind: 'apply_ready_parts', label: `Apply ${context.readyCount} ready Part${context.readyCount === 1 ? '' : 's'}`, detail: 'Keep the Parts that already passed validation.', primary: true });
  if (retryAllowed) solutions.push({ kind: category === 'transient' ? 'retry_transient' : 'retry_alternate', label: nextRetryLabel!, detail: category === 'transient' ? 'Try one bounded recovery call.' : 'Rebuild this Part without repeating the previous repair.' });
  if (canEditSource) solutions.push({ kind: 'edit_part_source', label: `Edit Part ${checkpoint.partNumber} text`, detail: 'Correct OCR or printed question numbers, then run one post-edit extraction.' });
  solutions.push({ kind: 'external_ai', label: `Fix Part ${checkpoint.partNumber} with External AI`, detail: 'Use the diagnostic issues to request a compact JSON repair in another AI tool.' });
  const technicalDetail = [checkpoint.errorCode, checkpoint.errorMessage].filter(Boolean).join(' — ').slice(0, 500) || undefined;
  return { category, headline, summary, triedSummary, retryAllowed, retriesUsed, maxRetries: MAX_LISTENING_V2_PART_RETRIES, retriesRemaining, nextStrategy, nextRetryLabel, canEditSource, showExternalAi: true, solutions, ...(technicalDetail ? { technicalDetail } : {}) };
}

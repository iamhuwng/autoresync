import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { collectListeningV2ImportGroupOwners } from './listeningV2ImportGroupCompiler';
import type { ListeningV2ImportAnswerOwner } from './listeningV2ImportAnswerCompiler';
import {
  extractExplicitMultiSelectRanges,
  extractQuestionRangeLedger,
  extractSuppliedAnswerKeyQuestionNumbers,
  getIeltsPartPriorRange,
} from './listeningV2ImportSourceZones';
import type {
  ListeningV2ImportAnswerEntry,
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
} from './listeningV2Import.types';

export interface ListeningV2PartEvidenceResult {
  readonly ok: boolean;
  readonly questionNumbers: readonly number[];
  readonly unboundAnswerKeyNumbers: readonly number[];
  readonly issues: readonly ListeningV2ImportIssue[];
  readonly warnings: readonly ListeningV2ImportIssue[];
}

function parseAnswerKeyNumbers(key: string): number[] | null {
  const single = /^(\d{1,2})$/.exec(key.trim());
  if (single) return [Number(single[1])];
  const range = /^(\d{1,2})\s*[-–—]\s*(\d{1,2})$/.exec(key.trim());
  if (range) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (end >= start && end - start <= 3) {
      const nums: number[] = [];
      for (let q = start; q <= end; q += 1) nums.push(q);
      return nums;
    }
  }
  return null;
}

function hasBoundAnswer(entry: ListeningV2ImportAnswerEntry | undefined): boolean {
  if (!entry) return false;
  if (Array.isArray(entry.accepted) && entry.accepted.some((a) => a.trim().length > 0)) return true;
  return Boolean(
    Array.isArray(entry.groups) &&
      entry.groups.length > 0 &&
      entry.groups.every((g) => g.some((a) => a.trim().length > 0)),
  );
}

function checkQuestionCoverage(input: {
  readonly partNumber: ListeningV2PartNumber;
  readonly questionNumbers: readonly number[];
  readonly ownedSet: ReadonlySet<number>;
  readonly ledger: { readonly start: number; readonly end: number } | null;
  readonly issues: ListeningV2ImportIssue[];
  readonly warnings: ListeningV2ImportIssue[];
}): void {
  const { partNumber, questionNumbers, ownedSet, ledger, issues, warnings } = input;
  if (questionNumbers.length === 0) {
    issues.push({ path: '$.parts[0].groups', code: 'empty_part_questions', partNumber, message: `Part ${partNumber} produced 0 scored questions.`, severity: 'error' });
  } else {
    for (let i = 1; i < questionNumbers.length; i += 1) {
      if (questionNumbers[i]! !== questionNumbers[i - 1]! + 1) {
        issues.push({
          path: '$.parts[0].groups', code: 'non_contiguous_question_numbers', partNumber, severity: 'error',
          message: `Part ${partNumber} question numbers must be contiguous (found ${questionNumbers[i - 1]} followed by ${questionNumbers[i]}).`,
        });
        break;
      }
    }
  }

  if (ledger) {
    const missingFromSource: number[] = [];
    for (let q = ledger.start; q <= ledger.end; q += 1) {
      if (!ownedSet.has(q)) missingFromSource.push(q);
    }
    const extraOutOfRange = questionNumbers.filter((q) => q < ledger.start || q > ledger.end);
    if (missingFromSource.length > 0) {
      issues.push({
        path: '$.parts[0].groups', code: 'incomplete_question_coverage', partNumber, questionNumbers: missingFromSource, severity: 'error',
        message: `Part ${partNumber} expected questions ${ledger.start}-${ledger.end}, missing [${missingFromSource.join(', ')}].`,
      });
    }
    if (extraOutOfRange.length > 0) {
      issues.push({
        path: '$.parts[0].groups', code: 'unexpected_extra_questions', partNumber, questionNumbers: extraOutOfRange, severity: 'error',
        message: `Part ${partNumber} returned unexpected question(s) [${extraOutOfRange.join(', ')}] outside source range ${ledger.start}-${ledger.end}.`,
      });
    }
  } else if (questionNumbers.length > 0) {
    const prior = getIeltsPartPriorRange(partNumber);
    const first = questionNumbers[0]!;
    const last = questionNumbers[questionNumbers.length - 1]!;
    if (first !== prior.start || last !== prior.end) {
      warnings.push({
        path: '$.parts[0].groups', code: 'ielts_part_prior_mismatch', partNumber, severity: 'warning',
        message: `Part ${partNumber} contains questions ${first}-${last} (standard IELTS Part ${partNumber} is ${prior.start}-${prior.end}). Verify if this is a non-standard practice set.`,
      });
    }
  }
}

function checkAnswerKeyCoverage(input: {
  readonly partNumber: ListeningV2PartNumber;
  readonly answerKey: Readonly<Record<string, ListeningV2ImportAnswerEntry>>;
  readonly questionNumbers: readonly number[];
  readonly ownedSet: ReadonlySet<number>;
  readonly ledger: { readonly start: number; readonly end: number } | null;
  readonly suppliedAnswerKeyText?: string;
  readonly strictSinglePartKeys: boolean;
  readonly warnings: ListeningV2ImportIssue[];
}): readonly number[] {
  const { partNumber, answerKey, questionNumbers, ownedSet, ledger, suppliedAnswerKeyText, strictSinglePartKeys, warnings } = input;
  const bound = new Set<number>();
  const extraneousKeys: number[] = [];

  for (const [key, entry] of Object.entries(answerKey)) {
    const nums = parseAnswerKeyNumbers(key);
    if (!nums || nums.some((q) => !ownedSet.has(q))) {
      if (strictSinglePartKeys) {
        if (nums) extraneousKeys.push(...nums.filter((q) => !ownedSet.has(q)));
        else extraneousKeys.push(-1);
      }
      continue;
    }
    if (hasBoundAnswer(entry)) for (const q of nums) bound.add(q);
  }

  if (strictSinglePartKeys && extraneousKeys.length > 0) {
    const validNums = extraneousKeys.filter((n) => n > 0);
    warnings.push({
      path: '$.answerKey', code: 'extraneous_answer_key_out_of_part', partNumber, severity: 'warning',
      message: validNums.length > 0
        ? `Part ${partNumber} answerKey includes question(s) [${validNums.join(', ')}] outside this Part's owned questions (ignored).`
        : `Part ${partNumber} answerKey includes keys outside this Part's owned questions (ignored).`,
    });
  }

  const unboundAnswerKeyNumbers: number[] = [];
  if (suppliedAnswerKeyText?.trim() && (questionNumbers.length > 0 || ledger)) {
    const rangeMin = Math.min(ledger?.start ?? Infinity, questionNumbers.length > 0 ? Math.min(...questionNumbers) : Infinity);
    const rangeMax = Math.max(ledger?.end ?? -Infinity, questionNumbers.length > 0 ? Math.max(...questionNumbers) : -Infinity);
    const suppliedInPart = extractSuppliedAnswerKeyQuestionNumbers(suppliedAnswerKeyText).filter((q) => q >= rangeMin && q <= rangeMax);
    for (const q of suppliedInPart) if (!bound.has(q)) unboundAnswerKeyNumbers.push(q);
    if (unboundAnswerKeyNumbers.length > 0) {
      warnings.push({
        path: '$.answerKey', code: 'unbound_supplied_answer_key', partNumber, questionNumbers: unboundAnswerKeyNumbers, severity: 'warning',
        message: `Supplied answer key question(s) [${unboundAnswerKeyNumbers.join(', ')}] were not bound in answerKey for Part ${partNumber}.`,
      });
    }
  }
  return unboundAnswerKeyNumbers;
}

function checkMultiSelectOwnership(input: {
  readonly partNumber: ListeningV2PartNumber;
  readonly owners: readonly ListeningV2ImportAnswerOwner[];
  readonly sourceText?: string;
  readonly issues: ListeningV2ImportIssue[];
}): void {
  const expectedRanges = extractExplicitMultiSelectRanges(input.sourceText);
  for (const range of expectedRanges) {
    const expectedNums = Array.from(
      { length: range.selectionLimit },
      (_, idx) => range.start + idx,
    );
    const hasExactOwner = input.owners.some(
      (owner) =>
        owner.taskType === 'multiple-select'
        && owner.selectionLimit === range.selectionLimit
        && owner.questionNumbers.length === expectedNums.length
        && owner.questionNumbers.every((q, i) => q === expectedNums[i]),
    );
    if (!hasExactOwner) {
      input.issues.push({
        path: '$.parts[0].groups',
        code: 'multi_select_ownership_mismatch',
        partNumber: input.partNumber,
        questionNumbers: expectedNums,
        severity: 'error',
        message: `Source Questions ${range.start}-${range.end} explicitly requires a single "multiple-select" group (selectionLimit: ${range.selectionLimit}); do not split it into separate single-choice items.`,
      });
    }
  }
}

/** Post-AI evidence check (§4.5 v3.1) — runs on every checkpoint regardless of origin. */
export function checkListeningV2PartEvidence(input: {
  readonly partNumber: ListeningV2PartNumber;
  readonly compiledPartIr: ListeningV2ImportIRv1;
  readonly sourceText?: string;
  readonly expectedRange?: { readonly start: number; readonly end: number } | null;
  readonly suppliedAnswerKeyText?: string;
  readonly strictSinglePartKeys?: boolean;
}): ListeningV2PartEvidenceResult {
  const issues: ListeningV2ImportIssue[] = [];
  const warnings: ListeningV2ImportIssue[] = [];
  const { partNumber, compiledPartIr, sourceText, suppliedAnswerKeyText } = input;
  const strictSinglePartKeys = input.strictSinglePartKeys !== false;

  const part = compiledPartIr.parts.find((p) => p.partNumber === partNumber);
  if (!part || (strictSinglePartKeys && compiledPartIr.parts.length !== 1)) {
    issues.push({ path: '$.parts', code: 'part_number_mismatch', partNumber, message: `Expected Part ${partNumber} in the extracted output.`, severity: 'error' });
    return { ok: false, questionNumbers: [], unboundAnswerKeyNumbers: [], issues, warnings };
  }

  const owners: ListeningV2ImportAnswerOwner[] = [];
  part.groups.forEach((group, gi) => collectListeningV2ImportGroupOwners(group, `$.parts[0].groups[${gi}]`, owners));
  const questionNumbers = owners.flatMap((o) => [...o.questionNumbers]);
  const ownedSet = new Set(questionNumbers);
  const ledger = input.expectedRange ?? extractQuestionRangeLedger(sourceText);

  checkQuestionCoverage({ partNumber, questionNumbers, ownedSet, ledger, issues, warnings });
  checkMultiSelectOwnership({ partNumber, owners, sourceText, issues });
  const unboundAnswerKeyNumbers = checkAnswerKeyCoverage({
    partNumber, answerKey: compiledPartIr.answerKey, questionNumbers, ownedSet, ledger, suppliedAnswerKeyText, strictSinglePartKeys, warnings,
  });

  return { ok: issues.length === 0, questionNumbers, unboundAnswerKeyNumbers, issues, warnings };
}

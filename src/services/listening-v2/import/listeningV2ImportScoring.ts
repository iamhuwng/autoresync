import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { normalizeListeningAnswerText } from '../listeningV2TextNormalization';
import { collectListeningV2ImportGroupOwners } from './listeningV2ImportGroupCompiler';
import type { ListeningV2ImportAnswerOwner } from './listeningV2ImportAnswerCompiler';
import type { ListeningV2SourceChannel } from './listeningV2ImportSourceZones';
import type {
  ListeningV2ImportGroup,
  ListeningV2ImportIRv1,
  ListeningV2ImportOptionItem,
} from './listeningV2Import.types';

export interface ListeningV2GoldFixture {
  readonly id: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly tags: readonly string[];
  readonly sourceChannel: ListeningV2SourceChannel;
  readonly expectedRange: { readonly start: number; readonly end: number };
  readonly hasAudioscriptZone?: boolean;
  readonly missingKeyExpected?: boolean;
  readonly expectedRoute?: 'in-app' | 'external-ai';
  readonly sourceText: string;
  readonly answerKeyText: string;
  readonly goldIr: ListeningV2ImportIRv1;
}

export interface ListeningV2ImportFieldScore {
  readonly questionCoverage: number;
  readonly extraQuestionCount: number;
  readonly taskTypeAccuracy: number;
  readonly blankPlacementAccuracy: number;
  readonly optionBankEquality: number;
  readonly metadataAccuracy: number;
  readonly answerBindingExactness: number;
  readonly instructionCleanliness: number;
  readonly structuralFidelity: number;
}

const DIRTY_INSTRUCTION_RE =
  /(?:\*\*|__|<\/?[a-z][^>]*>|^\s*Questions?\s+\d{1,2}|NO\s+MORE\s+THAN\s+(?:TWO|THREE)\s+WORDS|ONE\s+WORD\s+(?:ONLY|AND\/OR)|A\s+NUMBER\s+ONLY)/i;

function indexGroupByQuestion(ir: ListeningV2ImportIRv1): Map<number, ListeningV2ImportGroup> {
  const map = new Map<number, ListeningV2ImportGroup>();
  for (const part of ir.parts) {
    part.groups.forEach((group, gi) => {
      const owners: ListeningV2ImportAnswerOwner[] = [];
      collectListeningV2ImportGroupOwners(group, `$.parts[0].groups[${gi}]`, owners);
      for (const owner of owners) {
        for (const q of owner.questionNumbers) map.set(q, group);
      }
    });
  }
  return map;
}

function getGroupOptionSignature(group: ListeningV2ImportGroup, q: number): string | null {
  const format = (opts?: readonly ListeningV2ImportOptionItem[]) =>
    opts
      ? opts
          .map((o) => `${o.label.trim().toUpperCase()}:${normalizeListeningAnswerText(o.text)}`)
          .sort()
          .join('|')
      : null;

  switch (group.taskType) {
    case 'multiple-choice':
      return format(group.items.find((it) => it.questionNumber === q)?.options);
    case 'multiple-select':
    case 'matching':
    case 'summary-completion-list':
    case 'flowchart-completion-list':
      return format(group.options);
    case 'visual-labelling':
      return group.presentation === 'text-entry' ? null : format(group.options);
    default:
      return null;
  }
}

function getGroupMetadataSignature(group: ListeningV2ImportGroup): string {
  const wl = 'wordLimitRule' in group ? (group.wordLimitRule ?? 'none') : 'na';
  const reuse = 'allowReuse' in group ? String(Boolean(group.allowReuse)) : 'na';
  const sel = group.taskType === 'multiple-select' ? String(group.selectionLimit) : 'na';
  const pres = group.taskType === 'visual-labelling' ? group.presentation : 'na';
  return `${wl}|${reuse}|${sel}|${pres}`;
}

function getBlankLocationByQuestion(group: ListeningV2ImportGroup): Map<number, string> | null {
  const out = new Map<number, string>();
  const scan = (tmpl: string, slotSig: string) => {
    for (const m of tmpl.matchAll(/\{\{\s*(?:[Qq]\s*)?([1-9]\d*)\s*\}\}/g)) {
      out.set(Number(m[1]), slotSig);
    }
  };
  switch (group.taskType) {
    case 'form-completion':
      group.rows.forEach((r, ri) => [r.label, r.template].forEach((tmpl) => scan(tmpl, `form:r${ri}:${normalizeListeningAnswerText(r.label)}`)));
      return out;
    case 'note-completion':
      group.blocks.forEach((b, bi) => scan(b.template, `note:b${bi}:${b.kind}:${b.indent}`));
      return out;
    case 'table-completion':
      group.rows.forEach((row, ri) => row.forEach((c, ci) => scan(c.template, `table:r${ri}:c${ci}:${c.role}`)));
      return out;
    case 'sentence-completion':
      group.items.forEach((it, ii) => scan(it.template, `sentence:i${ii}`));
      return out;
    case 'summary-completion-text':
    case 'summary-completion-list':
      group.paragraphs.forEach((p, pi) => scan(p, `summary:p${pi}`));
      return out;
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      group.steps.forEach((s, si) => scan(s.template, `flowchart:s${si}:${s.isContextOnly ? 'ctx' : 'q'}`));
      return out;
    default:
      return null;
  }
}

function normalizeAnswerEntrySignature(ir: ListeningV2ImportIRv1, q: number): string | null {
  for (const [key, entry] of Object.entries(ir.answerKey)) {
    const trimmed = key.trim();
    const single = /^(\d+)$/.exec(trimmed);
    const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(trimmed);
    const hit =
      (single && Number(single[1]) === q)
      || (range && q >= Number(range[1]) && q <= Number(range[2]));
    if (!hit) continue;
    if (entry.groups && entry.groups.length > 0) {
      return `G:${entry.groups
        .map((g) => g.map((v) => normalizeListeningAnswerText(v)).sort().join(','))
        .sort()
        .join(';')}`;
    }
    if (entry.accepted && entry.accepted.length > 0) {
      return `A:${entry.accepted.map((v) => normalizeListeningAnswerText(v)).sort().join(',')}`;
    }
  }
  return null;
}

/** Field-level structural & answer scorer against a gold `ListeningV2ImportIRv1` (§9.3, §9.6). */
export function scoreListeningV2ImportAgainstGold(
  candidateIr: ListeningV2ImportIRv1,
  goldIr: ListeningV2ImportIRv1,
): ListeningV2ImportFieldScore {
  const goldByQ = indexGroupByQuestion(goldIr);
  const candByQ = indexGroupByQuestion(candidateIr);
  const goldQs = [...goldByQ.keys()].sort((a, b) => a - b);
  const candQs = [...candByQ.keys()];

  const coveredCount = goldQs.filter((q) => candByQ.has(q)).length;
  const extraQuestionCount = candQs.filter((q) => !goldByQ.has(q)).length;
  const questionCoverage = goldQs.length > 0 ? coveredCount / goldQs.length : 1;

  let typeMatches = 0;
  let blankTotal = 0;
  let blankMatches = 0;
  let optionTotal = 0;
  let optionMatches = 0;
  let metaMatches = 0;
  let answerTotal = 0;
  let answerMatches = 0;

  for (const q of goldQs) {
    const gGroup = goldByQ.get(q)!;
    const cGroup = candByQ.get(q);
    const gBlanks = getBlankLocationByQuestion(gGroup);
    if (cGroup && cGroup.taskType === gGroup.taskType) {
      typeMatches += 1;
      if (getGroupMetadataSignature(cGroup) === getGroupMetadataSignature(gGroup)) {
        metaMatches += 1;
      }
      if (gBlanks !== null) {
        blankTotal += 1;
        const cBlanks = getBlankLocationByQuestion(cGroup);
        if (cBlanks && cBlanks.get(q) === gBlanks.get(q)) blankMatches += 1;
      }
    } else if (gBlanks !== null) {
      blankTotal += 1;
    }

    const gOpts = getGroupOptionSignature(gGroup, q);
    if (gOpts !== null) {
      optionTotal += 1;
      if (cGroup && getGroupOptionSignature(cGroup, q) === gOpts) optionMatches += 1;
    }

    const gAns = normalizeAnswerEntrySignature(goldIr, q);
    if (gAns !== null) {
      answerTotal += 1;
      if (normalizeAnswerEntrySignature(candidateIr, q) === gAns) answerMatches += 1;
    }
  }

  const candGroups = candidateIr.parts.flatMap((p) => p.groups);
  const cleanInstructions = candGroups.filter((g) => !DIRTY_INSTRUCTION_RE.test(g.instructions)).length;

  const taskTypeAccuracy = goldQs.length > 0 ? typeMatches / goldQs.length : 1;
  const blankPlacementAccuracy = blankTotal > 0 ? blankMatches / blankTotal : 1;
  const optionBankEquality = optionTotal > 0 ? optionMatches / optionTotal : 1;
  const metadataAccuracy = goldQs.length > 0 ? metaMatches / goldQs.length : 1;
  const answerBindingExactness = answerTotal > 0 ? answerMatches / answerTotal : 1;
  const instructionCleanliness = candGroups.length > 0 ? cleanInstructions / candGroups.length : 1;

  const structuralFidelity = Number(
    ((taskTypeAccuracy + blankPlacementAccuracy + optionBankEquality + metadataAccuracy) / 4).toFixed(4),
  );

  return {
    questionCoverage,
    extraQuestionCount,
    taskTypeAccuracy,
    blankPlacementAccuracy,
    optionBankEquality,
    metadataAccuracy,
    answerBindingExactness,
    instructionCleanliness,
    structuralFidelity,
  };
}

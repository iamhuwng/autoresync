import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2Part,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
  ListeningV2TranscriptSegment,
} from '../../../types/listeningV2.types';
import { validateListeningV2CrossPartAssembly } from '../listeningV2PartAssembly.service';
import {
  validateListeningV2Document,
  type ListeningV2ReviewIssue,
  type ListeningV2ValidationReport,
} from '../listeningV2Validation.service';
import {
  compileListeningV2ImportAnswers,
  type ListeningV2ImportAnswerOwner,
} from './listeningV2ImportAnswerCompiler';
import {
  collectListeningV2ImportGroupOwners,
  compileListeningV2ImportGroup,
  type CompiledOwnerLocation,
} from './listeningV2ImportGroupCompiler';
import { parseListeningV2ImportGroup } from './listeningV2ImportGroupParser';
import { applyListeningV2ImportTextHygiene } from './listeningV2ImportTextHygiene';
import type {
  ListeningV2ImportAnswerReviewItem,
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
  ListeningV2ImportTranscriptSegment,
} from './listeningV2Import.types';

export interface ListeningV2ImportSummary {
  readonly partCount: number;
  readonly groupCount: number;
  readonly questionCount: number;
  readonly missingAnswerCount: number;
  readonly answerReviewCount: number;
  readonly noteCount: number;
  readonly targetSlots: readonly ListeningV2PartNumber[];
}

export type ListeningV2ImportApplyResult =
  | {
      readonly ok: true;
      readonly document: ListeningV2Document;
      readonly validation: ListeningV2ValidationReport;
      readonly assemblyIssues: readonly ListeningV2ReviewIssue[];
      readonly summary: ListeningV2ImportSummary;
      readonly warnings: readonly ListeningV2ImportIssue[];
      readonly answerReviews: readonly ListeningV2ImportAnswerReviewItem[];
      readonly sessionReportIssues: readonly ListeningV2ReviewIssue[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly ListeningV2ImportIssue[];
      readonly warnings: readonly ListeningV2ImportIssue[];
    };

function collectUsedIds(doc: ListeningV2Document): Set<string> {
  const used = new Set<string>();
  for (const part of doc.parts) {
    used.add(part.partId);
    for (const seg of part.transcript ?? []) used.add(seg.segmentId);
  }
  for (const id of Object.keys(doc.taskGroups)) used.add(id);
  for (const id of Object.keys(doc.interactions)) used.add(id);
  for (const id of Object.keys(doc.optionSets)) used.add(id);
  for (const group of Object.values(doc.taskGroups)) {
    if (group.taskType === 'form-completion') {
      for (const row of group.rows) used.add(row.rowId);
    } else if (group.taskType === 'note-completion') {
      for (const blk of group.blocks) used.add(blk.blockId);
    } else if (group.taskType === 'table-completion') {
      for (const row of group.rows) for (const cell of row) used.add(cell.cellId);
    } else if (
      group.taskType === 'flowchart-completion-text'
      || group.taskType === 'flowchart-completion-list'
    ) {
      for (const step of group.steps) used.add(step.stepId);
    }
  }
  return used;
}

function createIdAllocator(used: Set<string>) {
  const counters = new Map<string, number>();
  return (prefix: string): string => {
    let seq = (counters.get(prefix) ?? 0) + 1;
    let candidate = `${prefix}_${seq}`;
    while (used.has(candidate)) {
      seq += 1;
      candidate = `${prefix}_${seq}`;
    }
    counters.set(prefix, seq);
    used.add(candidate);
    return candidate;
  };
}

/** Allocates collision-free `seg_*` IDs checked against all existing IDs in the document. */
export function allocateListeningV2TranscriptSegments(
  doc: ListeningV2Document,
  segments: readonly ListeningV2ImportTranscriptSegment[],
): readonly ListeningV2TranscriptSegment[] {
  const nextId = createIdAllocator(collectUsedIds(doc));
  return segments.map((seg) => ({
    segmentId: nextId('seg'),
    startSeconds: seg.startSeconds,
    ...(seg.endSeconds !== undefined ? { endSeconds: seg.endSeconds } : {}),
    ...(seg.speaker ? { speaker: seg.speaker } : {}),
    text: seg.text,
  }));
}

/**
 * Atomically allocates globally unique `seg_*` IDs across multiple targeted Parts in one pass,
 * returning a single updated `ListeningV2Document` for a single Undo step.
 */
export function allocateListeningV2MultiPartTranscripts(
  doc: ListeningV2Document,
  entries: readonly {
    readonly partNumber: ListeningV2PartNumber;
    readonly segments: readonly ListeningV2ImportTranscriptSegment[];
  }[],
): {
  readonly nextDoc: ListeningV2Document;
  readonly appliedParts: readonly {
    readonly partNumber: ListeningV2PartNumber;
    readonly segments: readonly ListeningV2TranscriptSegment[];
  }[];
} {
  const nextId = createIdAllocator(collectUsedIds(doc));
  const allocatedByPart = new Map<ListeningV2PartNumber, readonly ListeningV2TranscriptSegment[]>();
  const appliedParts: {
    readonly partNumber: ListeningV2PartNumber;
    readonly segments: readonly ListeningV2TranscriptSegment[];
  }[] = [];

  for (const entry of entries) {
    const allocated: ListeningV2TranscriptSegment[] = entry.segments.map((seg) => ({
      segmentId: nextId('seg'),
      startSeconds: seg.startSeconds,
      ...(seg.endSeconds !== undefined ? { endSeconds: seg.endSeconds } : {}),
      ...(seg.speaker ? { speaker: seg.speaker } : {}),
      text: seg.text,
    }));
    allocatedByPart.set(entry.partNumber, allocated);
    appliedParts.push({ partNumber: entry.partNumber, segments: allocated });
  }

  const nextDoc: ListeningV2Document = {
    ...doc,
    parts: doc.parts.map((part) => {
      const replacement = allocatedByPart.get(part.partNumber);
      return replacement ? { ...part, transcript: replacement } : part;
    }) as unknown as ListeningV2Document['parts'],
  };

  return { nextDoc, appliedParts };
}

function buildSessionReportIssues(input: {
  readonly answerReviews: readonly ListeningV2ImportAnswerReviewItem[];
  readonly hygieneWarnings: readonly ListeningV2ImportIssue[];
  readonly notes: readonly string[];
  readonly ownerLocations: ReadonlyMap<string, CompiledOwnerLocation>;
  readonly questionLocations: ReadonlyMap<number, CompiledOwnerLocation>;
  readonly slotBySourcePart: ReadonlyMap<ListeningV2PartNumber, ListeningV2PartNumber>;
  readonly groupIdByPath: ReadonlyMap<string, { partNumber: ListeningV2PartNumber; taskGroupId: string }>;
}): readonly ListeningV2ReviewIssue[] {
  const out: ListeningV2ReviewIssue[] = [];
  for (const rev of input.answerReviews) {
    const loc =
      (rev.ownerKey ? input.ownerLocations.get(rev.ownerKey) : undefined)
      ?? (rev.questionNumbers[0] ? input.questionLocations.get(rev.questionNumbers[0]) : undefined);
    out.push({
      code: 'import-answer-review',
      detailCode: rev.code,
      severity: 'suggestion',
      message: `Import answer review: ${rev.message}`,
      ...(loc ? { partNumber: loc.partNumber, taskGroupId: loc.taskGroupId, interactionId: loc.interactionId } : {}),
    });
  }
  for (const warn of input.hygieneWarnings) {
    const groupPathMatch = /^(\$\.parts\[\d+\]\.groups\[\d+\])/.exec(warn.path);
    const groupLoc = groupPathMatch ? input.groupIdByPath.get(groupPathMatch[1]!) : undefined;
    const mappedPart = warn.partNumber ? input.slotBySourcePart.get(warn.partNumber) : undefined;
    out.push({
      code: 'import-warning',
      detailCode: warn.code,
      severity: 'suggestion',
      message: `Import note: ${warn.message}`,
      ...(groupLoc
        ? { partNumber: groupLoc.partNumber, taskGroupId: groupLoc.taskGroupId }
        : mappedPart
          ? { partNumber: mappedPart }
          : {}),
    });
  }
  for (const rawNote of input.notes) {
    const note = rawNote.trim();
    if (!note) continue;
    const qMatch = /^Q\s*(\d{1,2})\s*[:.\-–—]/i.exec(note);
    const pMatch = /^Part\s*([1-4])\s*[:.\-–—]/i.exec(note);
    const loc = qMatch ? input.questionLocations.get(Number(qMatch[1])) : undefined;
    const partSlot = pMatch ? input.slotBySourcePart.get(Number(pMatch[1]) as ListeningV2PartNumber) : undefined;
    out.push({
      code: 'import-ai-note',
      severity: 'suggestion',
      message: `AI note: ${note}`,
      ...(loc
        ? { partNumber: loc.partNumber, taskGroupId: loc.taskGroupId, interactionId: loc.interactionId }
        : partSlot
          ? { partNumber: partSlot }
          : {}),
    });
  }
  return out;
}

function validateSlotPlanAndOwnership(
  currentDoc: ListeningV2Document,
  rawIr: ListeningV2ImportIRv1,
  ir: ListeningV2ImportIRv1,
  slotPlan: readonly { targetSlot: ListeningV2PartNumber; irPart: ListeningV2ImportIRv1['parts'][number]; sourcePartIndex: number }[],
): { readonly errors: ListeningV2ImportIssue[]; readonly owners: ListeningV2ImportAnswerOwner[] } {
  const errors: ListeningV2ImportIssue[] = [];
  const seenSlots = new Set<number>();
  for (const { targetSlot } of slotPlan) {
    if (seenSlots.has(targetSlot)) {
      errors.push({ path: '$.parts', code: 'duplicate_target_slot', message: `Duplicate target Part slot ${targetSlot} in import payload.`, severity: 'error' });
      continue;
    }
    seenSlots.add(targetSlot);
    const slotPart = currentDoc.parts[targetSlot - 1];
    if (!slotPart) {
      errors.push({ path: '$', code: 'missing_target_slot', message: `Target Part slot ${targetSlot} does not exist.`, severity: 'error' });
      continue;
    }
    if (slotPart.libraryPin) {
      errors.push({ path: '$', code: 'target_slot_pinned', message: `Part ${targetSlot} is pinned to a Library Part. Clear or detach it before importing.`, severity: 'error' });
    } else if (slotPart.taskGroupIds.length > 0) {
      errors.push({ path: '$', code: 'target_slot_not_empty', message: `Part ${targetSlot} already contains question groups. Clear the slot or pick an empty Part.`, severity: 'error' });
    }
  }
  const owners: ListeningV2ImportAnswerOwner[] = [];
  if (errors.length > 0) return { errors, owners };

  const visibleOwners = new Map<number, string>();
  rawIr.parts.forEach((part, pi) => {
    const partQuestions: number[] = [];
    part.groups.forEach((group, gi) => {
      parseListeningV2ImportGroup(group, `$.parts[${pi}].groups[${gi}]`, visibleOwners, partQuestions, errors);
    });
  });
  if (errors.length > 0) return { errors, owners };

  ir.parts.forEach((part, pi) =>
    part.groups.forEach((g, gi) => collectListeningV2ImportGroupOwners(g, `$.parts[${pi}].groups[${gi}]`, owners)),
  );
  return { errors, owners };
}

/**
 * Applies text hygiene (§2.4), compiles two-tier answers (§3.3), and merges a validated
 * `ListeningV2ImportIRv1` into empty target slots of the live Studio document.
 */
export function applyImportToListeningV2Document(
  currentDoc: ListeningV2Document,
  rawIr: ListeningV2ImportIRv1,
  targetIntent: ListeningV2ImportTargetIntent,
): ListeningV2ImportApplyResult {
  if ((targetIntent.mode === 'standalone-part' || targetIntent.mode === 'slot') && rawIr.parts.length !== 1) {
    return {
      ok: false,
      errors: [{
        path: '$.parts',
        code: 'single_part_required',
        message: `Target mode "${targetIntent.mode}" requires exactly 1 Part in the JSON (found ${rawIr.parts.length}).`,
        severity: 'error',
      }],
      warnings: [],
    };
  }

  const hygiene = applyListeningV2ImportTextHygiene(rawIr);
  const ir = hygiene.ir;
  const slotPlan =
    targetIntent.mode === 'standalone-part'
      ? [{ targetSlot: 1 as ListeningV2PartNumber, irPart: ir.parts[0]!, sourcePartIndex: 0 }]
      : targetIntent.mode === 'slot'
        ? [{ targetSlot: targetIntent.targetSlot, irPart: ir.parts[0]!, sourcePartIndex: 0 }]
        : ir.parts.map((irPart, sourcePartIndex) => ({ targetSlot: irPart.partNumber, irPart, sourcePartIndex }));

  const { errors, owners } = validateSlotPlanAndOwnership(currentDoc, rawIr, ir, slotPlan);
  if (errors.length > 0) return { ok: false, errors, warnings: hygiene.warnings };
  const answerResult = compileListeningV2ImportAnswers(owners, ir.answerKey);

  const usedIds = collectUsedIds(currentDoc);
  const nextId = createIdAllocator(usedIds);
  const nextTaskGroups: Record<string, ListeningV2TaskGroup> = { ...currentDoc.taskGroups };
  const nextInteractions: Record<string, ListeningV2Interaction> = { ...currentDoc.interactions };
  const nextOptionSets: Record<string, ListeningV2OptionSet> = { ...currentDoc.optionSets };
  const nextParts: ListeningV2Part[] = [...currentDoc.parts];
  const ownerLocations = new Map<string, CompiledOwnerLocation>();
  const questionLocations = new Map<number, CompiledOwnerLocation>();
  const slotBySourcePart = new Map<ListeningV2PartNumber, ListeningV2PartNumber>();
  const groupIdByPath = new Map<string, { partNumber: ListeningV2PartNumber; taskGroupId: string }>();
  let groupCount = 0;

  for (const { targetSlot, irPart, sourcePartIndex } of slotPlan) {
    slotBySourcePart.set(irPart.partNumber, targetSlot);
    const existingPart = nextParts[targetSlot - 1]!;
    const partId = existingPart.partId || `part-${targetSlot}`;
    const newGroupIds = irPart.groups.map((g, gi) => {
      groupCount += 1;
      const taskGroupId = compileListeningV2ImportGroup(g, {
        partId, slot: targetSlot, nextId, rules: answerResult.rulesByOwnerKey,
        outGroups: nextTaskGroups, outInteractions: nextInteractions, outOptionSets: nextOptionSets,
        outOwnerLocations: ownerLocations, outQuestionLocations: questionLocations,
      });
      groupIdByPath.set(`$.parts[${sourcePartIndex}].groups[${gi}]`, { partNumber: targetSlot, taskGroupId });
      return taskGroupId;
    });
    const nextTranscript =
      irPart.transcript !== undefined
        ? irPart.transcript.map((seg) => ({
            segmentId: nextId('seg'), startSeconds: seg.startSeconds,
            ...(seg.endSeconds !== undefined ? { endSeconds: seg.endSeconds } : {}),
            ...(seg.speaker ? { speaker: seg.speaker } : {}), text: seg.text,
          }))
        : existingPart.transcript;

    nextParts[targetSlot - 1] = {
      ...existingPart, partId, partNumber: targetSlot,
      title: irPart.title ?? existingPart.title, taskGroupIds: newGroupIds,
      ...(nextTranscript !== undefined ? { transcript: nextTranscript } : {}),
    };
  }

  const docWasEmpty = currentDoc.parts.every((p) => p.taskGroupIds.length === 0);
  const nextDoc: ListeningV2Document = {
    ...currentDoc,
    title: !currentDoc.title.trim() && ir.title ? ir.title : currentDoc.title,
    difficulty: docWasEmpty && ir.difficulty ? ir.difficulty : currentDoc.difficulty,
    durationMinutes: docWasEmpty && ir.durationMinutes ? ir.durationMinutes : currentDoc.durationMinutes,
    ...(targetIntent.mode === 'standalone-part' ? { ieltsPartType: ir.parts[0]!.partNumber } : {}),
    parts: nextParts as unknown as ListeningV2Document['parts'],
    taskGroups: nextTaskGroups, interactions: nextInteractions, optionSets: nextOptionSets,
  };

  const validation = validateListeningV2Document(nextDoc, { isStandalonePart: targetIntent.mode === 'standalone-part' });
  const assemblyIssues = validateListeningV2CrossPartAssembly(nextDoc);
  const questionCount = owners.reduce((acc, o) => acc + o.questionNumbers.length, 0);
  const combinedWarnings = [...hygiene.warnings, ...answerResult.warnings];
  const sessionReportIssues = buildSessionReportIssues({
    answerReviews: answerResult.answerReviews,
    hygieneWarnings: combinedWarnings,
    notes: ir.notes ?? [],
    ownerLocations, questionLocations, slotBySourcePart, groupIdByPath,
  });

  return {
    ok: true, document: nextDoc, validation, assemblyIssues,
    summary: {
      partCount: slotPlan.length, groupCount, questionCount,
      missingAnswerCount: answerResult.missingCount,
      answerReviewCount: answerResult.answerReviews.length,
      noteCount: ir.notes?.length ?? 0,
      targetSlots: slotPlan.map((s) => s.targetSlot),
    },
    warnings: combinedWarnings,
    answerReviews: answerResult.answerReviews,
    sessionReportIssues,
  };
}

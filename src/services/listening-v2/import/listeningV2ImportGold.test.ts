import { describe, expect, it } from 'vitest';
import { createEmptyListeningV2Document } from '../../../types/listeningV2.types';
import { LISTENING_V2_CANONICAL_TASK_TYPES } from '../../../types/listeningV2Taxonomy';
import { gradeListeningV2Submission, type ListeningV2RawAnswers } from '../listeningV2Grading.service';
import { deriveListeningV2Numbers } from '../listeningV2Numbering.service';
import { expandOptionalParentheticals } from '../listeningV2TextNormalization';
import { applyImportToListeningV2Document } from './listeningV2ImportCompiler';
import { checkListeningV2PartEvidence } from './listeningV2ImportEvidence';
import { parseListeningV2ImportJson } from './listeningV2ImportParser';
import { analyzeListeningV2Source } from './listeningV2ImportSourceZones';
import { applyListeningV2ImportTextHygiene } from './listeningV2ImportTextHygiene';
import { scoreListeningV2ImportAgainstGold } from './listeningV2ImportScoring';
import { LISTENING_V2_GOLD_FIXTURES } from './fixtures/gold';
import type { ListeningV2ImportIRv1 } from './listeningV2Import.types';

function buildGoldRawAnswersForCompiledDoc(
  doc: ReturnType<typeof createEmptyListeningV2Document>,
): ListeningV2RawAnswers {
  const answers: Record<string, string | string[]> = {};
  const numbering = deriveListeningV2Numbers(doc);
  for (const item of numbering.orderedInteractions) {
    const interaction = doc.interactions[item.interactionId];
    const group = doc.taskGroups[item.taskGroupId];
    if (!interaction || !group) continue;
    if (group.taskType === 'multiple-select') {
      answers[item.interactionId] = [...interaction.scoringRule.acceptedAnswers];
    } else if (group.taskType === 'short-answer' && item.numbers.length > 1) {
      answers[item.interactionId] = (interaction.scoringRule.acceptedAnswerGroups ?? []).map((g) => {
        const raw = g[0] ?? '';
        return expandOptionalParentheticals(raw).variants[0] ?? raw;
      });
    } else {
      const raw = interaction.scoringRule.acceptedAnswers[0] ?? '';
      answers[item.interactionId] = expandOptionalParentheticals(raw).variants[0] ?? raw;
    }
  }
  return answers;
}

describe('Listening V2 Phase 2H Lean Gold Harness Offline CI Gates (§9.2)', () => {
  it('covers all 13 canonical task types across the 5 lean synthetic gold fixtures', () => {
    const covered = new Set<string>();
    for (const fixture of LISTENING_V2_GOLD_FIXTURES) {
      for (const part of fixture.goldIr.parts) {
        for (const group of part.groups) covered.add(group.taskType);
      }
    }
    expect(LISTENING_V2_GOLD_FIXTURES.length).toBeGreaterThanOrEqual(4);
    expect(LISTENING_V2_GOLD_FIXTURES.length).toBeLessThanOrEqual(6);
    for (const slug of LISTENING_V2_CANONICAL_TASK_TYPES) {
      expect(covered.has(slug), `Missing canonical taskType ${slug} in gold fixtures`).toBe(true);
    }
  });

  it('Gate A (Round-Trip): every gold fixture parses, cleans, compiles, validates, scores 1.0, and grades to full marks', () => {
    for (const fixture of LISTENING_V2_GOLD_FIXTURES) {
      const parsed = parseListeningV2ImportJson(JSON.stringify(fixture.goldIr));
      expect(parsed.ok, `${fixture.id}: parse failed`).toBe(true);
      if (!parsed.ok) continue;

      const hygiene = applyListeningV2ImportTextHygiene(parsed.data);
      expect(hygiene.warnings, `${fixture.id}: unexpected hygiene warnings`).toEqual([]);

      const score = scoreListeningV2ImportAgainstGold(hygiene.ir, fixture.goldIr);
      expect(score.questionCoverage, `${fixture.id}: questionCoverage`).toBe(1);
      expect(score.extraQuestionCount, `${fixture.id}: extraQuestionCount`).toBe(0);
      expect(score.structuralFidelity, `${fixture.id}: structuralFidelity`).toBe(1);
      expect(score.answerBindingExactness, `${fixture.id}: answerBindingExactness`).toBe(1);
      expect(score.instructionCleanliness, `${fixture.id}: instructionCleanliness`).toBe(1);

      const applied = applyImportToListeningV2Document(
        createEmptyListeningV2Document({ documentId: `gold-${fixture.id}`, title: `Gold ${fixture.id}` }),
        hygiene.ir,
        { mode: 'slot', targetSlot: fixture.partNumber },
      );
      expect(applied.ok, `${fixture.id}: compile failed`).toBe(true);
      if (!applied.ok) continue;

      const allowedBlockers = new Set<string>([
        'missing-part-audio',
        'missing-visual-image',
        ...(fixture.missingKeyExpected ? ['missing-answer-key'] : []),
      ]);
      const unexpectedBlockers = applied.validation.blockers.filter((b) => !allowedBlockers.has(b.code));
      expect(unexpectedBlockers, `${fixture.id}: unexpected blockers`).toEqual([]);

      if (!fixture.missingKeyExpected) {
        const submitted = buildGoldRawAnswersForCompiledDoc(applied.document);
        const graded = gradeListeningV2Submission(applied.document, submitted);
        expect(graded.totalQuestions, `${fixture.id}: totalQuestions`).toBe(
          fixture.expectedRange.end - fixture.expectedRange.start + 1,
        );
        expect(graded.correctCount, `${fixture.id}: full marks`).toBe(graded.totalQuestions);
      }
    }
  });

  it('Gate B (Recorded-Bad Outputs): asserts exact degrade, tolerance, hygiene, and repair behavior', () => {
    const f2 = LISTENING_V2_GOLD_FIXTURES[1]!;

    // 1. Dropped trailing questions -> incomplete_question_coverage evidence error
    const droppedIr: ListeningV2ImportIRv1 = {
      ...f2.goldIr,
      parts: [
        {
          ...f2.goldIr.parts[0]!,
          groups: f2.goldIr.parts[0]!.groups.slice(0, 3), // drops Q18-20
        },
      ],
    };
    const droppedEvidence = checkListeningV2PartEvidence({
      partNumber: 2,
      compiledPartIr: droppedIr,
      expectedRange: f2.expectedRange,
    });
    expect(droppedEvidence.ok).toBe(false);
    expect(droppedEvidence.issues.some((i) => i.code === 'incomplete_question_coverage')).toBe(true);

    // 2. Prose-wrapped + fenced + smart-quoted + trailing comma JSON parses cleanly
    const messyEnvelope = `Here is your JSON:\n\`\`\`json\n{\u201Cschema\u201D:\u201Clisv2-import-v1\u201D,\u201Cparts\u201D:[{\u201CpartNumber\u201D:1,\u201Cgroups\u201D:[{\u201CtaskType\u201D:\u201Csentence-completion\u201D,\u201Cinstructions\u201D:\u201CQuestions 1-1. **Complete** the sentence. Write ONE WORD ONLY for each answer.\u201D,\u201CwordLimitRule\u201D:\u201Ctwo-words-only\u201D,\u201Citems\u201D:[{\u201CquestionNumber\u201D:1,\u201Ctemplate\u201D:\u201CMeet at {{ Q1 }}.\u201D},],},],},],\u201CanswerKey\u201D:{\u201C1\u201D:{\u201Caccepted\u201D:[\u201Cgate / entrance\u201D],},},}\n\`\`\`\nHope this helps!`;
    const messyParsed = parseListeningV2ImportJson(messyEnvelope);
    expect(messyParsed.ok).toBe(true);
    if (messyParsed.ok) {
      const applied = applyImportToListeningV2Document(
        createEmptyListeningV2Document(),
        messyParsed.data,
        { mode: 'slot', targetSlot: 1 },
      );
      expect(applied.ok).toBe(true);
      if (applied.ok) {
        // Word limit rule corrected from two-words-only -> one-word-only, Markdown & prefix stripped
        expect(applied.warnings.some((w) => w.code === 'word_limit_rule_corrected')).toBe(true);
        const group = Object.values(applied.document.taskGroups)[0]!;
        expect(group.instructions).toBe('Complete the sentence.');
        expect('wordLimitRule' in group ? group.wordLimitRule : undefined).toBe('one-word-only');
        // Unsplit alternative flagged without auto-splitting
        expect(applied.answerReviews.some((r) => r.code === 'possible_unsplit_alternatives')).toBe(true);
        const interaction = Object.values(applied.document.interactions)[0]!;
        expect(interaction.scoringRule.acceptedAnswers).toEqual(['gate / entrance']);
      }
    }

    // 3. Truncated JSON fails with cut-off hint
    const truncated = parseListeningV2ImportJson('{"schema":"lisv2-import-v1","parts":[{"partNumber":1');
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) {
      expect(truncated.errors[0]?.code).toBe('invalid_json');
      expect(truncated.errors[0]?.message).toMatch(/cut off/i);
    }

    // 4. allowReuse: false duplicate keeps AI keys + emits answer-review + duplicate-option-when-reuse-off blocker
    const f2WithDupMatch: ListeningV2ImportIRv1 = {
      ...f2.goldIr,
      answerKey: {
        ...f2.goldIr.answerKey,
        '15': { accepted: ['A'] },
        '16': { accepted: ['a'] },
      },
    };
    const dupApplied = applyImportToListeningV2Document(
      createEmptyListeningV2Document(),
      f2WithDupMatch,
      { mode: 'slot', targetSlot: 2 },
    );
    expect(dupApplied.ok).toBe(true);
    if (dupApplied.ok) {
      expect(dupApplied.answerReviews.some((r) => r.code === 'duplicate_non_reusable_option_answer')).toBe(true);
      expect(dupApplied.summary.missingAnswerCount).toBe(0);
      expect(dupApplied.validation.blockers.some((b) => b.code === 'duplicate-option-when-reuse-off')).toBe(true);
    }
  });

  it('Gate C (Zones & Ledger): analyzes every gold fixture sourceText for exact ranges, zone cuts, and routing cues', () => {
    for (const fixture of LISTENING_V2_GOLD_FIXTURES) {
      const analysis = analyzeListeningV2Source(fixture.sourceText, {
        defaultPartNumber: fixture.partNumber,
        sourceChannel: fixture.sourceChannel,
      });
      expect(analysis.parts, `${fixture.id}: part count`).toHaveLength(1);
      const part = analysis.parts[0]!;
      expect(part.partNumber, `${fixture.id}: partNumber`).toBe(fixture.partNumber);
      expect(part.expectedRange?.start, `${fixture.id}: range start`).toBe(fixture.expectedRange.start);
      expect(part.expectedRange?.end, `${fixture.id}: range end`).toBe(fixture.expectedRange.end);

      if (fixture.hasAudioscriptZone) {
        expect(analysis.audioscriptZone, `${fixture.id}: audioscriptZone detected`).toBeTruthy();
        expect(part.text, `${fixture.id}: audioscript excluded from question text`).not.toContain('Guide: Welcome');
      }
      if (fixture.expectedRoute) {
        expect(part.routingHint.route, `${fixture.id}: routingHint`).toBe(fixture.expectedRoute);
      }
    }

    // Verify PDF table routing cue pre-marks Use External AI
    const pdfTableAnalysis = analyzeListeningV2Source(LISTENING_V2_GOLD_FIXTURES[0]!.sourceText, {
      sourceChannel: 'pdf',
    });
    expect(pdfTableAnalysis.parts[0]?.routingHint.route).toBe('external-ai');
    expect(pdfTableAnalysis.parts[0]?.routingHint.code).toBe('pdf_flattened_grid');
  });

  it('penalizes structuralFidelity and blankPlacementAccuracy when a blank moves to a different row/cell (P2-6)', () => {
    const f1 = LISTENING_V2_GOLD_FIXTURES[0]!;
    const mutated = JSON.parse(JSON.stringify(f1.goldIr)) as ListeningV2ImportIRv1;
    const formGroup = mutated.parts[0]!.groups[0]!;
    if (formGroup.taskType === 'form-completion') {
      const rows = formGroup.rows as Array<{ label: string; template: string }>;
      // Swap {{1}} and {{2}} into opposite rows while keeping the same question numbers & task types
      rows[0]!.template = rows[0]!.template.replace('{{1}}', '{{2}}');
      rows[1]!.template = rows[1]!.template.replace('{{2}}', '{{1}}');
    }
    const score = scoreListeningV2ImportAgainstGold(mutated, f1.goldIr);
    expect(score.questionCoverage).toBe(1);
    expect(score.blankPlacementAccuracy).toBeLessThan(1);
    expect(score.structuralFidelity).toBeLessThan(1);
  });
});

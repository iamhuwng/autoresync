import { describe, expect, it } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../../listening-v2/fixtures/listeningV2CanonicalFixtures';
import { buildListeningV2StudentProjection } from '../../../listening-v2/listeningV2Projection.service';
import { adaptListeningV2ProjectionToBookActivities } from './listeningV2ActivityAdapter';

describe('listeningV2ActivityAdapter', () => {
  it('adapts all 13 canonical task types from the 40-question LisV2 projection into Book Materials activities', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'lisv2-book-test',
      versionId: 'lisv2-book-v1',
    });

    const result = adaptListeningV2ProjectionToBookActivities({ projection });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Canonical fixture has 13 task groups covering all 13 canonical task types
    expect(result.projections).toHaveLength(13);

    const typeIds = new Set(result.projections.map((p) => p.taskProfile?.typeId));
    expect(typeIds.has('listening-form-completion')).toBe(true);
    expect(typeIds.has('listening-note-completion')).toBe(true);
    expect(typeIds.has('listening-table-completion')).toBe(true);
    expect(typeIds.has('listening-sentence-completion')).toBe(true);
    expect(typeIds.has('listening-summary-completion')).toBe(true);
    expect(typeIds.has('listening-flowchart-completion')).toBe(true);
    expect(typeIds.has('listening-short-answer')).toBe(true);
    expect(typeIds.has('listening-multiple-choice-single')).toBe(true);
    expect(typeIds.has('listening-multiple-choice-multiple')).toBe(true);
    expect(typeIds.has('listening-matching')).toBe(true);
    expect(typeIds.has('listening-map-plan-labelling')).toBe(true);

    // Multi-select preserves requiredSelectionCount
    const multiSelect = result.projections.find(
      (p) => p.taskProfile?.typeId === 'listening-multiple-choice-multiple',
    );
    expect(multiSelect?.interaction.family).toBe('choice');
    if (multiSelect?.interaction.family === 'choice') {
      expect(multiSelect.answerRule.requiredSelectionCount).toBe(2);
    }

    // Matching preserves allowOptionReuse
    const matching = result.projections.find(
      (p) => p.taskProfile?.typeId === 'listening-matching',
    );
    expect(matching?.interaction.family).toBe('matching');
    if (matching?.interaction.family === 'matching') {
      expect(matching.answerRule.allowOptionReuse).toBe(false);
    }

    // Short-answer includes Q8 (single-slot) plus Q9–10 expanded into individual slots (['8', '9', '10'])
    const shortAnswer = result.projections.find(
      (p) => p.taskProfile?.typeId === 'listening-short-answer',
    );
    expect(shortAnswer?.interaction.family).toBe('text-entry');
    if (shortAnswer?.interaction.family === 'text-entry') {
      expect(shortAnswer.interactions).toHaveLength(3);
      expect(shortAnswer.interactions.map((i) => i.interactionId)).toEqual([
        'i8',
        'i9-10:slot-1',
        'i9-10:slot-2',
      ]);
    }

    // Visual labelling includes both audio and image authorized asset refs
    const visual = result.projections.find(
      (p) => p.taskProfile?.typeId === 'listening-map-plan-labelling',
    );
    expect(visual?.assetRefs.map((r) => r.kind).sort()).toEqual(['audio', 'image']);

    // Flowchart completion (list) emits structured choice options rather than downgrading to text-entry
    const flowchartChoice = result.projections.find(
      (p) =>
        p.taskProfile?.typeId === 'listening-flowchart-completion' &&
        p.interaction.family === 'choice',
    );
    expect(flowchartChoice).toBeDefined();
    if (flowchartChoice?.interaction.family === 'choice') {
      expect(flowchartChoice.interactions[0]?.options.length).toBeGreaterThan(0);
    }
  });
});

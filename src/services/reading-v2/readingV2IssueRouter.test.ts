import { describe, expect, it } from 'vitest';
import { createReadingV2CanonicalFixture } from './fixtures/readingV2CanonicalFixtures';
import type { ReadingV2AuthoringFinding } from './readingV2AuthoringQuality.service';
import {
  getNextReadingV2AuthoringFinding,
  normalizeReadingV2IssueCode,
  orderReadingV2AuthoringFindings,
  READING_V2_ISSUE_ROUTE_MAP,
  resolveReadingV2IssueJumpTarget,
  type ReadingV2IssueCode,
} from './readingV2IssueRouter';

describe('readingV2IssueRouter', () => {
  it('normalizes dynamic option-text-required:<optionId> codes and rejects unknown codes cleanly', () => {
    expect(normalizeReadingV2IssueCode('option-text-required:opt-a')).toEqual({
      code: 'option-text-required',
      optionId: 'opt-a',
    });
    expect(normalizeReadingV2IssueCode('source-bank-mismatch')).toEqual({
      code: 'source-bank-mismatch',
    });
    expect(normalizeReadingV2IssueCode('unregistered-custom-code')).toEqual({
      code: null,
    });
  });

  it('has a valid target kind for every code in READING_V2_ISSUE_ROUTE_MAP', () => {
    const entries = Object.entries(READING_V2_ISSUE_ROUTE_MAP) as [ReadingV2IssueCode, string][];
    expect(entries.length).toBeGreaterThanOrEqual(36);
    entries.forEach(([code, targetKind]) => {
      expect(normalizeReadingV2IssueCode(code).code).toBe(code);
      expect(typeof targetKind).toBe('string');
      expect(targetKind.length).toBeGreaterThan(0);
    });
  });

  it('resolves group, passage, and document jump targets across all 3 fallback tiers', () => {
    const document = createReadingV2CanonicalFixture('multiple-choice');
    const sectionId = document.sectionIds[0]!;
    const stimulusId = document.sections[sectionId]!.stimulusIds[0]!;
    const taskGroupId = document.sections[sectionId]!.taskGroupIds[0]!;
    const interactionId = document.taskGroups[taskGroupId]!.interactionIds[0]!;

    // Tier 1: group + optionId
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'option-text-required:opt-1',
      target: { taskGroupId, sectionId },
    })).toEqual({
      tier: 'group',
      targetKind: 'option-set',
      sectionId,
      passageNumber: 1,
      stimulusId,
      taskGroupId,
      optionId: 'opt-1',
    });

    // Tier 1: interaction answer key
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'source-answer-key-variants-unapproved',
      target: { interactionId, field: 'answer' },
    })).toEqual({
      tier: 'group',
      targetKind: 'interaction-answer',
      sectionId,
      passageNumber: 1,
      stimulusId,
      taskGroupId,
      interactionId,
      field: 'answer',
    });

    // Tier 2: passage-level
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'source-passage-incomplete',
      target: { stimulusId, sectionId },
    })).toEqual({
      tier: 'passage',
      targetKind: 'passage-text',
      sectionId,
      passageNumber: 1,
      stimulusId,
    });

    // Tier 3: document-level
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'metadata-title-required',
      target: {},
    })).toEqual({
      tier: 'document',
      targetKind: 'document-title',
    });

    // Unknown code gracefully falls back to document-top-bar
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'unknown-future-code',
      target: {},
    })).toEqual({
      tier: 'document',
      targetKind: 'document-top-bar',
    });

    // Deleted interaction with surviving group falls back to task-group (never interaction-answer without interactionId)
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'source-answer-slot-missing',
      target: { taskGroupId, interactionId: 'deleted-interaction-id' },
    })).toEqual({
      tier: 'group',
      targetKind: 'task-group',
      sectionId,
      passageNumber: 1,
      stimulusId,
      taskGroupId,
    });

    // Stale sectionId falls through to valid sourceSectionId instead of document fallback
    expect(resolveReadingV2IssueJumpTarget(document, {
      code: 'source-passage-missing',
      target: { sectionId: 'stale-section-id', sourceSectionId: sectionId },
    })).toEqual({
      tier: 'passage',
      targetKind: 'passage-header',
      sectionId,
      passageNumber: 1,
      stimulusId,
    });
  });

  it('orders findings deterministically (blocker -> grading-blocker -> advisory) and steps with Next J', () => {
    const findings: ReadingV2AuthoringFinding[] = [
      { id: 'adv-1', code: 'source-passage-incomplete', tier: 'advisory', severity: 'warning', message: 'advisory', blocking: false, target: {}, action: 'edit' },
      { id: 'grade-1', code: 'source-bank-mismatch', tier: 'grading-blocker', severity: 'error', message: 'grading', blocking: true, target: {}, action: 'interpret' },
      { id: 'blk-1', code: 'metadata-title-required', tier: 'blocker', severity: 'error', message: 'blocker', blocking: true, target: {}, action: 'edit' },
    ];

    const ordered = orderReadingV2AuthoringFindings(findings);
    expect(ordered.map((f) => f.id)).toEqual(['blk-1', 'grade-1', 'adv-1']);

    expect(getNextReadingV2AuthoringFinding(ordered, null)?.id).toBe('blk-1');
    expect(getNextReadingV2AuthoringFinding(ordered, 'blk-1')?.id).toBe('grade-1');
    expect(getNextReadingV2AuthoringFinding(ordered, 'adv-1')?.id).toBe('blk-1');

    // When a blocker is resolved, Next J prioritizes remaining blockers over advisories
    const afterResolve = ordered.filter((f) => f.id !== 'blk-1');
    expect(getNextReadingV2AuthoringFinding(afterResolve, 'blk-1', 1)?.id).toBe('grade-1');
  });
});

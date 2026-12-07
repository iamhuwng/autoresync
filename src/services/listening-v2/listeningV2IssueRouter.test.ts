import { describe, expect, it } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import {
  getNextListeningV2ReviewIssue,
  LISTENING_V2_ISSUE_ROUTE_MAP,
  orderListeningV2ReviewIssues,
  resolveListeningV2IssueJumpTarget,
} from './listeningV2IssueRouter';
import type {
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
} from './listeningV2Validation.service';

describe('listeningV2IssueRouter', () => {
  it('maps every issue code exhaustively and implements 3-tier jump fallback', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    expect(Object.keys(LISTENING_V2_ISSUE_ROUTE_MAP).length).toBeGreaterThanOrEqual(50);

    // Tier 1: interaction inside existing taskGroupId (even if partNumber omitted)
    const tier1 = resolveListeningV2IssueJumpTarget(
      {
        code: 'answer-violates-word-limit',
        severity: 'publish-blocker',
        message: 'Too many words',
        taskGroupId: 'g1-form',
        interactionId: 'i1',
      },
      doc,
    );
    expect(tier1).toEqual({
      tier: 'group',
      targetKind: 'interaction',
      partNumber: 1,
      taskGroupId: 'g1-form',
      interactionId: 'i1',
      expandTaskGroup: true,
    });

    // Tier 1: option-set target
    const tier1Opt = resolveListeningV2IssueJumpTarget(
      {
        code: 'option-image-unsafe-url',
        severity: 'publish-blocker',
        message: 'Unsafe option URL',
        partNumber: 2,
        taskGroupId: 'g2-mc',
        optionSetId: 'os-mc-11',
      },
      doc,
    );
    expect(tier1Opt.tier).toBe('group');
    expect(tier1Opt.targetKind).toBe('option-set');
    expect(tier1Opt.expandTaskGroup).toBe(true);

    // Tier 2: part fallback when taskGroupId is missing or deleted
    const tier2 = resolveListeningV2IssueJumpTarget(
      {
        code: 'missing-part-audio',
        severity: 'publish-blocker',
        message: 'Missing audio',
        partNumber: 3,
      },
      doc,
    );
    expect(tier2).toEqual({
      tier: 'part',
      targetKind: 'part-audio',
      partNumber: 3,
      expandTaskGroup: false,
    });

    const tier2MissingGroup = resolveListeningV2IssueJumpTarget(
      {
        code: 'missing-task-group',
        severity: 'publish-blocker',
        message: 'Missing group',
        partNumber: 2,
        taskGroupId: 'deleted-group',
      },
      doc,
    );
    expect(tier2MissingGroup).toEqual({
      tier: 'part',
      targetKind: 'part-header',
      partNumber: 2,
      expandTaskGroup: false,
    });

    // Tier 3: document top bar fallback
    const tier3Title = resolveListeningV2IssueJumpTarget(
      {
        code: 'missing-title',
        severity: 'publish-blocker',
        message: 'Missing title',
      },
      doc,
    );
    expect(tier3Title).toEqual({
      tier: 'document',
      targetKind: 'document-title',
      expandTaskGroup: false,
    });
  });

  it('orders Blockers -> Suggestions -> Session Import Notes and preserves Next ▸ J continuity after repair', () => {
    const b1: ListeningV2ReviewIssue = {
      code: 'missing-answer-key',
      severity: 'publish-blocker',
      message: 'B1',
      partNumber: 1,
      taskGroupId: 'g1-form',
      interactionId: 'i1',
    };
    const b2: ListeningV2ReviewIssue = {
      code: 'missing-part-audio',
      severity: 'publish-blocker',
      message: 'B2',
      partNumber: 2,
    };
    const s1: ListeningV2ReviewIssue = {
      code: 'missing-image-alt',
      severity: 'suggestion',
      message: 'S1',
      partNumber: 2,
      taskGroupId: 'g2-visual',
    };
    const imp1: ListeningV2ReviewIssue = {
      code: 'import-ai-note',
      severity: 'suggestion',
      message: 'AI note',
      partNumber: 1,
    };
    const report: ListeningV2ValidationReport = {
      canPublish: false,
      blockers: [b1, b2],
      suggestions: [s1],
      issues: [b1, b2, s1],
    };

    const ordered = orderListeningV2ReviewIssues(report, [imp1]);
    expect(ordered.map((entry) => entry.bucket)).toEqual([
      'blocker',
      'blocker',
      'suggestion',
      'session-import',
    ]);
    expect(new Set(ordered.map((entry) => entry.key)).size).toBe(4);

    // Normal Next ▸ J stepping wraps around
    expect(getNextListeningV2ReviewIssue(ordered, null)?.issue).toEqual(b1);
    expect(getNextListeningV2ReviewIssue(ordered, ordered[0]!.key)?.issue).toEqual(b2);
    expect(getNextListeningV2ReviewIssue(ordered, ordered[3]!.key)?.issue).toEqual(b1);

    // After repairing b1 (index 0), next remaining issue at index 0 is b2
    const afterRepairB1 = orderListeningV2ReviewIssues(
      { canPublish: false, blockers: [b2], suggestions: [s1], issues: [b2, s1] },
      [imp1],
    );
    expect(getNextListeningV2ReviewIssue(afterRepairB1, ordered[0]!.key, 0)?.issue).toEqual(b2);

    // If teacher repaired a suggestion while a blocker still remains, prioritize remaining blocker
    const afterRepairS1 = orderListeningV2ReviewIssues(
      { canPublish: false, blockers: [b2], suggestions: [], issues: [b2] },
      [imp1],
    );
    expect(getNextListeningV2ReviewIssue(afterRepairS1, ordered[2]!.key, 1)?.issue).toEqual(b2);

    // Two distinct answer-violates-word-limit blockers on the same interaction keep stable distinct keys
    const wl1: ListeningV2ReviewIssue = {
      code: 'answer-violates-word-limit',
      severity: 'publish-blocker',
      message: 'Canonical answer "dark asphalt" violates word-limit.',
      partNumber: 4,
      taskGroupId: 'g4-note',
      interactionId: 'i31',
    };
    const wl2: ListeningV2ReviewIssue = {
      code: 'answer-violates-word-limit',
      severity: 'publish-blocker',
      message: 'Canonical answer "very long road" violates word-limit.',
      partNumber: 4,
      taskGroupId: 'g4-note',
      interactionId: 'i31',
    };
    const beforeWl = orderListeningV2ReviewIssues({ canPublish: false, blockers: [wl1, wl2], suggestions: [], issues: [wl1, wl2] });
    const afterWl = orderListeningV2ReviewIssues({ canPublish: false, blockers: [wl2], suggestions: [], issues: [wl2] });
    expect(beforeWl[0]!.key).not.toBe(beforeWl[1]!.key);
    expect(getNextListeningV2ReviewIssue(afterWl, beforeWl[0]!.key, 0)?.issue).toEqual(wl2);
  });
});

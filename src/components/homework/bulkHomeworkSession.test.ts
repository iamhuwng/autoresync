import { describe, expect, it, vi } from 'vitest';
import {
  advanceBulkHomeworkSession,
  buildBulkHomeworkSubmitInputs,
  createBulkHomeworkSession,
  createBulkHomeworkSubmissionState,
  deriveBulkHomeworkInitialDraft,
  editBulkHomeworkItem,
  getConfiguredBulkHomeworkItems,
  goToPreviousBulkHomeworkItem,
  runBulkHomeworkSubmission,
  setBulkHomeworkTarget,
  type BulkHomeworkDraftInput,
  type BulkHomeworkSessionItem,
} from './bulkHomeworkSession';

const makeItems = (): BulkHomeworkSessionItem[] => [
  {
    kind: 'test',
    contentRef: { contentKind: 'ielts_listening_test', contentId: 'l-1', title: 'Listening 1' },
  },
  {
    kind: 'test',
    contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1', title: 'THCS A' },
  },
  {
    kind: 'test',
    contentRef: { contentKind: 'thcs_test', contentId: 'thcs-2', title: 'THCS B' },
  },
];

const makeDraft = (overrides: Partial<BulkHomeworkDraftInput> = {}): BulkHomeworkDraftInput => ({
  materialId: 'l-1',
  materialType: 'test',
  title: 'Listening 1',
  target: { type: 'class', classId: 'c1', className: 'Class 1' },
  dueDate: new Date('2026-12-10T23:59:00Z'),
  availableFrom: new Date('2026-12-03T00:00:00Z'),
  instructions: 'Initial note',
  tags: ['tag-1'],
  config: { timerMinutes: 45, maxAttempts: 2, lateSubmissionAllowed: false, feedbackTiming: 'after_completion' },
  ...overrides,
});

describe('bulkHomeworkSession', () => {
  it('stores indexed drafts, restores saved slot on Previous/Edit, and carries THCS policy without versionKey', () => {
    let session = createBulkHomeworkSession(makeItems());
    session = setBulkHomeworkTarget(session, { type: 'class', classId: 'c1', className: 'Class 1' });

    const draft0 = makeDraft({ instructions: 'Slot 0 note' });
    const step1 = advanceBulkHomeworkSession(session, 0, draft0);
    expect(step1.advanced).toBe(true);
    expect(step1.session.index).toBe(1);

    // Duplicate advance against stale index 0 is ignored
    const dup = advanceBulkHomeworkSession(step1.session, 0, draft0);
    expect(dup.advanced).toBe(false);
    expect(dup.session.index).toBe(1);

    // Slot 1 inherits schedule/instructions from Slot 0
    expect(deriveBulkHomeworkInitialDraft(step1.session)).toEqual(
      expect.objectContaining({ instructions: 'Slot 0 note', tags: ['tag-1'] }),
    );

    const draft1 = makeDraft({
      materialId: 'thcs-1',
      materialType: 'thcs-test',
      title: 'THCS A',
      instructions: 'THCS A note',
      thcsConfig: {
        lateSubmissionPolicy: 'penalty',
        penaltyPercent: 15,
        maxAttempts: 3,
        feedbackTiming: 'after-deadline',
        versionKey: 'ver-a',
      },
    });
    const step2 = advanceBulkHomeworkSession(step1.session, 1, draft1);
    expect(step2.advanced).toBe(true);
    expect(step2.session.index).toBe(2);

    // Fresh THCS Slot 2 carries forward THCS A policy while stripping versionKey
    const carriedForSlot2 = deriveBulkHomeworkInitialDraft(step2.session);
    expect(carriedForSlot2?.thcsConfig).toEqual({
      lateSubmissionPolicy: 'penalty',
      penaltyPercent: 15,
      maxAttempts: 3,
      feedbackTiming: 'after-deadline',
      versionKey: undefined,
    });

    // Save slot 2 draft via per-row Edit jump back to slot 0
    const draft2 = makeDraft({
      materialId: 'thcs-2',
      materialType: 'thcs-test',
      title: 'THCS B',
      instructions: 'Slot 2 saved',
      thcsConfig: { lateSubmissionPolicy: 'reject', maxAttempts: 1, feedbackTiming: 'manual', versionKey: 'ver-b' },
    });
    const editingSlot0 = editBulkHomeworkItem(step2.session, 0, draft2);
    expect(editingSlot0.index).toBe(0);
    expect(deriveBulkHomeworkInitialDraft(editingSlot0)?.instructions).toBe('Slot 0 note');
    expect(getConfiguredBulkHomeworkItems(editingSlot0)).toHaveLength(2);

    // Jumping back to slot 2 keeps slot 2's own versionKey intact
    const backToSlot2 = editBulkHomeworkItem(editingSlot0, 2);
    expect(deriveBulkHomeworkInitialDraft(backToSlot2)?.thcsConfig?.versionKey).toBe('ver-b');

    // Previous material moves cursor back without erasing slot 2
    const prevToSlot1 = goToPreviousBulkHomeworkItem(backToSlot2);
    expect(prevToSlot1.index).toBe(1);
    expect(prevToSlot1.drafts[2]?.instructions).toBe('Slot 2 saved');

    // Final submit merges active slot draft into ordered list
    const inputs = buildBulkHomeworkSubmitInputs(backToSlot2, { ...draft2, instructions: 'Final Slot 2' });
    expect(inputs.map((item) => item.instructions)).toEqual(['Slot 0 note', 'THCS A note', 'Final Slot 2']);
  });

  it('tracks sequential commit progress, resumes after 4xx, and locks on 5xx/network uncertainty', async () => {
    const items = makeItems();
    const state = createBulkHomeworkSubmissionState(items);
    const inputs = [makeDraft({ materialId: 'l-1' }), makeDraft({ materialId: 'thcs-1' }), makeDraft({ materialId: 'thcs-2' })];
    const committed: string[] = [];

    // First attempt: item 0 succeeds, item 1 fails definitively with 400
    const submit1 = vi
      .fn()
      .mockResolvedValueOnce('hw-0')
      .mockRejectedValueOnce(Object.assign(new Error('Invalid class'), { status: 400 }));
    const res1 = await runBulkHomeworkSubmission({
      state,
      inputs,
      submitItem: submit1,
      onItemCommitted: (id) => committed.push(id),
    });
    expect(res1.status).toBe('failed');
    expect(res1.committedIds).toEqual(['hw-0']);
    expect(state.completedCount).toBe(1);
    expect(state.uncertain).toBe(false);

    // Retry resumes at index 1; index 1 succeeds, index 2 fails with 500 -> locks uncertain
    const submit2 = vi
      .fn()
      .mockResolvedValueOnce('hw-1')
      .mockRejectedValueOnce(Object.assign(new Error('Upstream timeout'), { status: 503 }));
    const res2 = await runBulkHomeworkSubmission({
      state,
      inputs,
      submitItem: submit2,
      onItemCommitted: (id) => committed.push(id),
    });
    expect(res2.status).toBe('partial_uncertain');
    expect(res2.committedIds).toEqual(['hw-0', 'hw-1']);
    expect(state.uncertain).toBe(true);
    expect(committed).toEqual(['hw-0', 'hw-1']);

    // Subsequent retry refuses to double-submit once uncertain
    const submit3 = vi.fn();
    const res3 = await runBulkHomeworkSubmission({ state, inputs, submitItem: submit3 });
    expect(res3.status).toBe('partial_uncertain');
    expect(submit3).not.toHaveBeenCalled();
  });
});

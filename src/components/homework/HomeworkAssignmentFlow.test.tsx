import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkCreateModalProps } from './HomeworkCreateModal';
import {
  HomeworkAssignmentFlow,
  type HomeworkAssignmentIntent,
  type HomeworkAssignmentResult,
} from './HomeworkAssignmentFlow';
import { createBookRecoveryStore } from './bookRecoveryStore';

const capturedProps: HomeworkCreateModalProps[] = [];

vi.mock('./HomeworkCreateModal', () => ({
  HomeworkCreateModal: (props: HomeworkCreateModalProps) => {
    capturedProps.push(props);
    return null;
  },
}));

describe('HomeworkAssignmentFlow', () => {
  beforeEach(() => {
    capturedProps.length = 0;
  });

  it('renders nothing when intent is null and maps browse + preselected locked audience cleanly', async () => {
    const onFinish = vi.fn<(result: HomeworkAssignmentResult) => void>();
    const { rerender } = render(<HomeworkAssignmentFlow intent={null} onFinish={onFinish} />);
    expect(capturedProps).toHaveLength(0);

    const createHomeworkAssignment = vi.fn().mockResolvedValue('hw-browse-1');
    const intent: HomeworkAssignmentIntent = {
      kind: 'browse',
      audience: {
        mode: 'preselected',
        target: { type: 'class', classId: 'class-9a', className: 'Class 9A' },
        locked: true,
      },
      initialFilter: 'test',
      createHomeworkAssignment,
    };

    rerender(<HomeworkAssignmentFlow intent={intent} onFinish={onFinish} />);
    expect(capturedProps).toHaveLength(1);
    const props = capturedProps[0];
    expect(props.isOpen).toBe(true);
    expect(props.preselectedTarget).toEqual({
      type: 'class',
      classId: 'class-9a',
      className: 'Class 9A',
    });
    expect(props.skipTargetSelection).toBe(true);
    expect(props.preselectedMaterialFilter).toBe('test');

    // Committing captures the returned assignmentId and ignores the follow-up modal onClose
    await props.createHomeworkAssignment!({
      materialId: 'm1',
      materialType: 'test',
      title: 'Test 1',
      target: { type: 'class', classId: 'class-9a', className: 'Class 9A' },
      dueDate: new Date('2026-12-10T23:59:00Z'),
      config: { lateSubmissionAllowed: false, feedbackTiming: 'after_completion' },
    });
    act(() => {
      props.onSuccess();
      props.onClose();
    });

    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({
      status: 'committed',
      kind: 'browse',
      assignmentIds: ['hw-browse-1'],
    });
  });

  it('orchestrates batch progression, partial-uncertainty reporting on dismiss, and full commit', async () => {
    const onFinish = vi.fn<(result: HomeworkAssignmentResult) => void>();
    const items = [
      { kind: 'test', contentRef: { contentKind: 'ielts_listening_test' as const, contentId: 'l1', title: 'L1' } },
      { kind: 'test', contentRef: { contentKind: 'thcs_test' as const, contentId: 't1', title: 'T1' } },
    ] as const;

    const submitItem = vi
      .fn()
      .mockResolvedValueOnce('hw-1')
      .mockRejectedValueOnce(Object.assign(new Error('503 timeout'), { status: 503 }));

    const intent: HomeworkAssignmentIntent = {
      kind: 'batch',
      items,
      mapItemToModalProps: (item) => ({
        preselectedMaterialId: item.contentRef.contentId,
        preselectedContentRef: item.contentRef,
        preselectedMaterialFilter: item.contentRef.contentKind === 'thcs_test' ? 'thcs-test' : 'test',
      }),
      submitItem,
    };

    render(<HomeworkAssignmentFlow intent={intent} onFinish={onFinish} />);

    // Confirm target -> advance from slot 0 -> slot 1
    act(() => {
      capturedProps.at(-1)!.onTargetConfirmed!({
        type: 'class',
        classId: 'c1',
        className: 'Class 1',
      });
    });

    const draft0 = {
      materialId: 'l1',
      materialType: 'test' as const,
      title: 'L1',
      target: { type: 'class' as const, classId: 'c1', className: 'Class 1' },
      dueDate: new Date('2026-12-10T23:59:00Z'),
      instructions: 'Carry me',
      config: { lateSubmissionAllowed: false, feedbackTiming: 'after_completion' as const },
    };

    act(() => {
      const advanced = capturedProps.at(-1)!.onConfigureNext!(draft0);
      expect(advanced).toBe(true);
    });

    const slot1Props = capturedProps.at(-1)!;
    expect(slot1Props.preselectedMaterialId).toBe('t1');
    expect(slot1Props.batchProgress).toEqual({ current: 2, total: 2 });
    expect(slot1Props.initialDraft?.instructions).toBe('Carry me');
    expect(slot1Props.nextButtonLabel).toBe('Review assignments →');

    // Submit batch: item 0 commits, item 1 hits 503 uncertainty
    const draft1 = { ...draft0, materialId: 't1', materialType: 'thcs-test' as const, title: 'T1' };
    await expect(slot1Props.onSubmitHomework!(draft1)).rejects.toThrow(/Created 1 of 2/);

    // Dismissing after partial commit reports 'partial' with committedIds + uncertain: true
    act(() => {
      capturedProps.at(-1)!.onClose();
    });

    expect(onFinish).toHaveBeenCalledWith({
      status: 'partial',
      kind: 'batch',
      committedIds: ['hw-1'],
      failedIndex: 1,
      uncertain: true,
      error: expect.stringContaining('Created 1 of 2'),
    });
  });

  it('passes scoped BookRecoveryStore for book-handoff intents without global state', () => {
    const onFinish = vi.fn();
    const store = createBookRecoveryStore();
    render(
      <HomeworkAssignmentFlow
        intent={{
          kind: 'book-handoff',
          bookId: 'book-1',
          unitKey: 'unit-1',
          bookTitle: 'Grade 9 Book',
          bookRecoveryStore: store,
        }}
        onFinish={onFinish}
      />,
    );

    const props = capturedProps.at(-1)!;
    expect(props.bookHomeworkHandoff).toEqual({
      bookId: 'book-1',
      unitKey: 'unit-1',
      bookTitle: 'Grade 9 Book',
    });
    expect(props.bookRecoveryStore).toBe(store);

    act(() => {
      props.onClose();
    });
    expect(onFinish).toHaveBeenCalledWith({
      status: 'cancelled',
      kind: 'book-handoff',
      committedIds: [],
    });
  });
});

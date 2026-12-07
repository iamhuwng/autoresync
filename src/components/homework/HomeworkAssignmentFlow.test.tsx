import { useEffect } from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkCreateModalProps } from './HomeworkCreateModal';
import {
  HomeworkAssignmentFlow,
  type HomeworkAssignmentIntent,
  type HomeworkAssignmentResult,
} from './HomeworkAssignmentFlow';
import { createBookRecoveryStore } from './bookRecoveryStore';
import { dispatchExternalNotificationSafely } from '../notifications/external';
import { resolveNotificationPlan } from '../../services/externalNotifications';

const capturedProps: HomeworkCreateModalProps[] = [];
let modalMountCount = 0;

vi.mock('../notifications/external', () => ({ dispatchExternalNotificationSafely: vi.fn() }));

vi.mock('./HomeworkCreateModal', () => ({
  HomeworkCreateModal: (props: HomeworkCreateModalProps) => {
    useEffect(() => {
      modalMountCount += 1;
    }, []);
    capturedProps.push(props);
    return null;
  },
}));

describe('HomeworkAssignmentFlow', () => {
  beforeEach(() => {
    capturedProps.length = 0;
    modalMountCount = 0;
    vi.mocked(dispatchExternalNotificationSafely).mockReset();
  });

  it('renders nothing when intent is null and maps browse + preselected locked audience cleanly', async () => {
    const onFinish = vi.fn<(result: HomeworkAssignmentResult) => void>();
    const { rerender } = render(<HomeworkAssignmentFlow intent={null} onFinish={onFinish} />);
    expect(capturedProps).toHaveLength(0);

    const intent: HomeworkAssignmentIntent = {
      kind: 'browse',
      audience: {
        mode: 'preselected',
        target: { type: 'class', classId: 'class-9a', className: 'Class 9A' },
        locked: true,
      },
      initialFilter: 'test',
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

    // Built-in modal commit passes committedAssignmentId via onSuccess and ignores follow-up onClose
    act(() => {
      props.onSuccess('hw-browse-builtin-1');
      props.onClose();
    });

    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({
      status: 'committed',
      kind: 'browse',
      assignmentIds: ['hw-browse-builtin-1'],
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
    expect(modalMountCount).toBe(1);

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
      materialTitle: 'L1',
      title: 'L1',
      target: { type: 'class' as const, classId: 'c1', className: 'Class 1' },
      dueDate: new Date('2026-12-10T23:59:00Z'),
      instructions: 'Carry me',
      config: { lateSubmissionAllowed: false, feedbackTiming: 'after_completion' as const },
      externalNotificationPlan: resolveNotificationPlan({
        eventKind: 'homework_assigned', now: Date.now(),
        audience: { kind: 'class', classId: 'c1', studentIds: [] },
      }),
    };

    act(() => {
      const advanced = capturedProps.at(-1)!.onConfigureNext!(draft0);
      expect(advanced).toBe(true);
    });

    // Advancing to slot 1 must mount a fresh HomeworkCreateModal instance
    expect(modalMountCount).toBe(2);
    const slot1Props = capturedProps.at(-1)!;
    expect(slot1Props.preselectedMaterialId).toBe('t1');
    expect(slot1Props.skipTargetSelection).toBe(true);
    expect(slot1Props.batchProgress).toEqual({ current: 2, total: 2 });
    expect(slot1Props.initialDraft?.instructions).toBe('Carry me');
    expect(slot1Props.nextButtonLabel).toBe('Review assignments →');

    // Submit batch: item 0 commits, item 1 hits 503 uncertainty
    const draft1 = { ...draft0, materialId: 't1', materialType: 'thcs-test' as const, title: 'T1' };
    await expect(slot1Props.onSubmitHomework!(draft1)).rejects.toThrow(/Created 1 of 2/);
    expect(dispatchExternalNotificationSafely).toHaveBeenCalledExactlyOnceWith({
      homeworkId: 'hw-1', homeworkTitle: 'L1', plan: draft0.externalNotificationPlan, homeworkFlow: 'standard',
    });
    expect(submitItem.mock.calls[0][0]).not.toHaveProperty('externalNotificationPlan');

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

  it('does not lock batch target selection when preselected audience.locked is false', () => {
    const onFinish = vi.fn();
    const items = [
      { kind: 'test', contentRef: { contentKind: 'ielts_listening_test' as const, contentId: 'l1', title: 'L1' } },
      { kind: 'test', contentRef: { contentKind: 'thcs_test' as const, contentId: 't1', title: 'T1' } },
    ] as const;

    render(
      <HomeworkAssignmentFlow
        intent={{
          kind: 'batch',
          items,
          audience: {
            mode: 'preselected',
            target: { type: 'class', classId: 'c1', className: 'Class 1' },
            locked: false,
          },
          mapItemToModalProps: (item) => ({
            preselectedMaterialId: item.contentRef.contentId,
            preselectedContentRef: item.contentRef,
          }),
          submitItem: vi.fn().mockResolvedValue('hw-1'),
        }}
        onFinish={onFinish}
      />,
    );

    const slot0Props = capturedProps.at(-1)!;
    expect(slot0Props.preselectedTarget).toEqual({
      type: 'class',
      classId: 'c1',
      className: 'Class 1',
    });
    expect(slot0Props.skipTargetSelection).toBe(false);
  });

  it('passes scoped BookRecoveryStore for book-handoff intents and propagates committed assignmentId', () => {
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
      props.onSuccess('book-assign-42');
      props.onClose();
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({
      status: 'committed',
      kind: 'book-handoff',
      assignmentIds: ['book-assign-42'],
    });
  });
});

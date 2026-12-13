import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMaterialsHomework } from './useMaterialsHomework';

const mocks = vi.hoisted(() => ({
  createHomework: vi.fn(),
  notifyCommitted: vi.fn(),
  dispatchExternal: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  modal: null,
}));

vi.mock('../../components/homework/HomeworkCreateModal', () => ({
  HomeworkCreateModal: (props) => {
    mocks.modal = props;
    return <div role="dialog" aria-label="Create Homework Assignment" />;
  },
}));
vi.mock('../../components/modern', () => ({ toast: mocks.toast }));
vi.mock('../../components/notifications/external', () => ({
  dispatchExternalNotificationSafely: mocks.dispatchExternal,
}));
vi.mock('../../services/homeworkAssignmentClient', () => ({
  createHomeworkAssignmentViaWorker: mocks.createHomework,
}));
vi.mock('../../services/notificationProducerClient', () => ({
  notifyCommittedEvent: mocks.notifyCommitted,
}));

const audience = { type: 'class', classId: 'class-1', className: 'Class 1' };
const materials = ['a', 'b'].map((id) => ({
  item: { id, title: `Test ${id}` },
  assignability: {
    assignable: true,
    flow: 'thcs',
    contentRef: { contentKind: 'thcs_test', contentId: id, title: `Test ${id}` },
  },
}));
const draft = (id) => ({
  contentRef: materials.find(({ item }) => item.id === id).assignability.contentRef,
  materialId: id,
  materialType: 'thcs-test',
  materialTitle: `Test ${id}`,
  target: audience,
});

function renderMaterialsHomework() {
  const clearSelection = vi.fn();
  const trackAction = vi.fn();
  let homework;
  function Materials() {
    homework = useMaterialsHomework({ clearSelection, trackAction });
    return homework.overlay;
  }
  const { getByRole, getByText, queryByRole } = render(<Materials />);
  return {
    clearSelection,
    trackAction,
    getByRole,
    getByText,
    queryByRole,
    choose: (name) => fireEvent.click(getByRole('button', { name })),
    open: (entries = materials) => {
      act(() => homework.assignSelectedAssessments(entries.map(({ item }) => item), entries));
    },
    close: () => act(() => mocks.modal.onClose()),
  };
}

function configureFirstMaterial() {
  act(() => {
    mocks.modal.onTargetConfirmed(audience);
    mocks.modal.onConfigureNext(draft('a'));
  });
  expect(mocks.modal.preselectedMaterialId).toBe('b');
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.modal = null;
  mocks.notifyCommitted.mockResolvedValue({ status: 'written' });
});

describe('Materials Homework dismissal', () => {
  it('resumes only the remaining item for the original audience after an explicit choice', async () => {
    mocks.createHomework
      .mockResolvedValueOnce('homework-a')
      .mockRejectedValueOnce(Object.assign(new Error('Rejected'), { status: 400 }))
      .mockResolvedValueOnce('homework-b');
    const { open, close, choose, getByText, queryByRole, clearSelection, trackAction } = renderMaterialsHomework();

    open();
    configureFirstMaterial();
    await expect(mocks.modal.onSubmitHomework(draft('b'))).rejects.toThrow('Rejected');
    close();
    expect(clearSelection).not.toHaveBeenCalled();

    open([...materials].reverse());
    expect(queryByRole('dialog', { name: 'Create Homework Assignment' })).toBeNull();
    expect(getByText('Original audience: Class 1')).toBeInTheDocument();
    expect(getByText('1 of 2 assignments were created.')).toBeInTheDocument();
    choose('Cancel');
    expect(queryByRole('dialog')).toBeNull();
    expect(mocks.createHomework).toHaveBeenCalledTimes(2);

    open([...materials].reverse());
    choose('Resume remaining');
    expect({ ...mocks.modal }).toMatchObject({
      preselectedMaterialId: 'b',
      batchProgress: { current: 1, total: 1 },
      preselectedTarget: audience,
      skipTargetSelection: true,
    });
    close();
    open();
    choose('Resume remaining');
    expect(mocks.modal.preselectedMaterialId).toBe('b');
    await mocks.modal.onSubmitHomework(draft('b'));
    act(() => mocks.modal.onSuccess());

    expect(mocks.createHomework.mock.calls).toEqual([[draft('a')], [draft('b')], [draft('b')]]);
    expect(mocks.dispatchExternal.mock.calls.map(([event]) => event.homeworkId)).toEqual([
      'homework-a', 'homework-b',
    ]);
    await waitFor(() => expect(mocks.notifyCommitted.mock.calls).toEqual([
      [{ eventKind: 'thcs-homework-assigned', homeworkId: 'homework-a' }],
      [{ eventKind: 'thcs-homework-assigned', homeworkId: 'homework-b' }],
    ]));
    expect(mocks.toast.success).toHaveBeenCalledWith('Created 2 homework assignments.');
    expect(clearSelection).toHaveBeenCalledOnce();
    expect(trackAction).toHaveBeenCalledWith('assignSelectedMaterials', expect.objectContaining({ count: 2 }));
    expect(trackAction).toHaveBeenCalledWith('resumeMaterialsHomeworkBatch', { count: 1 });

    open();
    expect(mocks.modal.preselectedMaterialId).toBe('a');
  });

  it('starts a new batch with all selected materials and an unlocked audience after a partial failure', async () => {
    mocks.createHomework
      .mockResolvedValueOnce('homework-a')
      .mockRejectedValueOnce(Object.assign(new Error('Rejected'), { status: 400 }))
      .mockResolvedValueOnce('new-homework-b')
      .mockResolvedValueOnce('new-homework-a');
    const { open, close, choose, clearSelection } = renderMaterialsHomework();

    open();
    configureFirstMaterial();
    await expect(mocks.modal.onSubmitHomework(draft('b'))).rejects.toThrow('Rejected');
    close();

    open([...materials].reverse());
    choose('Start new assignment');
    expect(mocks.modal).toMatchObject({
      preselectedMaterialId: 'b',
      batchProgress: { current: 1, total: 2 },
    });
    expect(mocks.modal.preselectedTarget).toBeUndefined();
    expect(mocks.modal.skipTargetSelection).toBeUndefined();
    expect(mocks.createHomework).toHaveBeenCalledTimes(2);

    const newAudience = { type: 'class', classId: 'class-2', className: 'Class 2' };
    act(() => {
      mocks.modal.onTargetConfirmed(newAudience);
      mocks.modal.onConfigureNext({ ...draft('b'), target: newAudience });
    });
    await mocks.modal.onSubmitHomework({ ...draft('a'), target: newAudience });
    act(() => mocks.modal.onSuccess());

    expect(mocks.createHomework.mock.calls).toEqual([
      [draft('a')], [draft('b')],
      [{ ...draft('b'), target: newAudience }], [{ ...draft('a'), target: newAudience }],
    ]);
    expect(clearSelection).toHaveBeenCalledOnce();
  });

  it.each([false, true])('requires a deliberate fresh start after an uncertain response (earlier commit: %s)', async (earlierCommit) => {
    if (earlierCommit) mocks.createHomework.mockResolvedValueOnce('homework-a');
    mocks.createHomework.mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { status: 503 }));
    const { open, close, choose, getByText, queryByRole, clearSelection, trackAction } = renderMaterialsHomework();

    open();
    configureFirstMaterial();
    await expect(mocks.modal.onSubmitHomework(draft('b'))).rejects.toThrow('could not be confirmed');
    close();

    open([...materials].reverse());
    expect(queryByRole('dialog', { name: 'Create Homework Assignment' })).toBeNull();
    expect(queryByRole('button', { name: 'Resume remaining' })).toBeNull();
    expect(getByText(/Check Homework before assigning/)).toBeInTheDocument();
    expect(getByText('Original audience: Class 1')).toBeInTheDocument();
    expect(mocks.toast.error).toHaveBeenLastCalledWith(expect.stringContaining('Check Homework'));
    choose('I checked Homework. Start new assignment');
    expect(mocks.modal.preselectedMaterialId).toBe('b');
    expect(mocks.modal.batchProgress.total).toBe(2);
    expect(mocks.modal.preselectedTarget).toBeUndefined();
    expect(mocks.modal.skipTargetSelection).toBeUndefined();
    expect(trackAction).toHaveBeenCalledWith('startNewMaterialsHomeworkBatch', {
      count: 2,
      previousOutcomeUncertain: true,
    });
    close();

    open();
    expect(queryByRole('dialog', { name: 'Previous homework batch' })).toBeInTheDocument();
    expect(queryByRole('button', { name: 'Resume remaining' })).toBeNull();
    expect(mocks.createHomework).toHaveBeenCalledTimes(earlierCommit ? 2 : 1);
    expect(mocks.notifyCommitted).toHaveBeenCalledTimes(earlierCommit ? 1 : 0);
    expect(clearSelection).not.toHaveBeenCalled();
  });

  it('starts a fresh batch after the first request is definitively rejected', async () => {
    mocks.createHomework.mockRejectedValueOnce(Object.assign(new Error('Rejected'), { status: 400 }));
    const { open, close } = renderMaterialsHomework();

    open();
    configureFirstMaterial();
    await expect(mocks.modal.onSubmitHomework(draft('b'))).rejects.toThrow('Rejected');
    close();

    open();
    expect(mocks.modal.preselectedMaterialId).toBe('a');
    expect(mocks.modal.skipTargetSelection).toBeUndefined();
    expect(mocks.notifyCommitted).not.toHaveBeenCalled();
  });
});

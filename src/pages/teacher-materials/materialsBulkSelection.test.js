import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../../components/modern/ToastNotification';
import {
  buildMaterialsBulkSelection,
  canEditAssessment,
  canSelectAssessment,
  canSelectBook,
  isAssessmentOwner,
} from './materialsBulkSelection';

vi.mock('../../components/modern/ToastNotification', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const ownerId = 'teacher-1';
const thcs = { id: 'thcs', ownerId, testType: 'THCS-THPT', status: 'published', isComplete: true };
const writing = { id: 'writing', ownerId, testType: 'IELTS', skill: 'Writing', status: 'published', isComplete: true };
const reading = { id: 'reading', ownerId, deliveryEngine: 'reading-v2', materialKind: 'full-test' };
const listening = { id: 'listening', ownerId, producerId: 'listening-v2' };
const passage = {
  materialId: 'passage',
  isOwner: true,
  accessible: true,
  hasStudentSafeProjection: true,
  publishedSnapshotVersionId: 'version-1',
};

function setup(collection, selected, ids = selected.map((item) => item.id)) {
  const confirmAction = vi.fn().mockResolvedValue(true);
  const commands = {
    assessments: {
      assign: vi.fn(), deleteOne: vi.fn(), deleteConfirmed: vi.fn(), removeConfirmed: vi.fn(), refresh: vi.fn(),
    },
    drafts: { delete: vi.fn(), refresh: vi.fn() },
    passages: {
      assign: vi.fn(), archive: vi.fn(), compose: vi.fn(),
      composition: { busy: false, label: 'Create full test from selected' },
    },
    books: { archive: vi.fn() },
    setSelectedIds: vi.fn((update) => { ids = update(ids); }),
    trackAction: vi.fn(),
    confirmAction,
  };
  const model = () => buildMaterialsBulkSelection({ collection, selected, ownerId, role: 'teacher' }, commands);
  const action = (key) => model().actions.find((entry) => entry.key === key);
  return { action, commands, confirmAction, model, remaining: () => ids };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('Materials selection policy', () => {
  it('keeps legacy test ownership, admin editing, selectable public rows and owner-only Books', () => {
    expect(isAssessmentOwner({ createdBy: ownerId }, ownerId)).toBe(true);
    expect(isAssessmentOwner({}, ownerId)).toBe(true);
    expect(isAssessmentOwner({}, undefined)).toBe(false);
    const foreign = { ...thcs, ownerId: 'someone-else', isComplete: false };
    expect(canEditAssessment(foreign, ownerId, 'super_admin')).toBe(true);
    expect(canEditAssessment(foreign, undefined, 'super_admin')).toBe(false);
    expect(canSelectAssessment(foreign, 'my', ownerId, 'teacher')).toBe(false);
    expect(canSelectAssessment(foreign, 'public', ownerId, 'teacher')).toBe(true);
    expect(canSelectBook({ isOwner: false })).toBe(false);
    expect(canSelectBook({ isOwner: true })).toBe(true);

    const { model } = setup('public', [{ ...foreign, ownerId }]);
    expect(model()).toMatchObject({
      itemLabel: 'public tests',
      actions: [{ key: 'assign-selected-tests', disabled: true, disabledReason: expect.any(String) }],
    });
    expect(model().actions[0].onClick).toBeUndefined();
  });

  it('routes masters to family review and keeps separate simple and unavailable actions', async () => {
    const foreign = { ...thcs, id: 'foreign', ownerId: 'someone-else' };
    const { action, commands, model } = setup('my', [thcs, reading, listening, foreign]);
    expect(model().actions.map(({ key, label }) => [key, label])).toEqual([
      ['assign-selected-tests', 'Assign homework'],
      ['review-selected-reading-v2-masters', 'Review Reading V2 removal'],
      ['delete-selected-tests', 'Delete simple selected'],
      ['archive-selected-listening-v2-tests', 'Review Listening V2 archive'],
      ['delete-unavailable-tests', '1 cannot be deleted'],
    ]);
    expect(action('assign-selected-tests').disabled).toBe(true);
    await action('review-selected-reading-v2-masters').onClick();
    await action('archive-selected-listening-v2-tests').onClick();
    expect(commands.assessments.deleteOne.mock.calls).toEqual([
      [reading, { source: 'teacher_materials_selection_toolbar' }],
      [listening, { source: 'teacher_materials_selection_toolbar' }],
    ]);
    expect(commands.assessments.deleteConfirmed).not.toHaveBeenCalled();
    expect(commands.trackAction).toHaveBeenCalledWith('archiveSelectedMaterials', expect.objectContaining({ materialKind: 'listening-v2' }));
  });

  it('disables only the applicable review when multiple masters of a family are selected', () => {
    const { action } = setup('my', [reading, { ...reading, id: 'second-reading' }, listening]);
    expect(action('review-selected-reading-v2-masters')).toMatchObject({ disabled: true, onClick: undefined });
    expect(action('archive-selected-listening-v2-tests').disabled).toBe(false);
    const multipleListening = setup('my', [reading, listening, { ...listening, id: 'second-listening' }]);
    expect(multipleListening.action('archive-selected-listening-v2-tests')).toMatchObject({ disabled: true, onClick: undefined });
  });

  it('passes one ordered assignment record per eligible selected test or passage to Homework', () => {
    const tests = setup('my', [thcs, writing]);
    tests.action('assign-selected-tests').onClick();
    expect(tests.commands.assessments.assign).toHaveBeenCalledWith(
      [thcs, writing],
      [
        { item: thcs, assignability: expect.objectContaining({ contentRef: expect.objectContaining({ contentId: 'thcs' }) }) },
        { item: writing, assignability: expect.objectContaining({ contentRef: expect.objectContaining({ contentId: 'writing' }) }) },
      ],
    );

    const second = { ...passage, materialId: 'second-passage', isOwner: false };
    const passages = setup('reading-passage', [passage, second]);
    passages.action('assign-selected-reading-passages').onClick();
    expect(passages.commands.passages.assign.mock.calls[0][1].map(({ assignability }) => assignability.contentRef.contentId))
      .toEqual(['passage', 'second-passage']);
    expect(passages.action('archive-selected-reading-passages').disabled).toBe(true);
    const books = setup('book', [{ id: 'book', isOwner: false }]);
    expect(books.action('archive-selected-books')).toMatchObject({ disabled: true, onClick: undefined });
  });

  it('lets an owner archive an unsafe passage and delegates composition and Book archive', () => {
    const unsafe = { ...passage, hasStudentSafeProjection: false };
    const passages = setup('reading-passage', [unsafe]);
    expect(passages.action('assign-selected-reading-passages').disabled).toBe(true);
    passages.action('archive-selected-reading-passages').onClick();
    passages.action('create-full-test-from-selected').onClick();
    expect(passages.commands.passages.archive).toHaveBeenCalledWith([unsafe]);
    expect(passages.commands.passages.compose).toHaveBeenCalledWith([unsafe]);
    passages.commands.passages.composition.busy = true;
    expect(passages.action('create-full-test-from-selected')).toMatchObject({ disabled: true, onClick: undefined });

    const book = { id: 'book', isOwner: true };
    const books = setup('book', [book]);
    books.action('archive-selected-books').onClick();
    expect(books.commands.books.archive).toHaveBeenCalledWith([book], true);
  });
});

describe('Materials bulk removal commands', () => {
  it('reconciles confirmed test deletions after all writes settle and keeps failed and unattempted rows selected', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { action, commands, remaining } = setup('my', [thcs, writing, reading]);
    let finishWriting;
    commands.assessments.deleteConfirmed
      .mockRejectedValueOnce(new Error('permission denied'))
      .mockImplementationOnce(() => new Promise((resolve) => { finishWriting = resolve; }));

    const result = action('delete-selected-tests').onClick();
    await vi.waitFor(() => expect(finishWriting).toBeTypeOf('function'));
    expect(commands.assessments.refresh).not.toHaveBeenCalled();
    finishWriting();
    await result;

    expect(commands.confirmAction).toHaveBeenCalledWith({
      title: 'Delete selected tests',
      message: 'Delete 2 selected tests? This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    expect(commands.assessments.deleteConfirmed.mock.calls).toEqual([[thcs], [writing]]);
    expect(commands.assessments.removeConfirmed).toHaveBeenCalledExactlyOnceWith(['writing']);
    expect(commands.assessments.refresh).not.toHaveBeenCalled();
    expect(remaining()).toEqual(['thcs', 'reading']);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Deleted 1 of 2'));
    expect(log).toHaveBeenCalled();
  });

  it('keeps single test cancellation and the domain command’s confirmation path', async () => {
    const { action, commands, confirmAction, remaining } = setup('my', [thcs]);
    commands.assessments.deleteOne.mockResolvedValueOnce('cancelled').mockResolvedValueOnce('deleted');
    await action('delete-selected-tests').onClick();
    expect(remaining()).toEqual(['thcs']);
    expect(commands.assessments.refresh).not.toHaveBeenCalled();
    await action('delete-selected-tests').onClick();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(remaining()).toEqual([]);
    expect(commands.assessments.removeConfirmed).toHaveBeenCalledExactlyOnceWith(['thcs']);
    expect(commands.assessments.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the loaded list intact when a single simple deletion leaves a master selected', async () => {
    const { action, commands, remaining } = setup('my', [thcs, reading]);
    commands.assessments.deleteOne.mockResolvedValue('deleted');
    await action('delete-selected-tests').onClick();
    expect(commands.assessments.removeConfirmed).toHaveBeenCalledExactlyOnceWith(['thcs']);
    expect(commands.assessments.refresh).not.toHaveBeenCalled();
    expect(remaining()).toEqual(['reading']);
  });

  it('passes kind-qualified draft targets and keeps the failed same-ID draft selected', async () => {
    const listeningDraft = { id: 'shared', draftKind: 'listening', conflictToken: 4 };
    const writingDraft = { id: 'shared', draftKind: 'writing' };
    const { action, commands, confirmAction, remaining } = setup(
      'drafts', [listeningDraft, writingDraft], ['listening:shared', 'writing:shared', 'thcs:new-selection'],
    );
    commands.drafts.delete.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await action('delete-selected-drafts').onClick();

    expect(confirmAction).toHaveBeenCalledWith({
      title: 'Remove selected drafts',
      message: 'Discard 1 Listening draft and delete 1 other draft?',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    expect(commands.drafts.delete.mock.calls).toEqual([[listeningDraft], [writingDraft]]);
    expect(remaining()).toEqual(['writing:shared', 'thcs:new-selection']);
    expect(commands.drafts.refresh).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Removed 1 of 2'));
  });

  it('refreshes Drafts once on full success and announces discard and delete accurately', async () => {
    const selected = [{ id: 'first', draftKind: 'listening' }, { id: 'second', draftKind: 'listening-v2' }];
    const { action, commands, remaining } = setup('drafts', selected, ['listening:first', 'listening-v2:second']);
    commands.drafts.delete.mockResolvedValue(true);
    await action('delete-selected-drafts').onClick();
    expect(remaining()).toEqual([]);
    expect(commands.drafts.refresh).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Discarded 1 Listening draft and deleted 1 draft.');
  });

  it('aborts bulk deletion when confirmAction returns false and fails clearly if confirmAction is missing', async () => {
    const { action, commands, confirmAction, remaining } = setup('my', [thcs, writing]);
    confirmAction.mockResolvedValueOnce(false);
    await action('delete-selected-tests').onClick();
    expect(commands.assessments.deleteConfirmed).not.toHaveBeenCalled();
    expect(remaining()).toEqual(['thcs', 'writing']);

    const { actions } = buildMaterialsBulkSelection(
      { collection: 'my', selected: [thcs, writing], ownerId, role: 'teacher' },
      { ...commands, confirmAction: undefined },
    );
    const deleteAction = actions.find((entry) => entry.key === 'delete-selected-tests');
    await expect(deleteAction.onClick()).rejects.toThrow(/confirmAction callback/i);
  });
});

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTeacherBookWorkflow } from './useTeacherBookWorkflow';
import { updateBookMetadata } from '../../services/materialCatalog/materialBooks.service';
import { createBookSuccessorClient } from '../../services/materialCatalog/bookSuccessor.service';
import { toast } from '../modern';

vi.mock('../../services/materialCatalog/materialBooks.service', () => ({
  updateBookMetadata: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../services/materialCatalog/bookSuccessor.service', async (importOriginal) => ({
  ...(await importOriginal()),
  createBookSuccessorClient: vi.fn(),
}));
vi.mock('../modern', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('./BookEditorModal', () => ({ default: () => null }));
vi.mock('./CreateBookModal', () => ({ default: () => null }));

const card = {
  bookId: 'book-1', isOwner: true, bookMode: 'materials', title: 'Cached title',
  updatedAt: '2026-12-10T00:00:00.000Z',
};
const canonical = {
  bookId: card.bookId, ownerId: 'teacher-1', bookMode: 'materials', title: 'Current title',
  updatedAt: '2026-12-11T00:00:00.000Z',
};
const user = { uid: 'teacher-1' };

function ChangeModeHarness({ repository, setScope, refreshBooks }) {
  const workflow = useTeacherBookWorkflow({
    user, canOpenEditor: true, repository, setScope, refreshBooks, trackAction: vi.fn(),
  });
  return <>
    <button onClick={(event) => workflow.openSuccessor(card, event.currentTarget)}>Change mode</button>
    {workflow.overlays}
  </>;
}

it('opens from the canonical Book and reuses the same operation on submit retry', async () => {
  let resolveBook;
  const repository = { readBook: vi.fn(() => new Promise((resolve) => { resolveBook = resolve; })) };
  const create = vi.fn()
    .mockRejectedValueOnce(new Error('Temporary failure'))
    .mockResolvedValueOnce({ status: 'replayed', successor: { bookId: 'successor-1', bookMode: 'pdf', title: canonical.title } });
  createBookSuccessorClient.mockReturnValue({ create });
  const setScope = vi.fn();
  const refreshBooks = vi.fn();
  render(<ChangeModeHarness repository={repository} setScope={setScope} refreshBooks={refreshBooks} />);

  const changeMode = screen.getByRole('button', { name: 'Change mode' });
  fireEvent.click(changeMode);
  fireEvent.click(changeMode);
  expect(repository.readBook).toHaveBeenCalledExactlyOnceWith(card.bookId);
  expect(screen.queryByRole('dialog')).toBeNull();

  await act(async () => resolveBook(canonical));
  expect(screen.getByRole('dialog', { name: 'Create PDF source successor' })).toBeInTheDocument();
  expect(screen.getByText(canonical.title)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Use PDF source' } });
  const submit = screen.getByRole('button', { name: 'Create PDF source successor' });
  fireEvent.click(submit);
  await screen.findByRole('alert');
  expect(create).toHaveBeenCalledExactlyOnceWith({
    predecessorBookId: canonical.bookId, expectedUpdatedAt: canonical.updatedAt,
    targetMode: 'pdf', reason: 'Use PDF source', operationId: expect.any(String),
  });

  await act(async () => { fireEvent.click(submit); });
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1][0]).toEqual(create.mock.calls[0][0]);
  expect(repository.readBook).toHaveBeenCalledTimes(1);
  expect(setScope).toHaveBeenCalledWith('private');
  expect(refreshBooks).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps Change mode closed if a cached owned card no longer matches canonical ownership', async () => {
  const repository = { readBook: vi.fn().mockResolvedValue({ ...canonical, ownerId: 'teacher-2' }) };
  render(<ChangeModeHarness repository={repository} />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Change mode' })); });

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Could not load the original Book.'));
});

it('archives eligible private Books and retains pending-review Books from a mixed selection', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const repository = {};
  const removeArchivedBooks = vi.fn();
  const { result } = renderHook(() => useTeacherBookWorkflow({
    user: { uid: 'teacher-1' },
    role: 'teacher',
    repository,
    removeArchivedBooks,
    trackAction: vi.fn(),
  }));

  try {
    await act(() => result.current.archiveBooks([
      { bookId: 'private-book', isOwner: true, visibility: 'private' },
      { bookId: 'pending-book', isOwner: true, visibility: 'public-library-pending-review' },
    ], true));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Archive 1 of 2 selected Books?'));
    expect(updateBookMetadata).toHaveBeenCalledExactlyOnceWith(
      'private-book', { status: 'archived' }, repository, expect.objectContaining({ actorId: 'teacher-1' }),
    );
    expect(removeArchivedBooks).toHaveBeenCalledWith(new Set(['private-book']));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Set the Book to Private in Book settings'));
  } finally {
    confirm.mockRestore();
  }
});

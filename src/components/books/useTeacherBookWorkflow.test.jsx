import { act, fireEvent, render, screen } from '@testing-library/react';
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

function ArchiveHarness({
  books, bulk = false, role = 'teacher', repository = {}, removeArchivedBooks = vi.fn(),
  trackAction = vi.fn(), fallbackRef,
}) {
  const workflow = useTeacherBookWorkflow({
    user,
    role,
    canOpenEditor: true,
    repository,
    removeArchivedBooks,
    getReturnFocusTarget: () => fallbackRef?.current ?? null,
    trackAction,
  });
  return <>
    <div tabIndex={-1} ref={fallbackRef} data-testid="fallback-focus" />
    <button onClick={() => workflow.archiveBooks(books, bulk)}>Archive action</button>
    {workflow.overlays}
  </>;
}

it('archives a single private Book through TeacherConfirmDialog without window.confirm, shows busy state, and restores focus', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
  let resolveArchive;
  updateBookMetadata.mockImplementationOnce(() => new Promise((resolve) => { resolveArchive = resolve; }));
  const repository = {};
  const removeArchivedBooks = vi.fn();
  const trackAction = vi.fn();
  const fallbackRef = { current: null };

  try {
    render(
      <ArchiveHarness
        books={[{
          bookId: 'pdf-draft-1',
          isOwner: true,
          bookMode: 'pdf',
          visibility: 'private',
          status: 'draft-empty',
          title: 'Collins English for Life',
        }]}
        repository={repository}
        removeArchivedBooks={removeArchivedBooks}
        trackAction={trackAction}
        fallbackRef={fallbackRef}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Archive action' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Archive Book' })).toBeInTheDocument();
    expect(screen.getByText('Archive "Collins English for Life"?')).toBeInTheDocument();

    const confirmButton = screen.getByRole('button', { name: 'Archive' });
    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);
    expect(screen.getByRole('button', { name: 'Archiving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(updateBookMetadata).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveArchive({});
      await Promise.resolve();
    });

    expect(updateBookMetadata).toHaveBeenCalledWith(
      'pdf-draft-1',
      { status: 'archived' },
      repository,
      expect.objectContaining({ actorId: 'teacher-1', actorRole: 'teacher' }),
    );
    expect(trackAction).toHaveBeenCalledWith('archiveBook', {
      bookId: 'pdf-draft-1',
      source: 'teacher_materials_book_card',
    });
    expect(removeArchivedBooks).toHaveBeenCalledWith(new Set(['pdf-draft-1']));
    expect(toast.success).toHaveBeenCalledWith('Archived "Collins English for Life".');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(fallbackRef.current);
  } finally {
    confirmSpy.mockRestore();
  }
});

it('cancels Book archiving via Cancel without mutating and restores focus to the launcher', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm');
  updateBookMetadata.mockClear();

  try {
    render(
      <ArchiveHarness
        books={[{ bookId: 'book-cancel', isOwner: true, visibility: 'private', title: 'Cancel Me' }]}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Archive action' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Archive Book' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await Promise.resolve();
    });

    expect(updateBookMetadata).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally {
    confirmSpy.mockRestore();
  }
});

it('archives eligible private Books and retains pending-review Books from a mixed bulk selection via TeacherConfirmDialog', async () => {
  const confirmSpy = vi.spyOn(window, 'confirm');
  updateBookMetadata.mockClear();
  toast.warning.mockClear();
  toast.success.mockClear();
  const repository = {};
  const removeArchivedBooks = vi.fn();
  const trackAction = vi.fn();

  try {
    render(
      <ArchiveHarness
        books={[
          { bookId: 'private-book', isOwner: true, visibility: 'private', title: 'Private Book' },
          { bookId: 'pending-book', isOwner: true, visibility: 'public-library-pending-review', title: 'Pending Book' },
        ]}
        bulk
        repository={repository}
        removeArchivedBooks={removeArchivedBooks}
        trackAction={trackAction}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Archive action' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Archive selected Books' })).toBeInTheDocument();
    expect(screen.getByText(/Archive 1 of 2 selected Books\?/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
      await Promise.resolve();
    });

    expect(updateBookMetadata).toHaveBeenCalledExactlyOnceWith(
      'private-book', { status: 'archived' }, repository, expect.objectContaining({ actorId: 'teacher-1' }),
    );
    expect(trackAction).toHaveBeenCalledWith('archiveSelectedMaterials', {
      count: 1,
      materialKind: 'book',
      source: 'teacher_materials_selection_toolbar',
    });
    expect(removeArchivedBooks).toHaveBeenCalledWith(new Set(['private-book']));
    expect(toast.success).toHaveBeenCalledWith('Archived 1 Books.');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Set the Book to Private in Book settings'));
  } finally {
    confirmSpy.mockRestore();
  }
});

it('announces a safe permission message without leaking raw database paths when archiving fails with PERMISSION_DENIED', async () => {
  toast.error.mockClear();
  updateBookMetadata.mockRejectedValueOnce(new Error('PERMISSION_DENIED at /material_catalog/books/pdf-draft-1'));
  render(
    <ArchiveHarness
      books={[{ bookId: 'pdf-draft-1', isOwner: true, visibility: 'private', title: 'Draft PDF Book' }]}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Archive action' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await Promise.resolve();
  });

  expect(toast.error).toHaveBeenCalledWith(
    'Could not archive this Book because permission was denied. Refresh and try again.',
  );
  expect(toast.error.mock.calls[0][0]).not.toContain('material_catalog');
});

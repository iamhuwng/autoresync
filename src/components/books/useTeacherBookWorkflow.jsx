import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../modern';
import { TeacherConfirmDialog } from '../teacher-ui/TeacherConfirmDialog';
import { BOOK_ACTIVITY_ROLLOUT_GATES, isBookActivityRolloutGateEnabled } from '../../config/bookActivityRolloutGates';
import { createBookDraft, updateBookMetadata } from '../../services/materialCatalog/materialBooks.service';
import { createBookSuccessorClient } from '../../services/materialCatalog/bookSuccessor.service';
import { getBookSelectionId } from '../../hooks/test/useMaterialSelection';
import BookEditorModal from './BookEditorModal';
import CreateBookModal from './CreateBookModal';
import CreateBookSuccessorModal from './CreateBookSuccessorModal';

const PRIVATE_ARCHIVE_REQUIRED =
  'Set the Book to Private in Book settings before archiving. Ask a moderator if the setting is unavailable.';

function formatBookArchiveFailureMessage(error, bulk) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/permission[_ ]denied/i.test(message)) {
    return bulk
      ? 'Could not archive selected Books because permission was denied. Refresh and try again.'
      : 'Could not archive this Book because permission was denied. Refresh and try again.';
  }
  if (/Material Book not found/i.test(message)) {
    return bulk
      ? 'One or more selected Books could not be found. Refresh and try again.'
      : 'This Book could not be found. Refresh and try again.';
  }
  if (/Material Book validation failed/i.test(message)) {
    return bulk
      ? 'Could not archive selected Books because required Book metadata is invalid.'
      : 'Could not archive this Book because required Book metadata is invalid.';
  }
  return bulk ? 'Failed to archive selected Books.' : 'Failed to archive Book.';
}

export function useTeacherBookWorkflow({
  user, role, canOpenEditor, testTypes, repository, setScope, refreshBooks, removeArchivedBooks,
  getReturnFocusTarget, trackAction,
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editor, setEditor] = useState(null);
  const [successorEntry, setPredecessor] = useState(null);
  const [archiveConfirm, setArchiveConfirm] = useState(null);
  const [archiving, setArchiving] = useState(false);
  const predecessor = canOpenEditor && successorEntry?.book.ownerId === user?.uid ? successorEntry : null;
  const createLauncher = useRef(null);
  const successorRead = useRef(null);
  const successorOperation = useRef(null);
  const validation = { actorId: user?.uid || '', actorRole: role || 'teacher', testTypeConfigs: testTypes };
  const pdfModeEnabled = isBookActivityRolloutGateEnabled(BOOK_ACTIVITY_ROLLOUT_GATES.create);
  const successorClient = useMemo(() => createBookSuccessorClient({
    baseUrl: import.meta.env.VITE_BOOK_SUCCESSOR_WORKER_URL
      || import.meta.env.VITE_R2_UPLOAD_WORKER_URL || '',
    getIdToken: async () => {
      if (typeof user?.getIdToken !== 'function') {
        throw new Error('Book successor authorization is unavailable.');
      }
      return user.getIdToken();
    },
  }), [user]);

  useEffect(() => () => {
    successorRead.current = null;
  }, [canOpenEditor, repository, user?.uid]);

  const openEditor = (book, { launcher, source, intent = 'edit', focus }) => {
    const bookId = getBookSelectionId(book);
    if (!canOpenEditor || !bookId) return;
    setEditor({ bookId, intent, focus, launcher });
    trackAction('teacher_materials_book_editor_opened', { bookId, bookMode: book.bookMode, source });
  };

  const openCreate = (event) => {
    if (!canOpenEditor) return;
    createLauncher.current = event?.currentTarget ?? null;
    trackAction('openCreateBookModal', { source: 'teacher_lobby_book_tab' });
    trackAction('teacher_materials_book_create_opened', { source: 'teacher_lobby_book_tab' });
    setCreateOpen(true);
  };

  const closeCreate = () => {
    setCreateOpen(false);
    createLauncher.current?.focus({ preventScroll: true });
  };

  const saveBook = async (value) => {
    if (!user?.uid || !canOpenEditor) throw new Error('Book creation is unavailable.');
    if (value.bookMode === 'pdf' && !pdfModeEnabled) {
      throw new Error('PDF Book creation is safely unavailable right now.');
    }
    const book = await createBookDraft({ ...value, ownerId: user.uid }, repository, validation);
    const details = {
      source: 'teacher_materials_book_modal', bookMode: value.bookMode, visibility: value.visibility,
    };
    trackAction('createBook', { ...details, testTypeIds: value.testTypeIds });
    trackAction('teacher_materials_book_created', {
      ...details, bookId: book.bookId, testTypeCount: value.testTypeIds.length,
    });
    toast.success(`Created "${book.title}".`);
    setCreateOpen(false);
    // Pending-review Books are indexed for the owner until they are published.
    setScope('private');
    refreshBooks();
    openEditor(book, {
      source: 'teacher_materials_book_created',
      intent: book.bookMode === 'pdf' ? 'create' : 'edit',
      launcher: createLauncher.current,
    });
  };

  const openBook = (book, launcher, options) => {
    if (!canOpenEditor || !getBookSelectionId(book)) return;
    const source = 'teacher_materials_book_card';
    trackAction('openBook', { bookId: getBookSelectionId(book), source });
    openEditor(book, { launcher, source, focus: options?.focus });
  };

  const openSuccessor = async (book, launcher) => {
    const bookId = getBookSelectionId(book);
    if (!canOpenEditor || !user?.uid || !book?.isOwner || !bookId || predecessor || successorRead.current) return;
    const read = Symbol();
    successorRead.current = read;
    try {
      const canonical = await repository.readBook(bookId);
      if (successorRead.current !== read) return;
      if (canonical?.bookId !== bookId || canonical.ownerId !== user.uid
        || canonical.status === 'archived' || !canonical.updatedAt) {
        throw new Error('Book is unavailable.');
      }
      setPredecessor({ book: canonical, launcher });
      trackAction('teacher_materials_book_successor_opened', {
        bookId, fromMode: canonical.bookMode || 'materials', source: 'teacher_materials_book_card',
      });
    } catch {
      if (successorRead.current !== read) return;
      trackAction('teacher_materials_book_successor_failed', {
        predecessorBookId: bookId, source: 'teacher_materials_book_card',
      });
      toast.error('Could not load the original Book. Refresh and try changing mode again.');
    } finally {
      if (successorRead.current === read) successorRead.current = null;
    }
  };

  const closeSuccessor = () => {
    const bookId = getBookSelectionId(predecessor?.book);
    if (bookId) trackAction('teacher_materials_book_successor_canceled', {
      bookId, source: 'teacher_materials_book_successor_modal',
    });
    predecessor?.launcher?.focus({ preventScroll: true });
    setPredecessor(null);
  };

  const createSuccessor = async ({ reason, targetMode }) => {
    const book = predecessor?.book;
    const predecessorBookId = getBookSelectionId(book);
    try {
      if (!predecessorBookId || !book.updatedAt) {
        throw new Error('The original Book must be reloaded before changing mode.');
      }
      const request = { predecessorBookId, expectedUpdatedAt: book.updatedAt, targetMode, reason };
      const key = JSON.stringify([user?.uid, request]);
      if (successorOperation.current?.key !== key) {
        successorOperation.current = { key, operationId: crypto.randomUUID() };
      }
      const result = await successorClient.create({ ...request, operationId: successorOperation.current.operationId });
      successorOperation.current = null;
      trackAction('teacher_materials_book_successor_created', {
        predecessorBookId, successorBookId: result.successor.bookId, fromMode: book.bookMode || 'materials',
        toMode: targetMode, replayed: result.status === 'replayed', source: 'teacher_materials_book_successor_modal',
      });
      toast.success(`Created "${result.successor.title}" as a ${targetMode === 'pdf' ? 'PDF source' : 'Materials'} successor.`);
      setPredecessor(null);
      setScope('private');
      refreshBooks();
      openEditor(result.successor, {
        source: 'teacher_materials_book_successor_modal',
        intent: targetMode === 'pdf' ? 'create' : 'edit',
        launcher: predecessor.launcher,
      });
    } catch (error) {
      trackAction('teacher_materials_book_successor_failed', {
        predecessorBookId, fromMode: book?.bookMode || 'materials', toMode: targetMode,
        source: 'teacher_materials_book_successor_modal',
      });
      toast.error(error instanceof Error ? error.message : 'Could not create the successor Book.');
      throw error;
    }
  };

  const restoreArchiveFocus = (launcher, preferFallback = false) => {
    const target = !preferFallback && launcher?.isConnected
      ? launcher
      : getReturnFocusTarget?.();
    if (target && typeof target.focus === 'function') {
      queueMicrotask(() => {
        if (target.isConnected) target.focus({ preventScroll: true });
      });
    }
  };

  const archiveBooks = (books, bulk = false) => {
    if (archiving) return;
    const owned = books.filter((book) => book?.isOwner && getBookSelectionId(book));
    if (owned.length === 0 || !user?.uid) return;
    const eligible = role === 'super_admin' ? owned : owned.filter((book) => book.visibility === 'private');
    const skipped = owned.length - eligible.length;
    if (!eligible.length) {
      toast.error(PRIVATE_ARCHIVE_REQUIRED);
      return;
    }
    const message = bulk
      ? skipped
        ? `Archive ${eligible.length} of ${owned.length} selected Books? The others must be set to Private first.`
        : `Archive ${eligible.length} selected Books?`
      : `Archive "${eligible[0].title || 'this Book'}"?`;
    const launcher = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setArchiveConfirm({
      eligible,
      owned,
      skipped,
      bulk,
      launcher,
      title: bulk ? 'Archive selected Books' : 'Archive Book',
      message,
    });
  };

  const closeArchiveConfirm = () => {
    if (archiving) return;
    const launcher = archiveConfirm?.launcher ?? null;
    setArchiveConfirm(null);
    restoreArchiveFocus(launcher, false);
  };

  const confirmArchiveBooks = async () => {
    if (!archiveConfirm || archiving || !user?.uid) return;
    const { eligible, owned, skipped, bulk, launcher } = archiveConfirm;
    setArchiving(true);
    const source = bulk ? 'teacher_materials_selection_toolbar' : 'teacher_materials_book_card';
    if (bulk) trackAction('archiveSelectedMaterials', { count: eligible.length, materialKind: 'book', source });
    try {
      const outcomes = await Promise.allSettled(eligible.map(async (book) => {
        const bookId = getBookSelectionId(book);
        await updateBookMetadata(bookId, { status: 'archived' }, repository, validation);
        trackAction('archiveBook', { bookId, source });
        return bookId;
      }));
      const archived = outcomes.flatMap((outcome) => outcome.status === 'fulfilled' ? [outcome.value] : []);
      const firstRejection = outcomes.find((outcome) => outcome.status === 'rejected');
      if (archived.length) removeArchivedBooks(new Set(archived));
      if (archived.length === eligible.length) {
        toast.success(bulk ? `Archived ${archived.length} Books.` : `Archived "${owned[0].title || 'Book'}".`);
      } else if (archived.length) {
        toast.warning(`Archived ${archived.length} of ${eligible.length} Books. Retry the Books that failed.`);
      } else {
        toast.error(formatBookArchiveFailureMessage(firstRejection?.reason, bulk));
      }
      if (skipped) toast.warning(PRIVATE_ARCHIVE_REQUIRED);
      setArchiveConfirm(null);
      restoreArchiveFocus(launcher, archived.length > 0);
    } finally {
      setArchiving(false);
    }
  };

  const changeScope = (scope) => {
    setScope(scope);
    trackAction('changeBookScope', { scope, source: 'teacher_materials_book_tab' });
  };

  return {
    openCreate, openBook, openSuccessor, archiveBooks, changeScope,
    overlays: (
      <>
        <CreateBookModal opened={createOpen} title="Create Book" testTypes={testTypes}
          pdfModeEnabled={pdfModeEnabled} onClose={closeCreate} onSave={saveBook}
          onModeSelect={(bookMode) => trackAction('teacher_materials_book_mode_selected', {
            bookMode, source: 'teacher_materials_book_modal',
          })} />
        <CreateBookSuccessorModal opened={Boolean(predecessor)} predecessor={predecessor?.book ?? null}
          onClose={closeSuccessor} onCreate={createSuccessor} />
        <BookEditorModal opened={Boolean(editor)} bookId={editor?.bookId ?? null}
          intent={editor?.intent ?? 'edit'} initialFocus={editor?.focus} repository={repository}
          onClose={() => setEditor(null)} onSaved={refreshBooks}
          returnFocusTo={editor?.launcher}
          getFallbackFocus={getReturnFocusTarget} />
        <TeacherConfirmDialog
          open={Boolean(archiveConfirm)}
          title={archiveConfirm?.title ?? 'Archive Book'}
          message={archiveConfirm?.message ?? ''}
          confirmLabel={archiving ? 'Archiving…' : 'Archive'}
          cancelLabel="Cancel"
          tone="danger"
          busy={archiving}
          onConfirm={confirmArchiveBooks}
          onCancel={closeArchiveConfirm}
        />
      </>
    ),
  };
}

import { describe, expect, it, vi } from 'vitest';
import type { BookHomeworkPreviewDraft } from '../../services/book-homework/bookHomeworkPreview.service';
import type {
  BookHomeworkAssignmentIntentCommand,
  BookHomeworkAssignmentPreviewSource,
} from '../../services/book-homework/bookHomeworkAssignmentIntent';
import { createBookRecoveryStore } from './bookRecoveryStore';

const makeSource = (ownerId = 'teacher-1', bookId = 'book-1'): BookHomeworkAssignmentPreviewSource =>
  ({
    identity: {
      ownerId,
      createdByCommandId: 'cmd-pub-1',
      manifestVersionId: 'manifest-1',
    },
    delivery: {
      bindingId: 'binding-1',
      bindingRevision: 1,
      book: {
        bookId,
        title: 'Grade 9 Book',
      },
    },
  }) as unknown as BookHomeworkAssignmentPreviewSource;

const makeDraft = (dueDate = '2026-12-10T23:59:00Z'): BookHomeworkPreviewDraft =>
  ({
    dueDate,
    schedule: [],
  }) as unknown as BookHomeworkPreviewDraft;

const makeCommand = (assignmentId: string, bookId = 'book-1'): BookHomeworkAssignmentIntentCommand =>
  ({
    assignmentId,
    intent: { bookId },
  }) as unknown as BookHomeworkAssignmentIntentCommand;

describe('createBookRecoveryStore', () => {
  it('settles pending -> ambiguous -> committed outside React lifecycle and reuses command identity', async () => {
    const store = createBookRecoveryStore();
    const states: Array<string | null> = [];
    const unsubscribe = store.subscribe(() => {
      states.push(store.getState()?.outcome ?? null);
    });

    const source = makeSource();
    const draft = makeDraft();
    const createIntent = vi.fn(() => makeCommand('assign-1'));

    let rejectFirst!: (err: Error) => void;
    const executeFirst = vi.fn(
      () =>
        new Promise<any>((_resolve, reject) => {
          rejectFirst = reject;
        }),
    );

    const pendingPromise = store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: executeFirst,
    });

    expect(store.isInFlight()).toBe(true);
    expect(store.getState()?.outcome).toBe('pending');
    expect(store.hasPendingCommit('book-1')).toBe(true);

    // Concurrent duplicate submission is ignored while in-flight
    const dupResult = await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: executeFirst,
    });
    expect(dupResult.status).toBe('already_in_flight');

    // Simulate component unmount by unsubscribing before the Worker settles
    unsubscribe();
    rejectFirst(new Error('Network dropped'));
    const failedResult = await pendingPromise;

    expect(failedResult.status).toBe('failed');
    expect(store.isInFlight()).toBe(false);
    expect(store.getState()?.outcome).toBe('ambiguous');
    expect(store.getState()?.assignmentId).toBe('assign-1');
    expect(states).toEqual(['pending']);

    // Changing intent while ambiguous is blocked
    const mismatch = await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft: makeDraft('2026-12-20T23:59:00Z'),
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: vi.fn(),
    });
    expect(mismatch.status).toBe('failed');
    expect(store.getState()?.outcome).toBe('ambiguous');

    // Retrying with the exact same draft reuses assignmentId without calling createIntent again
    const executeRetry = vi.fn().mockResolvedValue({ status: 'committed' });
    const retryResult = await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: executeRetry,
    });
    expect(retryResult).toEqual({ status: 'committed', assignmentId: 'assign-1' });
    expect(createIntent).toHaveBeenCalledTimes(1);
    expect(executeRetry).toHaveBeenCalledWith(makeCommand('assign-1'));
    expect(store.getState()).toBeNull();
    expect(store.hasPendingCommit('book-1')).toBe(false);
  });

  it('clears fresh definitive 4xx rejections but preserves uncertain state if an ambiguous retry returns 4xx', async () => {
    const store = createBookRecoveryStore();
    const source = makeSource();
    const draft = makeDraft();
    const createIntent = vi
      .fn()
      .mockReturnValueOnce(makeCommand('assign-fresh'))
      .mockReturnValueOnce(makeCommand('assign-next'));

    const fresh4xx = await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: vi.fn().mockRejectedValue(Object.assign(new Error('Bad payload'), { status: 400 })),
    });
    expect(fresh4xx.status).toBe('failed');
    expect(store.getState()).toBeNull();

    // Next attempt allocates a fresh command ID, fails with 500 -> ambiguous
    await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: vi.fn().mockRejectedValue(Object.assign(new Error('Timeout'), { status: 504 })),
    });
    expect(store.getState()?.assignmentId).toBe('assign-next');
    expect(store.getState()?.outcome).toBe('ambiguous');

    // Retrying that ambiguous command and getting 409 preserves unresolved command identity
    await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-1',
      createIntent,
      executeCommand: vi.fn().mockRejectedValue(Object.assign(new Error('Conflict'), { status: 409 })),
    });
    expect(store.getState()?.assignmentId).toBe('assign-next');
    expect(store.getState()?.outcome).toBe('ambiguous');
  });

  it('keeps stores isolated across separate instances (no module-global leakage)', () => {
    const storeA = createBookRecoveryStore();
    const storeB = createBookRecoveryStore();
    storeA.setState({
      ownerId: 'teacher-1',
      bookId: 'book-1',
      assignmentId: 'assign-a',
      command: makeCommand('assign-a'),
      draft: makeDraft(),
      source: makeSource(),
      contextKey: 'ctx-a',
      outcome: 'pending',
      notice: 'Pending',
    });

    expect(storeA.hasPendingCommit('book-1')).toBe(true);
    expect(storeA.hasPendingCommit('book-1', 'ctx-a')).toBe(true);
    expect(storeA.hasPendingCommit('book-1', 'ctx-b')).toBe(false);
    expect(storeB.hasPendingCommit('book-1')).toBe(false);
    expect(storeB.getState()).toBeNull();
  });

  it('does not match or reuse recovery across different contextKey, publication, or recipient sets', async () => {
    const store = createBookRecoveryStore();
    const sourceUnit1 = {
      ...makeSource('teacher-1', 'book-1'),
      classId: 'class-1',
      selectedRecipientIds: ['stu-1'],
    } as unknown as BookHomeworkAssignmentPreviewSource;
    const sourceDifferentRecipients = {
      ...makeSource('teacher-1', 'book-1'),
      classId: 'class-1',
      selectedRecipientIds: ['stu-2'],
    } as unknown as BookHomeworkAssignmentPreviewSource;

    const createIntent = vi
      .fn()
      .mockReturnValueOnce(makeCommand('assign-unit-1'))
      .mockReturnValueOnce(makeCommand('assign-unit-2'))
      .mockReturnValueOnce(makeCommand('assign-recip-2'));

    // First attempt on unit-1 fails ambiguously
    await store.runCommit({
      ownerId: 'teacher-1',
      source: sourceUnit1,
      draft: makeDraft(),
      contextKey: 'handoff:book-1:unit-1:Book',
      createIntent,
      executeCommand: vi.fn().mockRejectedValue(new Error('Timeout')),
    });
    expect(store.getState()?.assignmentId).toBe('assign-unit-1');

    // Absent source must NOT match recovery even with matching ownerId/bookId/contextKey
    expect(
      store.getActiveFor({
        ownerId: 'teacher-1',
        bookId: 'book-1',
        contextKey: 'handoff:book-1:unit-1:Book',
        source: null,
      }),
    ).toBeNull();

    // Matching ownerId/bookId/contextKey/source DOES match recovery
    expect(
      store.getActiveFor({
        ownerId: 'teacher-1',
        bookId: 'book-1',
        contextKey: 'handoff:book-1:unit-1:Book',
        source: sourceUnit1,
      })?.assignmentId,
    ).toBe('assign-unit-1');

    // Different unit contextKey must NOT match or reuse assign-unit-1
    expect(
      store.getActiveFor({
        ownerId: 'teacher-1',
        bookId: 'book-1',
        contextKey: 'handoff:book-1:unit-2:Book',
        source: sourceUnit1,
      }),
    ).toBeNull();

    const executeUnit2 = vi.fn().mockRejectedValue(new Error('Timeout unit 2'));
    await store.runCommit({
      ownerId: 'teacher-1',
      source: sourceUnit1,
      draft: makeDraft(),
      contextKey: 'handoff:book-1:unit-2:Book',
      createIntent,
      executeCommand: executeUnit2,
    });
    expect(executeUnit2).toHaveBeenCalledWith(makeCommand('assign-unit-2'));

    // Same contextKey but different recipient set must NOT match or reuse assign-unit-2
    expect(
      store.getActiveFor({
        ownerId: 'teacher-1',
        bookId: 'book-1',
        contextKey: 'handoff:book-1:unit-2:Book',
        source: sourceDifferentRecipients,
      }),
    ).toBeNull();

    const executeDifferentRecipients = vi.fn().mockResolvedValue({ status: 'committed' });
    const result = await store.runCommit({
      ownerId: 'teacher-1',
      source: sourceDifferentRecipients,
      draft: makeDraft(),
      contextKey: 'handoff:book-1:unit-2:Book',
      createIntent,
      executeCommand: executeDifferentRecipients,
    });
    expect(result).toEqual({ status: 'committed', assignmentId: 'assign-recip-2' });
    expect(executeDifferentRecipients).toHaveBeenCalledWith(makeCommand('assign-recip-2'));
  });

  it('allows explicit retry of a hung pending command with allowPendingRetry and ignores stale late settlements', async () => {
    const store = createBookRecoveryStore();
    const source = makeSource();
    const draft = makeDraft();
    const createIntent = vi.fn(() => makeCommand('assign-hung'));

    let rejectHung!: (err: Error) => void;
    const executeHung = vi.fn(
      () =>
        new Promise<any>((_resolve, reject) => {
          rejectHung = reject;
        }),
    );

    const firstPromise = store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-hung',
      createIntent,
      executeCommand: executeHung,
    });

    expect(store.isInFlight()).toBe(true);
    expect(store.getState()?.outcome).toBe('pending');

    // Explicit retry after remount reuses the exact same idempotent command identity
    const executeRetry = vi.fn().mockResolvedValue({ status: 'committed', assignmentId: 'assign-hung' });
    const retryResult = await store.runCommit({
      ownerId: 'teacher-1',
      source,
      draft,
      contextKey: 'ctx-hung',
      allowPendingRetry: true,
      createIntent,
      executeCommand: executeRetry,
    });

    expect(retryResult).toEqual({ status: 'committed', assignmentId: 'assign-hung' });
    expect(createIntent).toHaveBeenCalledTimes(1);
    expect(executeRetry).toHaveBeenCalledWith(makeCommand('assign-hung'));
    expect(store.getState()).toBeNull();
    expect(store.isInFlight()).toBe(false);

    // Late rejection from the superseded first attempt must not clobber committed/cleared state
    rejectHung(new Error('Stale timeout'));
    const lateResult = await firstPromise;
    expect(lateResult).toEqual({ status: 'already_in_flight' });
    expect(store.getState()).toBeNull();
    expect(store.isInFlight()).toBe(false);
  });
});

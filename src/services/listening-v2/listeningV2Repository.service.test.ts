import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import {
  archiveListeningV2Test,
  createListeningV2Draft,
  duplicateListeningV2Draft,
  getListeningV2Draft,
  getListeningV2PublishedVersion,
  getListeningV2StudentProjection,
  LISTENING_V2_PATHS,
  ListeningV2PublishBlockedError,
  ListeningV2RestoreInProgressError,
  ListeningV2RevisionConflictError,
  listListeningV2Versions,
  listTeacherListeningV2Metadata,
  publishListeningV2Draft,
  saveListeningV2Draft,
  type ListeningV2RtdbAdapter,
} from './listeningV2Repository.service';

const mockIsRestoreInProgress = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);

vi.mock('../firebase', () => ({
  database: {},
}));

vi.mock('../restoreGuard', () => ({
  isRestoreInProgress: () => mockIsRestoreInProgress(),
}));

function createInMemoryAdapter(): {
  store: Map<string, unknown>;
  adapter: ListeningV2RtdbAdapter;
} {
  const store = new Map<string, unknown>();

  const readByPath = (path: string): unknown => {
    if (store.has(path)) return structuredClone(store.get(path));
    const prefix = `${path}/`;
    const children: Record<string, unknown> = {};
    let found = false;
    for (const [k, v] of store.entries()) {
      if (k.startsWith(prefix)) {
        const rest = k.slice(prefix.length);
        if (!rest.includes('/')) {
          children[rest] = structuredClone(v);
          found = true;
        }
      }
    }
    return found ? children : null;
  };

  return {
    store,
    adapter: {
      async read<T>(path: string): Promise<T | null> {
        return (readByPath(path) as T) ?? null;
      },
      async queryByChildEqual<T>(
        path: string,
        childKey: string,
        value: string | boolean,
      ): Promise<Record<string, T> | null> {
        const all = readByPath(path) as Record<string, Record<string, unknown>> | null;
        if (!all) return null;
        const filtered: Record<string, T> = {};
        for (const [k, entry] of Object.entries(all)) {
          if (entry && entry[childKey] === value) {
            filtered[k] = entry as T;
          }
        }
        return Object.keys(filtered).length > 0 ? filtered : null;
      },
      async write(path: string, value: unknown): Promise<void> {
        store.set(path, structuredClone(value));
      },
      async patch(updates: Record<string, unknown>): Promise<void> {
        for (const [path, value] of Object.entries(updates)) {
          store.set(path, structuredClone(value));
        }
      },
      async runTransaction<T>(
        path: string,
        updater: (current: T | null) => T | undefined,
      ): Promise<{ committed: boolean; snapshot: T | null }> {
        const current = (readByPath(path) as T) ?? null;
        const next = updater(current);
        if (next === undefined) {
          return { committed: false, snapshot: current };
        }
        store.set(path, structuredClone(next));
        return { committed: true, snapshot: structuredClone(next) };
      },
    },
  };
}

describe('listeningV2Repository.service', () => {
  beforeEach(() => {
    mockIsRestoreInProgress.mockResolvedValue(false);
  });

  it('creates, loads, saves via atomic transaction, and duplicates drafts with revision conflict detection', async () => {
    const { adapter } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();

    const created = await createListeningV2Draft({
      testId: 'test-1',
      ownerId: 'teacher-1',
      document: doc,
      adapter,
    });
    expect(created.revision).toBe(1);
    expect((await getListeningV2Draft('test-1', adapter))?.testId).toBe('test-1');

    const saved = await saveListeningV2Draft({
      testId: 'test-1',
      ownerId: 'teacher-1',
      expectedRevision: 1,
      document: { ...doc, title: 'Updated Listening Title' },
      adapter,
    });
    expect(saved.revision).toBe(2);
    expect(saved.document.title).toBe('Updated Listening Title');

    // Stale expectedRevision aborts transaction & throws ListeningV2RevisionConflictError
    await expect(
      saveListeningV2Draft({
        testId: 'test-1',
        ownerId: 'teacher-1',
        expectedRevision: 1,
        document: doc,
        adapter,
      }),
    ).rejects.toBeInstanceOf(ListeningV2RevisionConflictError);

    // Keep-as-copy creates an independent private draft
    const copy = await duplicateListeningV2Draft({
      sourceDocument: saved.document,
      ownerId: 'teacher-1',
      adapter,
    });
    expect(copy.testId).not.toBe('test-1');
    expect(copy.document.title).toBe('Updated Listening Title (Copy)');

    const teacherMeta = await listTeacherListeningV2Metadata('teacher-1', adapter);
    expect(teacherMeta).toHaveLength(2);
  });

  it('rejects publishing when validation blockers exist', async () => {
    const { adapter } = createInMemoryAdapter();
    const invalidDoc = {
      ...createCanonical40QuestionListeningV2Document(),
      title: '   ',
    };

    await createListeningV2Draft({
      testId: 'test-invalid',
      ownerId: 'teacher-1',
      document: invalidDoc,
      adapter,
    });

    await expect(
      publishListeningV2Draft({
        testId: 'test-invalid',
        ownerId: 'teacher-1',
        adapter,
      }),
    ).rejects.toBeInstanceOf(ListeningV2PublishBlockedError);
  });

  it('publishes immutable version, version_index, student-safe projection (zero answer keys), and catalog bridge with ownerId/isPublic, then archives cleanly', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();

    await createListeningV2Draft({
      testId: 'test-pub',
      ownerId: 'teacher-1',
      document: doc,
      adapter,
    });

    const published = await publishListeningV2Draft({
      testId: 'test-pub',
      ownerId: 'teacher-1',
      visibility: 'public',
      adapter,
    });

    expect(published.version.versionNumber).toBe(1);
    expect(published.metadata.state).toBe('published');
    expect(published.catalogBridge.engine).toBe('listening-v2');
    expect(published.catalogBridge.testType).toBe('IELTS');
    expect(published.catalogBridge.ownerId).toBe('teacher-1');
    expect(published.catalogBridge.isPublic).toBe(true);
    expect(published.catalogBridge.listeningV2VersionId).toBe(published.version.versionId);

    // Verify student-safe projection & catalog bridge contain ZERO scoring rules / accepted answers
    const serializedProj = JSON.stringify(published.projection);
    const serializedBridge = JSON.stringify(published.catalogBridge);
    expect(serializedProj).not.toContain('scoringRule');
    expect(serializedProj).not.toContain('acceptedAnswers');
    expect(serializedBridge).not.toContain('scoringRule');
    expect(serializedBridge).not.toContain('acceptedAnswers');

    const loadedVersion = await getListeningV2PublishedVersion(published.version.versionId, adapter);
    expect(loadedVersion?.versionId).toBe(published.version.versionId);

    const loadedProj = await getListeningV2StudentProjection(published.version.versionId, adapter);
    expect(loadedProj?.totalQuestions).toBe(40);

    // listListeningV2Versions reads lightweight version_index/{testId}
    const versions = await listListeningV2Versions('test-pub', adapter);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.versionId).toBe(published.version.versionId);

    await archiveListeningV2Test('test-pub', adapter);
    expect(store.get(`${LISTENING_V2_PATHS.materialMetadata('test-pub')}/state`)).toBe('archived');
    expect(store.get(`${LISTENING_V2_PATHS.catalogBridge('test-pub')}/isPublished`)).toBe(false);
    expect(store.get(`${LISTENING_V2_PATHS.catalogBridge('test-pub')}/isPublic`)).toBe(false);
  });

  it('throws ListeningV2RestoreInProgressError when restore-in-progress guard is active (Rule 11)', async () => {
    mockIsRestoreInProgress.mockResolvedValue(true);
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();

    await expect(
      createListeningV2Draft({
        testId: 'test-blocked',
        ownerId: 'teacher-1',
        document: doc,
        adapter,
      }),
    ).rejects.toBeInstanceOf(ListeningV2RestoreInProgressError);
    expect(store.size).toBe(0);
  });
});

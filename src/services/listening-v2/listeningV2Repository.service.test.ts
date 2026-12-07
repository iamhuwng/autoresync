import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { createEmptyListeningV2Document } from '../../types/listeningV2.types';
import { getMaterialSummaryRecordPath } from '../materialCatalog/materialSummaryPort.service';
import { buildExpectedMaterialSummaries } from '../materialCatalog/materialSummaryReconciliation.service';
import { gradeListeningV2Submission } from './listeningV2Grading.service';
import { clearListeningV2PartSlot, insertLibraryPartIntoSlot } from './listeningV2PartAssembly.service';
import {
  archiveListeningV2Part,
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
  openOrCreateListeningV2PartDraft,
  publishListeningV2Draft,
  resyncListeningV2MasterDraft,
  saveListeningV2Draft,
  setListeningV2PartVisibility,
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
          const lastSlash = path.lastIndexOf('/');
          const parentPath = lastSlash > 0 ? path.slice(0, lastSlash) : '';
          const childKey = lastSlash > 0 ? path.slice(lastSlash + 1) : '';
          const parentValue = parentPath ? store.get(parentPath) : undefined;
          if (parentValue && typeof parentValue === 'object' && !Array.isArray(parentValue)) {
            const nextParent = { ...(parentValue as Record<string, unknown>) };
            if (value === null) {
              delete nextParent[childKey];
            } else {
              nextParent[childKey] = structuredClone(value);
            }
            store.set(parentPath, nextParent);
          }
          if (value === null) {
            store.delete(path);
          } else {
            store.set(path, structuredClone(value));
          }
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

  it('removes a reused derived Part without changing its source Master provenance', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const ownerId = 'teacher-1';
    const sourceDoc = createCanonical40QuestionListeningV2Document();
    const source = await createListeningV2Draft({ testId: 'source', ownerId, document: sourceDoc, adapter });
    const original = await publishListeningV2Draft({ testId: source.testId, ownerId, expectedRevision: source.revision, adapter });
    const refs = original.version.partRefs!.slice(0, 3);
    let document = createEmptyListeningV2Document({ documentId: 'collection-doc', title: 'Collection' });
    for (const ref of refs) {
      const version = (await getListeningV2PublishedVersion(ref.versionId, adapter))!;
      document = insertLibraryPartIntoSlot(document, ref.slot, version.document, { ...ref, versionNumber: version.versionNumber });
    }
    const collection = await createListeningV2Draft({
      testId: 'collection', ownerId, document, compositionMode: 'collection', adapter,
    });
    const initial = await publishListeningV2Draft({ testId: collection.testId, ownerId, expectedRevision: collection.revision, adapter });
    const removedMetaPath = LISTENING_V2_PATHS.materialMetadata(refs[2]!.partMaterialId);
    const removedMeta = store.get(removedMetaPath);
    const saved = await saveListeningV2Draft({
      testId: collection.testId, ownerId, expectedRevision: collection.revision + 1,
      document: clearListeningV2PartSlot(document, 3), adapter,
    });
    const updated = await publishListeningV2Draft({ testId: collection.testId, ownerId, expectedRevision: saved.revision, adapter });
    expect(updated.version.partRefs).toEqual(initial.version.partRefs!.slice(0, 2));
    expect(store.get(removedMetaPath)).toEqual(removedMeta);
    expect(removedMeta).toMatchObject({ sourceFullTestId: 'source', sourceSlot: 3 });
  });

  it('reuses the exact derived pin after moving a scratch Part authored with repeated Part prefixes', async () => {
    const { adapter } = createInMemoryAdapter();
    const ownerId = 'teacher-1';
    const document = createCanonical40QuestionListeningV2Document();
    const parts = [{ ...document.parts[0], title: 'Part 1: Part 2: Part 3: Campus Tour' }, ...document.parts.slice(1)] as typeof document.parts;
    const scratch = await createListeningV2Draft({ ownerId, document: { ...document, parts }, adapter });
    const initial = await publishListeningV2Draft({ testId: scratch.testId, ownerId, expectedRevision: 1, adapter });
    const refs = initial.version.partRefs!;
    const order = [refs[1]!, refs[0]!, refs[2]!, refs[3]!];
    let rebuilt = createEmptyListeningV2Document({ documentId: document.documentId, title: 'Updated Master title' });
    for (const [index, ref] of order.entries()) {
      const version = (await getListeningV2PublishedVersion(ref.versionId, adapter))!;
      rebuilt = insertLibraryPartIntoSlot(rebuilt, (index + 1) as typeof ref.slot, version.document, {
        partMaterialId: ref.partMaterialId, versionId: ref.versionId, versionNumber: version.versionNumber,
      });
    }
    const saved = await saveListeningV2Draft({
      testId: scratch.testId, ownerId, expectedRevision: 2, document: rebuilt, compositionMode: 'collection', adapter,
    });
    const updated = await publishListeningV2Draft({ testId: scratch.testId, ownerId, expectedRevision: saved.revision, adapter });
    expect(updated.version.partRefs).toEqual(order.map((ref, index) => ({ ...ref, slot: index + 1 })));
    expect(updated.version.document.parts[1].title).toBe('Campus Tour');
  });

  it('blocks an ineligible collection pin at its slot without deriving a replacement', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const ownerId = 'teacher-1';
    const document = createCanonical40QuestionListeningV2Document();
    const draft = await createListeningV2Draft({ ownerId, document, compositionMode: 'collection', adapter });
    const before = new Map(store);
    await expect(publishListeningV2Draft({ testId: draft.testId, ownerId, expectedRevision: 1, adapter })).rejects.toMatchObject({
      blockers: [expect.objectContaining({ code: 'COLLECTION_PIN_UNAVAILABLE', partNumber: expect.any(Number) })],
    });
    expect(store).toEqual(before);
  });

  it('rebases an existing or missing working draft against the current published pointer', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const ownerId = 'teacher-1';
    const document = createCanonical40QuestionListeningV2Document();
    const draft = await createListeningV2Draft({ ownerId, document, adapter });
    const publish = await publishListeningV2Draft({ testId: draft.testId, ownerId, expectedRevision: 1, adapter });
    let pinnedDocument = publish.version.document;
    for (const ref of publish.version.partRefs!) {
      const version = (await getListeningV2PublishedVersion(ref.versionId, adapter))!;
      pinnedDocument = insertLibraryPartIntoSlot(pinnedDocument, ref.slot, version.document, {
        ...ref, versionNumber: version.versionNumber,
      });
    }
    const nextDraft = {
      ...draft, document: { ...pinnedDocument, title: 'Working title' },
      publishedVersionId: publish.version.versionId, publishedVersionNumber: publish.version.versionNumber,
      compositionMode: 'collection' as const, pendingVisibility: 'public' as const,
    };
    const rebased = await resyncListeningV2MasterDraft({ masterId: draft.testId, ownerId, expectedRevision: 2, nextDraft, adapter });
    expect(rebased).toMatchObject({ revision: 3, document: { title: 'Working title' }, pendingVisibility: 'public' });
    await expect(resyncListeningV2MasterDraft({ masterId: draft.testId, ownerId, expectedRevision: 2, nextDraft, adapter }))
      .rejects.toBeInstanceOf(ListeningV2RevisionConflictError);
    store.delete(LISTENING_V2_PATHS.draft(draft.testId));
    const recovered = await resyncListeningV2MasterDraft({ masterId: draft.testId, ownerId, nextDraft, adapter });
    expect(recovered).toMatchObject({ revision: 1, publishedVersionId: publish.version.versionId, compositionMode: 'collection' });
    const updated = await publishListeningV2Draft({ testId: draft.testId, ownerId, expectedRevision: 1, adapter });
    expect(updated.version.versionId).not.toBe(publish.version.versionId);
    expect(updated.version.partRefs).toEqual(publish.version.partRefs);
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
        expectedRevision: 1,
        adapter,
      }),
    ).rejects.toBeInstanceOf(ListeningV2PublishBlockedError);
  });

  it('requires trusted publication for managed recordings', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const [part, ...remaining] = doc.parts;
    const document = { ...doc, parts: [
      { ...part, audio: { ...part.audio!, assetId: 'managed-audio' } }, ...remaining,
    ] as const };
    await createListeningV2Draft({ testId: 'managed-test', ownerId: 'teacher-1', document, adapter });
    const before = new Map(store);
    await expect(publishListeningV2Draft({ testId: 'managed-test', ownerId: 'teacher-1', expectedRevision: 1, adapter }))
      .rejects.toThrow('Managed audio requires the Listening V2 publish Worker.');
    expect(store).toEqual(before);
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
      expectedRevision: 1,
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
    const partRefs = loadedVersion?.partRefs ?? [];
    expect(partRefs.map((part) => part.slot)).toEqual([1, 2, 3, 4]);
    expect(store.get(getMaterialSummaryRecordPath('test-pub'))).toMatchObject({
      materialKind: 'listening-v2-full-test', surfaceFamily: 'assessment', questionCount: 40,
    });
    for (const partRef of partRefs) {
      const pinned = await getListeningV2PublishedVersion(partRef.versionId, adapter);
      const safe = await getListeningV2StudentProjection(partRef.versionId, adapter);
      expect(pinned?.document.parts[0].audio).toEqual(doc.parts[partRef.slot - 1]?.audio);
      expect(pinned?.document.parts[0].partNumber).toBe(1);
      expect(safe?.totalQuestions).toBe(10);
      expect(JSON.stringify(safe)).not.toMatch(/scoringRule|acceptedAnswers|transcript/);
      expect(store.get(getMaterialSummaryRecordPath(partRef.partMaterialId))).toMatchObject({
        materialKind: 'listening-v2-part', surfaceFamily: 'listening-part',
        visibility: 'private', questionCount: 10, sourceSnapshotVersionId: partRef.versionId,
      });
      for (const optionSet of Object.values(pinned?.document.optionSets ?? {})) {
        expect(safe?.optionSets[optionSet.optionSetId]).toBeDefined();
      }
    }
    const thirdRef = partRefs[2]!;
    const thirdPart = (await getListeningV2PublishedVersion(thirdRef.versionId, adapter))!;
    const thirdSafe = (await getListeningV2StudentProjection(thirdRef.versionId, adapter))!;
    expect(thirdSafe.numbering.orderedInteractions[0]?.start).toBe(1);
    const firstInteraction = thirdSafe.numbering.orderedInteractions[0]!.interactionId;
    expect(loadedProj?.numbering.byInteractionId[firstInteraction]?.start).toBe(21);
    const ownedMeta = await listTeacherListeningV2Metadata('teacher-1', adapter);
    const summaries = buildExpectedMaterialSummaries({
      legacyTests: { 'test-pub': published.catalogBridge as unknown as Record<string, unknown> },
      listeningV2Metadata: Object.fromEntries(ownedMeta.map((entry) => [entry.testId, entry])),
    });
    expect(summaries.filter((summary) => summary.materialKind === 'listening-v2-part')).toHaveLength(4);
    expect(gradeListeningV2Submission(thirdPart.document, {})).toMatchObject({ totalQuestions: 10 });

    // listListeningV2Versions reads lightweight version_index/{testId}
    const versions = await listListeningV2Versions('test-pub', adapter);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.versionId).toBe(published.version.versionId);

    await archiveListeningV2Test('test-pub', adapter);
    expect(store.get(`${LISTENING_V2_PATHS.materialMetadata('test-pub')}/state`)).toBe('archived');
    expect(store.get(`${LISTENING_V2_PATHS.catalogBridge('test-pub')}/isPublished`)).toBe(false);
    expect(store.get(`${LISTENING_V2_PATHS.catalogBridge('test-pub')}/isPublic`)).toBe(false);
  });

  it('pins sparse Parts, reuses unchanged versions and keeps old audio and scoring on republish', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const empty = createEmptyListeningV2Document();
    const testId = 'sparse';
    const ownerId = 'teacher-1';
    const document = { ...doc, parts: [doc.parts[0], empty.parts[1], doc.parts[2], empty.parts[3]] as const };
    await createListeningV2Draft({ testId, ownerId, document, adapter });
    const first = await publishListeningV2Draft({ testId, ownerId, expectedRevision: 1, adapter });
    const [firstSlot, thirdSlot] = first.version.partRefs!;
    expect(first.version.partRefs!.map((ref) => ref.slot)).toEqual([1, 3]);
    expect(first.projection.totalQuestions).toBe(20);
    expect(store.has(getMaterialSummaryRecordPath('sparse_part_part-2'))).toBe(false);
    const oldPart = (await getListeningV2PublishedVersion(thirdSlot!.versionId, adapter))!;
    const item = oldPart.document.interactions.i21!;
    const oldAnswer = { i21: item.scoringRule.acceptedAnswers[0]! };
    const audio = { ...document.parts[2].audio!, audioUrl: 'https://example.com/revised.mp3' };
    await saveListeningV2Draft({
      testId, ownerId, expectedRevision: 2, adapter,
      document: {
        ...document,
        parts: [document.parts[0], document.parts[1], { ...document.parts[2], audio }, document.parts[3]],
        interactions: {
          ...document.interactions,
          i21: { ...item, scoringRule: { acceptedAnswers: ['thermometer'] } },
        },
      },
    });
    const second = await publishListeningV2Draft({ testId, ownerId, expectedRevision: 3, adapter });
    expect(second.version.partRefs![0]).toEqual(firstSlot);
    expect(second.version.partRefs![1]).toMatchObject({ partMaterialId: thirdSlot!.partMaterialId });
    expect(second.version.partRefs![1]!.versionId).not.toEqual(thirdSlot!.versionId);
    expect(second.version.document.parts[2].audio).toEqual(audio);
    const revisedPart = (await getListeningV2PublishedVersion(second.version.partRefs![1]!.versionId, adapter))!;
    expect(gradeListeningV2Submission(oldPart.document, oldAnswer).correctCount).toBe(1);
    expect(gradeListeningV2Submission(revisedPart.document, oldAnswer).correctCount).toBe(0);
    expect(gradeListeningV2Submission(revisedPart.document, { i21: 'thermometer' }).correctCount).toBe(1);
    expect(await getListeningV2PublishedVersion(oldPart.versionId, adapter)).toEqual(oldPart);
    expect((await getListeningV2PublishedVersion(first.version.versionId, adapter))?.partRefs).toEqual(first.version.partRefs);
  });

  it('moves a Part without minting a new identity or version and keeps removed Parts discoverable', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const testId = 'move';
    const ownerId = 'teacher-1';
    const request = { testId, ownerId, adapter };
    await createListeningV2Draft({ ...request, document: doc });
    const first = await publishListeningV2Draft({ ...request, expectedRevision: 1 });
    const original = first.version.partRefs![2]!;
    const empty = createEmptyListeningV2Document();
    const moved = {
      ...doc,
      parts: [
        { ...doc.parts[2], partNumber: 1 },
        doc.parts[1],
        { ...empty.parts[2], partId: 'vacant-slot-3' },
        doc.parts[3],
      ] as const,
    };
    await saveListeningV2Draft({ ...request, expectedRevision: 2, document: moved });
    const next = await publishListeningV2Draft({ ...request, expectedRevision: 3 });
    // M4: Moving a derived Part to Slot 1 preserves its partMaterialId and bumps a lightweight canonical title version ("Master — Part 1: ...").
    expect(next.version.partRefs![0]).toMatchObject({
      partMaterialId: original.partMaterialId,
      slot: 1,
    });
    expect(next.version.partRefs![0]!.versionId).not.toBe(original.versionId);
    expect(next.projection.numbering.byInteractionId.i21?.start).toBe(1);
    expect(store.get(getMaterialSummaryRecordPath(original.partMaterialId))).toMatchObject({
      sourceOrderDisplay: 'Part 1',
      sourceSnapshotVersionId: next.version.partRefs![0]!.versionId,
    });
    const removed = first.version.partRefs![0]!;
    expect(next.version.partRefs).not.toContainEqual(removed);
    expect(store.get(getMaterialSummaryRecordPath(removed.partMaterialId))).toMatchObject({
      sourceSnapshotVersionId: removed.versionId, lifecycleState: 'active', sourceOrderDisplay: 'Part 1',
    });
    expect(store.get(LISTENING_V2_PATHS.materialMetadata(removed.partMaterialId))).not.toHaveProperty('sourceSlot');
  });

  it('retries the same publish after a lost response and leaves all last-published rows intact on a failed commit', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const testId = 'retry';
    const ownerId = 'teacher-1';
    const document = createCanonical40QuestionListeningV2Document();
    await createListeningV2Draft({ testId, ownerId, document, adapter });
    const write = adapter.patch.bind(adapter);
    const patch = vi.spyOn(adapter, 'patch');
    const request = { testId, ownerId, expectedRevision: 1, adapter } as const;
    patch.mockImplementationOnce(async (changes) => {
      await write(changes);
      throw new Error('response lost');
    });
    const first = await publishListeningV2Draft(request);
    expect((await publishListeningV2Draft(request)).version).toEqual(first.version);
    expect(patch).toHaveBeenCalledTimes(1);
    await expect(publishListeningV2Draft({ ...request, visibility: 'public' }))
      .rejects.toBeInstanceOf(ListeningV2RevisionConflictError);
    const [firstPart, ...remainingParts] = document.parts;
    const revisedPart = { ...firstPart, title: 'Revised Part 1' };
    await saveListeningV2Draft({
      testId, ownerId, expectedRevision: 2, adapter,
      document: { ...document, parts: [revisedPart, ...remainingParts] },
    });
    await expect(publishListeningV2Draft(request)).rejects.toBeInstanceOf(ListeningV2RevisionConflictError);

    const before = new Map(store);
    patch.mockRejectedValueOnce(new Error('write rejected'));
    await expect(publishListeningV2Draft({ ...request, expectedRevision: 3 })).rejects.toThrow('write rejected');
    expect(store).toEqual(before);
  });

  it('toggles published Part visibility between private and public without altering source full-test visibility', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    await createListeningV2Draft({ testId: 'part-vis-test', ownerId: 'teacher-1', document: doc, visibility: 'private', adapter });
    const published = await publishListeningV2Draft({
      testId: 'part-vis-test', ownerId: 'teacher-1', expectedRevision: 1, visibility: 'private', adapter,
    });
    const partId = published.version.partRefs![0]!.partMaterialId;

    expect(store.get(LISTENING_V2_PATHS.materialMetadata(partId))).toMatchObject({ visibility: 'private' });
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_visibility_family/private/listening-part/${partId}`)).toBeTruthy();
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_visibility_family/public/listening-part/${partId}`)).toBeUndefined();

    const madePublic = await setListeningV2PartVisibility({
      partMaterialId: partId, ownerId: 'teacher-1', visibility: 'public', adapter,
    });
    expect(madePublic.metadata.visibility).toBe('public');
    expect(madePublic.summary.visibility).toBe('public');
    expect(store.get(LISTENING_V2_PATHS.materialMetadata(partId))).toMatchObject({ visibility: 'public' });
    expect(store.get(LISTENING_V2_PATHS.materialMetadata('part-vis-test'))).toMatchObject({ visibility: 'private' });
    expect(store.get(getMaterialSummaryRecordPath(partId))).toMatchObject({ visibility: 'public' });
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_visibility_family/public/listening-part/${partId}`)).toMatchObject({
      materialId: partId, visibility: 'public',
    });
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_visibility_family/private/listening-part/${partId}`)).toBeUndefined();

    const madePrivate = await setListeningV2PartVisibility({
      partMaterialId: partId, ownerId: 'teacher-1', visibility: 'private', adapter,
    });
    expect(madePrivate.metadata.visibility).toBe('private');
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_visibility_family/private/listening-part/${partId}`)).toMatchObject({
      materialId: partId, visibility: 'private',
    });
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_visibility_family/public/listening-part/${partId}`)).toBeUndefined();
  });

  it('edits and publishes a standalone Part revision without mutating the source full test, and archives Parts independently', async () => {
    const { adapter, store } = createInMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    await createListeningV2Draft({ testId: 'm3-full', ownerId: 'teacher-1', document: doc, adapter });
    const fullPub = await publishListeningV2Draft({ testId: 'm3-full', ownerId: 'teacher-1', expectedRevision: 1, adapter });
    const part3Ref = fullPub.version.partRefs![2]!;

    const { draft: partDraft } = await openOrCreateListeningV2PartDraft({
      partMaterialId: part3Ref.partMaterialId, ownerId: 'teacher-1', adapter,
    });
    expect(partDraft.revision).toBe(1);
    expect(partDraft.publishedVersionId).toBe(part3Ref.versionId);

    const revisedDoc = {
      ...partDraft.document,
      title: 'Part 3: Coastal Survey (Revised)',
      parts: [
        { ...partDraft.document.parts[0], title: 'Part 3: Coastal Survey (Revised)' },
        partDraft.document.parts[1],
        partDraft.document.parts[2],
        partDraft.document.parts[3],
      ] as const,
    };
    const savedPart = await saveListeningV2Draft({
      testId: part3Ref.partMaterialId, ownerId: 'teacher-1', expectedRevision: 1, document: revisedDoc, adapter,
    });
    const partPub = await publishListeningV2Draft({
      testId: part3Ref.partMaterialId, ownerId: 'teacher-1', expectedRevision: savedPart.revision, adapter,
    });
    expect(partPub.version.versionNumber).toBe(2);
    expect(partPub.metadata.latestVersionId).toBe(partPub.version.versionId);

    // Original full-test version still pins Part 3 v1!
    const fullV1 = await getListeningV2PublishedVersion(fullPub.version.versionId, adapter);
    expect(fullV1?.partRefs![2]!.versionId).toBe(part3Ref.versionId);

    // Archiving Part 3 removes it from active/public summary buckets while keeping full test active and versions intact
    await archiveListeningV2Part({ partMaterialId: part3Ref.partMaterialId, ownerId: 'teacher-1', adapter });
    expect(store.get(LISTENING_V2_PATHS.materialMetadata(part3Ref.partMaterialId))).toMatchObject({ state: 'archived', visibility: 'private' });
    expect(store.get(LISTENING_V2_PATHS.materialMetadata('m3-full'))).toMatchObject({ state: 'published' });
    expect(store.get(`material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/listening-part/${part3Ref.partMaterialId}`)).toBeUndefined();
    expect(await getListeningV2PublishedVersion(part3Ref.versionId, adapter)).toBeTruthy();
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

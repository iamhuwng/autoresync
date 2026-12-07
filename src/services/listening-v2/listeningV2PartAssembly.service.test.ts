import { describe, expect, it } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import {
  extractListeningV2PartPackage,
  listeningV2PartContentFingerprint,
} from './listeningV2PartPackages.service';
import {
  checkSlotPartUpgrades,
  insertLibraryPartIntoSlot,
  validateListeningV2CrossPartAssembly,
} from './listeningV2PartAssembly.service';
import {
  ListeningV2PublishBlockedError,
  publishListeningV2FromStore,
  type ListeningV2MaterialMetadata,
  type ListeningV2RtdbAdapter,
} from './listeningV2Publish.service';
import {
  archiveListeningV2PartInStore,
  openOrCreateListeningV2PartDraftFromStore,
  publishListeningV2PartFromStore,
} from './listeningV2PartLifecycle.service';
import { LISTENING_V2_PATHS } from './listeningV2Publish.types';

function createMemoryAdapter() {
  const store = new Map<string, unknown>();
  const readAt = (path: string): unknown => {
    if (store.has(path)) return structuredClone(store.get(path));
    const prefix = `${path}/`;
    const obj: Record<string, unknown> = {};
    let found = false;
    for (const [k, v] of store.entries()) {
      if (k.startsWith(prefix)) {
        found = true;
        const rest = k.slice(prefix.length).split('/');
        let cur = obj;
        for (let i = 0; i < rest.length - 1; i += 1) {
          cur[rest[i]!] = (cur[rest[i]!] as Record<string, unknown>) ?? {};
          cur = cur[rest[i]!] as Record<string, unknown>;
        }
        cur[rest.at(-1)!] = structuredClone(v);
      }
    }
    return found ? obj : null;
  };
  const writeAt = (path: string, value: unknown) => {
    const prefix = `${path}/`;
    for (const k of [...store.keys()]) {
      if (k === path || k.startsWith(prefix)) store.delete(k);
    }
    if (value !== null && value !== undefined) store.set(path, structuredClone(value));
  };
  const adapter: ListeningV2RtdbAdapter = {
    read: async <T,>(path: string) => readAt(path) as T | null,
    write: async (path: string, value: unknown) => { writeAt(path, value); },
    patch: async (updates: Record<string, unknown>) => {
      for (const [p, v] of Object.entries(updates)) {
        const parts = p.split('/');
        // Support nested leaf patches like material_metadata/{id}/state
        if (parts.length > 3 && store.has(parts.slice(0, 3).join('/'))) {
          const basePath = parts.slice(0, 3).join('/');
          const root = structuredClone(store.get(basePath)) as Record<string, unknown>;
          let cur = root;
          for (let i = 3; i < parts.length - 1; i += 1) {
            cur[parts[i]!] = (cur[parts[i]!] as Record<string, unknown>) ?? {};
            cur = cur[parts[i]!] as Record<string, unknown>;
          }
          cur[parts.at(-1)!] = structuredClone(v);
          store.set(basePath, root);
        } else {
          writeAt(p, v);
        }
      }
    },
    queryByChildEqual: async <T,>(path: string, childKey: string, value: string) => {
      const prefix = `${path}/`;
      const out: Record<string, T> = {};
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        const id = k.slice(prefix.length);
        if (id.includes('/')) continue;
        if ((v as Record<string, unknown>)?.[childKey] === value) {
          out[id] = structuredClone(v) as T;
        }
      }
      return out;
    },
  };
  return { adapter, store };
}

describe('listeningV2PartAssembly.service', () => {
  it('validates slot ordering and detects cross-Part ID collisions', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    expect(validateListeningV2CrossPartAssembly(doc)).toEqual([]);

    const collided = {
      ...doc,
      parts: [
        doc.parts[0],
        { ...doc.parts[1], partId: doc.parts[0].partId, taskGroupIds: [doc.parts[0].taskGroupIds[0]!] },
        doc.parts[2],
        doc.parts[3],
      ] as const,
    };
    const issues = validateListeningV2CrossPartAssembly(collided);
    expect(issues.some((i) => i.code === 'ASSEMBLY_DUPLICATE_PART_ID')).toBe(true);
    expect(issues.some((i) => i.code === 'ASSEMBLY_DUPLICATE_GROUP_ID')).toBe(true);
  });

  it('inserts a library Part into a slot and cleanly remaps colliding IDs', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const part1Pkg = extractListeningV2PartPackage(doc, doc.parts[0], 'other_part_p1');
    const pin = { partMaterialId: 'other_part_p1', versionId: 'other_part_p1_v1', versionNumber: 1 };

    // Inserting Part 1's package into Slot 2 collides with Slot 1's IDs and must remap cleanly
    const assembled = insertLibraryPartIntoSlot(doc, 2, part1Pkg, pin);
    expect(validateListeningV2CrossPartAssembly(assembled)).toEqual([]);
    expect(assembled.parts[1].libraryPin).toEqual(pin);
    expect(assembled.parts[1].partId).not.toBe(assembled.parts[0].partId);
    expect(assembled.parts[1].taskGroupIds[0]).not.toBe(assembled.parts[0].taskGroupIds[0]);
  });

  it('detects newer published Part versions and archived Parts for pinned slots', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const partRefs = [
      { slot: 1 as const, partMaterialId: 'test_part_p1', versionId: 'test_part_p1_v1' },
      { slot: 3 as const, partMaterialId: 'test_part_p3', versionId: 'test_part_p3_v1' },
    ];
    const notices = await checkSlotPartUpgrades(doc, partRefs, async (id) => {
      if (id === 'test_part_p1') {
        return {
          engine: 'listening-v2', materialKind: 'listening-v2-part', testId: id, ownerId: 't1',
          title: 'Part 1', description: '', difficulty: 'Intermediate', tags: [], visibility: 'private',
          state: 'archived', latestVersionId: 'test_part_p1_v1', latestVersionNumber: 1,
          totalQuestions: 10, durationMinutes: 8, updatedAt: 100,
        };
      }
      return {
        engine: 'listening-v2', materialKind: 'listening-v2-part', testId: id, ownerId: 't1',
        title: 'Part 3 Revised', description: '', difficulty: 'Intermediate', tags: [], visibility: 'private',
        state: 'published', latestVersionId: 'test_part_p3_v2', latestVersionNumber: 2,
        totalQuestions: 10, durationMinutes: 8, updatedAt: 200,
      };
    });
    expect(notices).toEqual([
      expect.objectContaining({ slot: 1, partMaterialId: 'test_part_p1', archived: true }),
      expect.objectContaining({ slot: 3, partMaterialId: 'test_part_p3', latestVersionId: 'test_part_p3_v2', latestVersionNumber: 2, archived: false }),
    ]);
  });

  it('publishes full test after standalone Part v2 keeping untouched Part pinned, and resyncs standalone draft after v3', async () => {
    const { adapter } = createMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const testId = 'full-test-1';
    const ownerId = 'teacher-1';
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      testId, ownerId, revision: 1, document: doc, updatedAt: 1,
    });
    const firstPub = await publishListeningV2FromStore({ testId, ownerId, expectedRevision: 1 }, adapter);
    const part3Ref = firstPub.version.partRefs!.find((r) => r.slot === 3)!;

    // Revise Part 3 standalone to v2
    const opened = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: part3Ref.partMaterialId, ownerId, adapter,
    });
    await adapter.write(LISTENING_V2_PATHS.draft(part3Ref.partMaterialId), {
      ...opened.draft,
      revision: opened.draft.revision + 1,
      document: {
        ...opened.draft.document,
        title: 'Part 3 Standalone v2',
        parts: [{ ...opened.draft.document.parts[0], title: 'Part 3 Standalone v2' }, ...opened.draft.document.parts.slice(1)],
      },
    });
    const part3V2 = await publishListeningV2PartFromStore({
      testId: part3Ref.partMaterialId, ownerId, expectedRevision: opened.draft.revision + 1,
    }, adapter);
    expect(part3V2.version.versionNumber).toBe(2);

    // Edit Part 1 in full test (leaving Part 3 untouched at v1) -> must succeed keeping Part 3 pinned at v1!
    const currentFull = (await adapter.read<{ revision: number; document: typeof doc }>(LISTENING_V2_PATHS.draft(testId)))!;
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      ...currentFull,
      revision: currentFull.revision + 1,
      document: {
        ...currentFull.document,
        parts: [{ ...currentFull.document.parts[0], title: 'Part 1 Edited' }, ...currentFull.document.parts.slice(1)],
      },
    });
    const secondPub = await publishListeningV2FromStore({
      testId, ownerId, expectedRevision: currentFull.revision + 1,
    }, adapter);
    expect(secondPub.version.partRefs!.find((r) => r.slot === 3)?.versionId).toBe(part3Ref.versionId);

    // Upgrade Part 3 to v2 + edit in full test -> publishes Part 3 v3 cleanly
    const upgradedDoc = insertLibraryPartIntoSlot(
      secondPub.version.document,
      3,
      part3V2.version.document,
      { partMaterialId: part3Ref.partMaterialId, versionId: part3V2.version.versionId, versionNumber: 2 },
    );
    const editedPart3Doc = {
      ...upgradedDoc,
      parts: upgradedDoc.parts.map((p) => (p.partNumber === 3 ? { ...p, title: 'Part 3 Full-Test v3' } : p)),
    };
    const afterSecond = (await adapter.read<{ revision: number }>(LISTENING_V2_PATHS.draft(testId)))!;
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      ...afterSecond, revision: afterSecond.revision + 1, document: editedPart3Doc,
    });
    const thirdPub = await publishListeningV2FromStore({
      testId, ownerId, expectedRevision: afterSecond.revision + 1,
    }, adapter);
    const part3V3Ref = thirdPub.version.partRefs!.find((r) => r.slot === 3)!;
    expect(part3V3Ref.versionId).not.toBe(part3V2.version.versionId);

    // Reopening standalone Part draft resyncs to latest v3
    const resynced = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: part3Ref.partMaterialId, ownerId, adapter,
    });
    expect(resynced.draft.publishedVersionId).toBe(part3V3Ref.versionId);
    expect(resynced.draft.publishedVersionNumber).toBe(3);
    expect(resynced.draft.document.parts[0].title).toBe('Part 3 Full-Test v3');
  });

  it('preserves archived Part when untouched in full test and blocks publishing when edited', async () => {
    const { adapter } = createMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const testId = 'full-archive-test';
    const ownerId = 'teacher-1';
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      testId, ownerId, revision: 1, document: doc, updatedAt: 1,
    });
    const firstPub = await publishListeningV2FromStore({ testId, ownerId, expectedRevision: 1 }, adapter);
    const part2Ref = firstPub.version.partRefs!.find((r) => r.slot === 2)!;
    await archiveListeningV2PartInStore({ partMaterialId: part2Ref.partMaterialId, ownerId, adapter });

    // Edit Part 1 only -> Part 2 remains archived and pinned
    const afterFirst = (await adapter.read<{ revision: number; document: typeof doc }>(LISTENING_V2_PATHS.draft(testId)))!;
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      ...afterFirst,
      revision: afterFirst.revision + 1,
      document: {
        ...afterFirst.document,
        parts: [{ ...afterFirst.document.parts[0], title: 'Part 1 Updated' }, ...afterFirst.document.parts.slice(1)],
      },
    });
    await publishListeningV2FromStore({ testId, ownerId, expectedRevision: afterFirst.revision + 1 }, adapter);
    const metaAfter = await adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(part2Ref.partMaterialId));
    expect(metaAfter?.state).toBe('archived');

    // Editing archived Part 2 must block with ListeningV2PublishBlockedError and never un-archive
    const afterSecond = (await adapter.read<{ revision: number; document: typeof doc }>(LISTENING_V2_PATHS.draft(testId)))!;
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      ...afterSecond,
      revision: afterSecond.revision + 1,
      document: {
        ...afterSecond.document,
        parts: afterSecond.document.parts.map((p) => (p.partNumber === 2 ? { ...p, title: 'Resurrected?' } : p)),
      },
    });
    await expect(publishListeningV2FromStore({ testId, ownerId, expectedRevision: afterSecond.revision + 1 }, adapter))
      .rejects.toBeInstanceOf(ListeningV2PublishBlockedError);
    expect((await adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(part2Ref.partMaterialId)))?.state)
      .toBe('archived');
  });

  it('reuses cross-owner public Library Part pin with colliding IDs without minting duplicate Part or collisions', async () => {
    const { adapter } = createMemoryAdapter();
    const sourceDoc = createCanonical40QuestionListeningV2Document();
    // Teacher B publishes a full test and makes its Part 1 public
    await adapter.write(LISTENING_V2_PATHS.draft('teacher-b-test'), {
      testId: 'teacher-b-test', ownerId: 'teacher-b', revision: 1, document: sourceDoc, updatedAt: 1,
    });
    const bPub = await publishListeningV2FromStore({ testId: 'teacher-b-test', ownerId: 'teacher-b', expectedRevision: 1 }, adapter);
    const bPart1Ref = bPub.version.partRefs!.find((r) => r.slot === 1)!;
    const bPart1Meta = (await adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(bPart1Ref.partMaterialId)))!;
    await adapter.write(LISTENING_V2_PATHS.materialMetadata(bPart1Ref.partMaterialId), {
      ...bPart1Meta, visibility: 'public',
    });
    const bPart1Ver = (await adapter.read<{ document: typeof sourceDoc; versionId: string; versionNumber: number }>(
      LISTENING_V2_PATHS.version(bPart1Ref.versionId),
    ))!;

    // Teacher A inserts Teacher B's Part 1 (colliding IDs with Teacher A's Slot 1!) into Slot 2
    const assembled = insertLibraryPartIntoSlot(sourceDoc, 2, bPart1Ver.document, {
      partMaterialId: bPart1Ref.partMaterialId,
      versionId: bPart1Ver.versionId,
      versionNumber: bPart1Ver.versionNumber,
    });
    await adapter.write(LISTENING_V2_PATHS.draft('teacher-a-test'), {
      testId: 'teacher-a-test', ownerId: 'teacher-a', revision: 1, document: assembled, updatedAt: 2,
    });
    const aPub = await publishListeningV2FromStore({ testId: 'teacher-a-test', ownerId: 'teacher-a', expectedRevision: 1 }, adapter);
    expect(validateListeningV2CrossPartAssembly(aPub.version.document)).toEqual([]);
    const slot2Ref = aPub.version.partRefs!.find((r) => r.slot === 2)!;
    expect(slot2Ref.partMaterialId).toBe(bPart1Ref.partMaterialId);
    expect(slot2Ref.versionId).toBe(bPart1Ver.versionId);
    // Must not have minted a duplicate derived Part under teacher-a-test_part_s2_part-1
    expect(await adapter.read(LISTENING_V2_PATHS.materialMetadata('teacher-a-test_part_s2_part-1'))).toBeNull();
  });

  it('preserves saved unpublished standalone Part edits when reopened after newer published version', async () => {
    const { adapter } = createMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const testId = 'diverge-test';
    const ownerId = 'teacher-1';
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      testId, ownerId, revision: 1, document: doc, updatedAt: 1,
    });
    const firstPub = await publishListeningV2FromStore({ testId, ownerId, expectedRevision: 1 }, adapter);
    const part1Ref = firstPub.version.partRefs!.find((r) => r.slot === 1)!;

    // Open standalone draft and save an unpublished edit
    const opened = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: part1Ref.partMaterialId, ownerId, adapter,
    });
    const editedDoc = {
      ...opened.draft.document,
      parts: [{ ...opened.draft.document.parts[0], title: 'Unpublished Draft Edit' }, ...opened.draft.document.parts.slice(1)],
    };
    await adapter.write(LISTENING_V2_PATHS.draft(part1Ref.partMaterialId), {
      ...opened.draft, revision: opened.draft.revision + 1, document: editedDoc,
    });

    // Simulate a newer published version v2 landing on metadata
    const v2Id = `${part1Ref.partMaterialId}_revision_9`;
    const meta = (await adapter.read<ListeningV2MaterialMetadata>(LISTENING_V2_PATHS.materialMetadata(part1Ref.partMaterialId)))!;
    await adapter.write(LISTENING_V2_PATHS.version(v2Id), {
      versionId: v2Id, versionNumber: 2, testId: part1Ref.partMaterialId, ownerId,
      publishedAt: 50, materialKind: 'listening-v2-part',
      document: {
        ...opened.draft.document,
        parts: [{ ...opened.draft.document.parts[0], title: 'Remote v2 Title' }, ...opened.draft.document.parts.slice(1)],
      },
    });
    await adapter.write(LISTENING_V2_PATHS.materialMetadata(part1Ref.partMaterialId), {
      ...meta, latestVersionId: v2Id, latestVersionNumber: 2,
    });

    // Reopening must NOT overwrite saved unpublished edits; it returns divergedLatestDraft instead
    const reopened = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: part1Ref.partMaterialId, ownerId, adapter,
    });
    expect(reopened.draft.document.parts[0].title).toBe('Unpublished Draft Edit');
    expect(reopened.divergedLatestDraft?.publishedVersionId).toBe(v2Id);
    expect(reopened.divergedLatestDraft?.document.parts[0].title).toBe('Remote v2 Title');

    // A durationMinutes-only edit on a stale standalone draft must also be preserved (not silently overwritten)
    await adapter.write(LISTENING_V2_PATHS.draft(part1Ref.partMaterialId), {
      ...opened.draft,
      revision: opened.draft.revision + 2,
      document: { ...opened.draft.document, durationMinutes: opened.draft.document.durationMinutes + 5 },
    });
    const reopenedDuration = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: part1Ref.partMaterialId, ownerId, adapter,
    });
    expect(reopenedDuration.draft.document.durationMinutes).toBe(opened.draft.document.durationMinutes + 5);
    expect(reopenedDuration.divergedLatestDraft?.publishedVersionId).toBe(v2Id);
  });

  it('invalidates fingerprint on unmanaged streamUrl changes while ignoring managed streamUrl', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const pkg = extractListeningV2PartPackage(doc, doc.parts[0], 'fp_part_1');
    const unmanagedA = {
      ...pkg,
      parts: [{ ...pkg.parts[0], audio: { audioUrl: 'https://cdn.example/a.mp3', streamUrl: 'https://cdn.example/s1.mp3' } }, ...pkg.parts.slice(1)] as const,
    };
    const unmanagedB = {
      ...pkg,
      parts: [{ ...pkg.parts[0], audio: { audioUrl: 'https://cdn.example/a.mp3', streamUrl: 'https://cdn.example/s2.mp3' } }, ...pkg.parts.slice(1)] as const,
    };
    expect(listeningV2PartContentFingerprint(unmanagedA)).not.toBe(listeningV2PartContentFingerprint(unmanagedB));

    const managedA = {
      ...pkg,
      parts: [{ ...pkg.parts[0], audio: { assetId: 'r2-1', audioUrl: 'https://r2/a.mp3' } }, ...pkg.parts.slice(1)] as const,
    };
    const managedB = {
      ...pkg,
      parts: [{ ...pkg.parts[0], audio: { assetId: 'r2-1', audioUrl: 'https://r2/a.mp3', streamUrl: 'https://r2/a.mp3' } }, ...pkg.parts.slice(1)] as const,
    };
    expect(listeningV2PartContentFingerprint(managedA)).toBe(listeningV2PartContentFingerprint(managedB));
  });

  it('blocks standalone Part publish when a visual-labelling group has an unsafe imageUrl', async () => {
    const { adapter } = createMemoryAdapter();
    const doc = createCanonical40QuestionListeningV2Document();
    const testId = 'unsafe-visual-test';
    const ownerId = 'teacher-1';
    await adapter.write(LISTENING_V2_PATHS.draft(testId), {
      testId, ownerId, revision: 1, document: doc, updatedAt: 1,
    });
    const firstPub = await publishListeningV2FromStore({ testId, ownerId, expectedRevision: 1 }, adapter);
    // Part 2 contains a visual-labelling task group in the canonical fixture
    const part2Ref = firstPub.version.partRefs!.find((r) => r.slot === 2)!;
    const opened = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: part2Ref.partMaterialId, ownerId, adapter,
    });
    const visualGroupId = Object.keys(opened.draft.document.taskGroups).find(
      (id) => opened.draft.document.taskGroups[id]?.taskType === 'visual-labelling',
    )!;
    const unsafeDoc = {
      ...opened.draft.document,
      taskGroups: {
        ...opened.draft.document.taskGroups,
        [visualGroupId]: {
          ...opened.draft.document.taskGroups[visualGroupId]!,
          imageUrl: 'javascript:alert(1)',
        },
      },
    };
    await adapter.write(LISTENING_V2_PATHS.draft(part2Ref.partMaterialId), {
      ...opened.draft, revision: opened.draft.revision + 1, document: unsafeDoc,
    });
    await expect(publishListeningV2PartFromStore({
      testId: part2Ref.partMaterialId, ownerId, expectedRevision: opened.draft.revision + 1,
    }, adapter)).rejects.toBeInstanceOf(ListeningV2PublishBlockedError);
  });
});

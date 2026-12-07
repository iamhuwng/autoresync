import { createHash } from 'node:crypto';
import { env as runtimeEnv } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../src/services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { insertLibraryPartIntoSlot } from '../../src/services/listening-v2/listeningV2PartAssembly.service';
import { extractListeningV2PartPackage } from '../../src/services/listening-v2/listeningV2PartPackages.service';
import { LISTENING_V2_PATHS } from '../../src/services/listening-v2/listeningV2Publish.types';
import { createListeningV2PublishWorkerHandler } from '../src/upload-worker/listening-v2-publish';
import {
  assertDraftAudioTarget,
  parseDraftAudioTarget,
  readDraftAudioAsset,
} from '../src/upload-worker/external-audio/draft-assets';
import type { AudioAssetRecord } from '../../src/types/assessmentAudio.types';
import { createUploadWorker } from '../worker.js';

const uid = 'teacher-1';
const testId = 'listening-test';
const firstId = 'original-r2';
const nextId = 'replacement-r2';
const b2Id = 'external-b2';
const bytes = new TextEncoder().encode('recording');
const checksum = createHash('sha256').update(bytes).digest('hex');
const fileName = 'recording.mp3';
const r2Asset = (assetId: string) => {
  const durableKey = `assessment-assets/listening/${uid}/${assetId}/${fileName}`;
  return {
    assetId, canonicalAssetId: assetId, ownerId: uid, state: 'committed', uploadSessionId: 'session-1',
    tempKey: `temp/listening/${uid}/session-1/${assetId}-${fileName}`,
    durableKey, publicUrl: `https://assets.example/${durableKey}`,
    sizeBytes: bytes.byteLength, contentType: 'audio/mpeg', checksum,
    references: { versions: { 'older-reference': true } },
  };
};

async function setup() {
  const first = r2Asset(firstId);
  const replacement = r2Asset(nextId);
  const original = createCanonical40QuestionListeningV2Document();
  const [one, two, three, four] = original.parts;
  const renameSourcePart = <T extends { partId: string }>(row: T) =>
    row.partId === one.partId ? { ...row, partId: 'part_1' } : row;
  const document = {
    ...original,
    taskGroups: Object.fromEntries(Object.entries(original.taskGroups).map(([id, row]) => [id, renameSourcePart(row)])),
    interactions: Object.fromEntries(Object.entries(original.interactions).map(([id, row]) => [id, renameSourcePart(row)])),
    parts: [
      { ...renameSourcePart(one), audio: { audioUrl: '', assetId: firstId } },
      { ...two, audio: { audioUrl: '', assetId: b2Id, externalAudio: { scope: 'section', assetId: b2Id } } },
      three, four,
    ],
  };
  const draft = { testId, ownerId: uid, revision: 1, document, updatedAt: 100 };
  const root = {
    unrelated: { sequence: 0 },
    users: { [uid]: { role: 'teacher' } },
    listening_v2: {
      drafts: { [testId]: draft },
      material_metadata: { [testId]: { ownerId: uid, state: 'draft' } },
    },
    media_assets: { [firstId]: first, [nextId]: replacement },
  };
  const objects = runtimeEnv.R2_BUCKET as {
    put(key: string, value: Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
    get(key: string): Promise<{ size: number; httpMetadata?: { contentType?: string }; arrayBuffer(): Promise<ArrayBuffer> } | null>;
    delete(key: string): Promise<void>;
  };
  const options = { httpMetadata: { contentType: 'audio/mpeg' } };
  await objects.put(first.durableKey, bytes, options);
  await objects.put(replacement.durableKey, bytes, options);
  const bucket = {
    get: vi.fn((key: string) => objects.get(key)),
    put: vi.fn((key, value, metadata) => objects.put(key, value, metadata)),
    delete: vi.fn((key: string) => objects.delete(key)),
  };
  const read = vi.fn(async (path: string) => {
    if (!path) throw new Error('Unexpected root read');
    return structuredClone(path.split('/').reduce<unknown>((node, key) =>
      (node as Record<string, unknown> | undefined)?.[key], root) ?? null);
  });
  const commit = vi.fn(async (updates: Record<string, unknown>) => {
    for (const [path, value] of Object.entries(updates)) {
      const keys = path.split('/');
      const leaf = keys.pop()!;
      const parent = keys.reduce<Record<string, unknown>>((node, key) =>
        (node[key] ??= {}) as Record<string, unknown>, root);
      if (value === null) delete parent[leaf];
      else parent[leaf] = structuredClone(value);
    }
  });
  const resolveB2 = vi.fn(async () => ({
    storageProvider: 'b2', assetId: b2Id, ownerId: uid, contentType: 'audio/mpeg', sizeBytes: 100,
  }) as Extract<AudioAssetRecord, { storageProvider: 'b2' }>);
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname.slice(1, -5));
    if (init?.method === 'GET') return Response.json(await read(path));
    if (init?.method !== 'PATCH' || path || !url.searchParams.has('auth')) {
      throw new Error(`Unexpected Firebase request: ${init?.method} ${url.pathname}`);
    }
    root.unrelated.sequence += 1;
    await commit(JSON.parse(String(init.body)));
    return Response.json(null);
  };
  const publish = createListeningV2PublishWorkerHandler({
    fetchImpl: vi.fn(transport),
    resolveB2,
  });
  const call = (expectedRevision: number, extra = {}) => publish({
    request: new Request('https://worker.example/api/listening-v2/publish', {
      method: 'POST', body: JSON.stringify({ testId, expectedRevision, ...extra }),
    }), env: {
      FIREBASE_PROJECT_ID: 'demo-luyentap-local', FIREBASE_DB_URL: 'http://localhost:9000?ns=demo-luyentap-local',
      LOCAL_EMULATOR_AUTH: 'true', LISTENING_AUDIO_BUCKET: bucket,
    }, uid, now: 200,
  });
  return { call, commit, resolveB2, readPath: read, read: () => root, replacement, objects, bucket };
}

describe('trusted LisV2 publish', () => {
  it('routes publish through verified Firebase identity and sends the handler status and JSON', async () => {
    const publishListeningV2 = vi.fn(async () => ({ status: 409, payload: { error: 'draft_conflict' } }));
    const worker = createUploadWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async (header: string) =>
          header === 'Bearer teacher-token' ? { valid: true, uid } : { valid: false },
      },
      publishListeningV2,
    });
    const env = { UPLOAD_RATE_LIMITER: { limit: async () => ({ success: true }) } };
    const request = (token: string) => new Request('https://worker.example/api/listening-v2/publish', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: 'http://localhost:5173' },
    });
    expect((await worker.fetch(request('invalid'), env)).status).toBe(401);
    expect(publishListeningV2).not.toHaveBeenCalled();
    const response = await worker.fetch(request('teacher-token'), env);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'draft_conflict' });
    expect(publishListeningV2).toHaveBeenCalledWith(expect.objectContaining({ uid }));
  });

  it('adds R2 and B2 version references atomically and retains old bytes on replacement and retry', async () => {
    const { call, commit, resolveB2, read, readPath, replacement, objects, bucket } = await setup();
    expect((await call(1)).status).toBe(200);
    expect(resolveB2).toHaveBeenCalledWith({ ownerId: uid, draftId: testId, sectionId: 'part-2', assetId: b2Id });
    const fullPin = `${testId}_revision_1`;
    const r2Pin = `${testId}_part_part%5F1_revision_1`;
    const b2Pin = `${testId}_part_part-2_revision_1`;
    expect(read().media_assets[firstId].references.versions).toEqual({
      'older-reference': true, [fullPin]: true, [r2Pin]: true,
    });
    expect(read().media_assets[b2Id]).toMatchObject({
      storageProvider: 'b2', state: 'committed', references: { versions: { [fullPin]: true, [b2Pin]: true } },
    });
    expect((await call(1)).status).toBe(200);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(read().unrelated.sequence).toBe(1);
    expect(readPath.mock.calls.every(([path]) => path.length > 0)).toBe(true);
    expect(resolveB2).toHaveBeenCalledTimes(1);
    expect(read().media_assets[firstId].references).not.toHaveProperty('tests');

    const draft = read().listening_v2.drafts[testId];
    draft.revision += 1;
    draft.document.parts[0] = { ...draft.document.parts[0]!, audio: { audioUrl: replacement.publicUrl, assetId: nextId } };
    const beforeFailure = structuredClone(read());
    commit.mockRejectedValueOnce(new Error('write unavailable'));
    expect((await call(3)).status).toBe(503);
    expect(read()).toEqual({ ...beforeFailure, unrelated: { sequence: 2 } });
    expect((await call(3)).status).toBe(200);
    expect(read().media_assets[firstId].references.versions).toMatchObject({ [fullPin]: true, [r2Pin]: true });
    expect(read().media_assets[b2Id].references.versions).toMatchObject({ [b2Pin]: true, [`${testId}_revision_3`]: true });
    const original = await objects.get(r2Asset(firstId).durableKey);
    expect(new Uint8Array(await original!.arrayBuffer())).toEqual(bytes);
    expect(bucket.delete).not.toHaveBeenCalled();
  });

  it('rejects a supplied owner and rejects unavailable R2 bytes without writing', async () => {
    const { call, commit, objects } = await setup();
    expect((await call(1, { ownerId: uid })).status).toBe(400);
    await objects.delete(r2Asset(firstId).durableKey);
    expect((await call(1)).status).toBe(503);
    expect(commit).not.toHaveBeenCalled();
  });

  it('checks the LisV2 draft owner and resolves the source part ID for the B2 chooser', async () => {
    const { read } = await setup();
    const draft = read().listening_v2.drafts[testId];
    const target = { testType: 'ielts-listening', draftId: testId, sectionId: 'part-2' } as const;
    const readValue = async (path: string) => path === `listening_v2/drafts/${testId}` ? draft : null;
    const request = new Request('https://worker.example');
    await expect(assertDraftAudioTarget(target, uid, {}, request, readValue, fetch)).resolves.toBeUndefined();
    await expect(assertDraftAudioTarget(target, 'other', {}, request, readValue, fetch)).rejects.toThrow('draft_audio_not_found');
    await expect(assertDraftAudioTarget({ ...target, sectionId: '2' }, uid, {}, request, readValue, fetch))
      .rejects.toThrow('draft_audio_not_found');
  });

  it('preserves standalone public Part visibility when visibility is omitted on Worker publish', async () => {
    const base = createCanonical40QuestionListeningV2Document();
    const partId = `${testId}_part_part-1`;
    const partDoc = extractListeningV2PartPackage(base, base.parts[0], partId);
    const db: Record<string, unknown> = {
      [`users/${uid}`]: { role: 'teacher' },
      [LISTENING_V2_PATHS.draft(partId)]: {
        testId: partId, ownerId: uid, revision: 2, publishedVersionId: `${partId}_revision_1`,
        publishedVersionNumber: 1, document: partDoc, updatedAt: 1,
      },
      [LISTENING_V2_PATHS.materialMetadata(partId)]: {
        engine: 'listening-v2', materialKind: 'listening-v2-part', sourceFullTestId: testId, sourceSlot: 1,
        testId: partId, ownerId: uid, title: partDoc.title, description: '', difficulty: 'Intermediate',
        tags: [], visibility: 'public', state: 'published', latestVersionId: `${partId}_revision_1`,
        latestVersionNumber: 1, totalQuestions: 10, durationMinutes: 8, updatedAt: 1,
      },
    };
    const commit = vi.fn(async () => undefined);
    const publish = createListeningV2PublishWorkerHandler({
      read: async (path) => db[path] ?? null,
      commit,
    });
    const res = await publish({
      request: new Request('https://worker.example/api/listening-v2/publish', {
        method: 'POST', body: JSON.stringify({ testId: partId, expectedRevision: 2 }),
      }),
      uid, now: 200, env: {},
    });
    expect(res.status).toBe(200);
    expect((res.payload as { result: { metadata: { visibility: string } } }).result.metadata.visibility).toBe('public');
  });

  it('accepts percent-encoded Part draftId and resolves inherited B2 audio via media_assets fallback', async () => {
    const encodedPartId = `${testId}_part_part%5F1`;
    const parsed = parseDraftAudioTarget({ testType: 'ielts-listening', draftId: encodedPartId, sectionId: 'part_1' });
    expect(parsed.draftId).toBe(encodedPartId);
    const assetUuid = '11111111-1111-4111-8111-111111111111';
    const fakeStore = {
      readDraftAsset: async () => ({
        testType: 'ielts-listening',
        draftId: testId,
        sectionId: 'part-1',
        asset: { assetId: assetUuid, ownerId: uid, storageProvider: 'b2', objectKey: 'p1.mp3', contentType: 'audio/mpeg', sizeBytes: 100 },
      }),
    } as unknown as Parameters<typeof readDraftAudioAsset>[0];
    const readAppValue = async (path: string) => path === `media_assets/${assetUuid}`
      ? { assetId: assetUuid, ownerId: uid, storageProvider: 'b2', state: 'committed', sourceDraftId: testId, sectionId: 'part-1' }
      : null;
    const inherited = await readDraftAudioAsset(fakeStore, uid, parsed, assetUuid, readAppValue);
    expect(inherited.assetId).toBe(assetUuid);

    // Foreign public B2 Part Studio preview: succeeds for active public latest, fails for private/archived/stale
    const foreignOwner = 'teacher-foreign';
    const foreignPartId = 'foreign-full_part_part-1';
    const foreignVerId = `${foreignPartId}_v2`;
    const foreignAssetId = '22222222-2222-4222-8222-222222222222';
    const foreignMeta: Record<string, unknown> = {
      materialKind: 'listening-v2-part', visibility: 'public', state: 'published', latestVersionId: foreignVerId,
    };
    const foreignApp: Record<string, unknown> = {
      [`media_assets/${foreignAssetId}`]: {
        assetId: foreignAssetId, ownerId: foreignOwner, storageProvider: 'b2', state: 'committed',
        sourceDraftId: 'foreign-full', sectionId: 'part-1', references: { versions: { [foreignVerId]: true } },
      },
      [`listening_v2/drafts/${testId}`]: {
        document: { parts: [{ partId: 's2_part-1', libraryPin: { partMaterialId: foreignPartId, versionId: foreignVerId } }] },
      },
      [`listening_v2/material_metadata/${foreignPartId}`]: foreignMeta,
      [`listening_v2/versions/${foreignVerId}`]: {
        materialKind: 'listening-v2-part', testId: foreignPartId, ownerId: foreignOwner,
      },
    };
    const foreignStore = {
      readDraftAsset: async (owner: string, id: string) => owner === foreignOwner && id === foreignAssetId
        ? { testType: 'ielts-listening', draftId: 'foreign-full', sectionId: 'part-1', asset: { assetId: foreignAssetId, ownerId: foreignOwner, storageProvider: 'b2', objectKey: 'f.mp3', contentType: 'audio/mpeg', sizeBytes: 200 } }
        : null,
    } as unknown as Parameters<typeof readDraftAudioAsset>[0];
    const targetSlot = { testType: 'ielts-listening', draftId: testId, sectionId: 's2_part-1' } as const;
    const readForeign = async (path: string) => foreignApp[path] ?? null;
    expect((await readDraftAudioAsset(foreignStore, uid, targetSlot, foreignAssetId, readForeign)).assetId).toBe(foreignAssetId);

    foreignMeta.latestVersionId = `${foreignPartId}_v3`;
    await expect(readDraftAudioAsset(foreignStore, uid, targetSlot, foreignAssetId, readForeign)).rejects.toThrow('draft_audio_not_found');
    foreignMeta.latestVersionId = foreignVerId;
    foreignMeta.visibility = 'private';
    await expect(readDraftAudioAsset(foreignStore, uid, targetSlot, foreignAssetId, readForeign)).rejects.toThrow('draft_audio_not_found');
    foreignMeta.visibility = 'public';
    foreignMeta.state = 'archived';
    await expect(readDraftAudioAsset(foreignStore, uid, targetSlot, foreignAssetId, readForeign)).rejects.toThrow('draft_audio_not_found');
  });

  it('retains cross-owner public Part R2/B2 audio with partAssetPins and rejects private/archived foreign Parts', async () => {
    const base = createCanonical40QuestionListeningV2Document();
    const foreignUid = 'teacher-foreign';
    const foreignPartId = 'foreign-test_part_part-1';
    const foreignVerId = `${foreignPartId}_revision_1`;
    const foreignR2Id = 'foreign-r2-asset';
    const r2Key = `assessment-assets/listening/${foreignUid}/${foreignR2Id}/recording.mp3`;
    const r2Url = `https://assets.example/${r2Key}`;
    const bytes = new Uint8Array([9, 8, 7]);
    const foreignPartBase = {
      ...base.parts[0],
      audio: { audioUrl: r2Url, assetId: foreignR2Id },
    };
    const matchedForeignPkg = extractListeningV2PartPackage(
      { ...base, parts: [foreignPartBase, base.parts[1], base.parts[2], base.parts[3]] as const },
      foreignPartBase,
      foreignPartId,
    );
    const draftDoc = insertLibraryPartIntoSlot(base, 2, matchedForeignPkg, {
      partMaterialId: foreignPartId,
      versionId: foreignVerId,
      versionNumber: 1,
    });

    const foreignMeta: Record<string, unknown> = {
      engine: 'listening-v2', materialKind: 'listening-v2-part', sourceFullTestId: 'foreign-test', sourceSlot: 1,
      testId: foreignPartId, ownerId: foreignUid, title: matchedForeignPkg.title, description: '',
      difficulty: 'Intermediate', tags: [], visibility: 'public', state: 'published',
      latestVersionId: foreignVerId, latestVersionNumber: 1, totalQuestions: 10, durationMinutes: 8, updatedAt: 1,
    };
    const db: Record<string, unknown> = {
      [`users/${uid}`]: { role: 'teacher' },
      [LISTENING_V2_PATHS.draft(testId)]: { testId, ownerId: uid, revision: 1, document: draftDoc, updatedAt: 1 },
      [LISTENING_V2_PATHS.materialMetadata(testId)]: { ownerId: uid, state: 'draft' },
      [LISTENING_V2_PATHS.materialMetadata(foreignPartId)]: foreignMeta,
      [LISTENING_V2_PATHS.version(foreignVerId)]: {
        versionId: foreignVerId, versionNumber: 1, testId: foreignPartId, ownerId: foreignUid,
        publishedAt: 1, materialKind: 'listening-v2-part', document: matchedForeignPkg,
      },
      [`media_assets/${foreignR2Id}`]: {
        assetId: foreignR2Id, canonicalAssetId: foreignR2Id, ownerId: foreignUid, state: 'committed',
        uploadSessionId: 'u-1', durableKey: r2Key, publicUrl: r2Url,
        tempKey: `temp/listening/${foreignUid}/u-1/${foreignR2Id}-recording.mp3`,
        checksum: createHash('sha256').update(bytes).digest('hex'), checksumAlgorithm: 'sha256',
        contentType: 'audio/mpeg', sizeBytes: bytes.length, createdAt: 1, updatedAt: 1,
        references: { versions: { [foreignVerId]: true } },
      },
    };
    const committed: Array<Record<string, unknown>> = [];
    const publish = createListeningV2PublishWorkerHandler({
      read: async (path) => db[path] ?? null,
      commit: async (updates) => { committed.push(updates); },
    });
    const env = {
      LISTENING_AUDIO_BUCKET: {
        get: async (k: string) => k === r2Key ? { size: bytes.length, httpMetadata: { contentType: 'audio/mpeg' }, arrayBuffer: async () => bytes.buffer } : null,
        put: async () => { throw new Error('no'); },
        delete: async () => { throw new Error('no'); },
      },
    };
    const ok = await publish({
      request: new Request('https://worker.example/api/listening-v2/publish', {
        method: 'POST', body: JSON.stringify({ testId, expectedRevision: 1 }),
      }), uid, now: 300, env,
    });
    expect(ok.status).toBe(200);
    expect(committed[0]![`media_assets/${foreignR2Id}/references/versions/${testId}_revision_1`]).toBe(true);
    expect((committed[0]![LISTENING_V2_PATHS.version(`${testId}_revision_1`)] as { partAssetPins?: Record<string, string> }).partAssetPins)
      .toEqual({ [foreignR2Id]: foreignVerId });

    // Private foreign Part must be rejected with 403
    foreignMeta.visibility = 'private';
    const deniedPrivate = await publish({
      request: new Request('https://worker.example/api/listening-v2/publish', {
        method: 'POST', body: JSON.stringify({ testId, expectedRevision: 1 }),
      }), uid, now: 301, env,
    });
    expect(deniedPrivate.status).toBe(403);

    // Archived foreign Part must also be rejected with 403
    foreignMeta.visibility = 'public';
    foreignMeta.state = 'archived';
    const deniedArchived = await publish({
      request: new Request('https://worker.example/api/listening-v2/publish', {
        method: 'POST', body: JSON.stringify({ testId, expectedRevision: 1 }),
      }), uid, now: 302, env,
    });
    expect(deniedArchived.status).toBe(403);
  });

  it('normalizes worker.js function clock (now: () => number) into numeric media_assets timestamps', async () => {
    const base = createCanonical40QuestionListeningV2Document();
    const b2AssetId = '33333333-3333-4333-8333-333333333333';
    const doc = {
      ...base,
      parts: [
        { ...base.parts[0], audio: { assetId: b2AssetId, audioUrl: '', externalAudio: { assetId: b2AssetId, scope: 'section' as const } } },
        base.parts[1],
        base.parts[2],
        base.parts[3],
      ] as const,
    };
    const db: Record<string, unknown> = {
      [`users/${uid}`]: { role: 'teacher' },
      [LISTENING_V2_PATHS.draft(testId)]: { testId, ownerId: uid, revision: 1, document: doc, updatedAt: 1 },
      [LISTENING_V2_PATHS.materialMetadata(testId)]: { ownerId: uid, state: 'draft' },
    };
    let committed: Record<string, unknown> = {};
    const publish = createListeningV2PublishWorkerHandler({
      read: async (path) => db[path] ?? null,
      resolveB2: async ({ ownerId, assetId }) => ({
        assetId, ownerId, storageProvider: 'b2', connectionId: 'c1', bucketId: 'b1',
        objectKey: 'p1.mp3', providerVersionId: 'v1', contentType: 'audio/mpeg', sizeBytes: 4096,
      }),
      commit: async (updates) => { committed = updates; },
    });
    const res = await publish({
      request: new Request('https://worker.example/api/listening-v2/publish', {
        method: 'POST', body: JSON.stringify({ testId, expectedRevision: 1 }),
      }),
      uid,
      now: () => 1_700_000_000_123,
      env: {},
    });
    expect(res.status).toBe(200);
    const serialized = JSON.parse(JSON.stringify(committed[`media_assets/${b2AssetId}`])) as Record<string, unknown>;
    expect(serialized.createdAt).toBe(1_700_000_000_123);
    expect(serialized.updatedAt).toBe(1_700_000_000_123);
  });
});

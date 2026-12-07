import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createListeningV2ClonePartWorkerHandler,
  deriveCloneIdentity,
} from '../src/upload-worker/listening-v2-clone.ts';
import {
  MAX_CLONE_AUDIO_BYTES,
  readStreamWithMaxBytes,
} from '../src/upload-worker/listening-v2-clone-helpers.ts';
import { assertListeningPhysicalAsset } from '../src/upload-worker/listening-authoring/audio-replacement.ts';
import { deliverListeningV2 } from '../src/upload-worker/listening-v2-delivery.ts';
import { createCanonical40QuestionListeningV2Document } from '../../src/services/listening-v2/fixtures/listeningV2CanonicalFixtures.ts';
import { extractListeningV2PartPackage } from '../../src/services/listening-v2/listeningV2PartPackages.service.ts';
import { openOrCreateListeningV2PartDraftFromStore, publishListeningV2PartFromStore } from '../../src/services/listening-v2/listeningV2PartLifecycle.service.ts';
import { insertLibraryPartIntoSlot } from '../../src/services/listening-v2/listeningV2PartAssembly.service.ts';
import { publishListeningV2FromStore } from '../../src/services/listening-v2/listeningV2Publish.service.ts';
import type {
  ListeningV2MaterialMetadata,
  ListeningV2PublishedVersionRecord,
  ListeningV2RtdbAdapter,
} from '../../src/services/listening-v2/listeningV2Publish.types.ts';

const PUBLIC_URL = 'https://cdn.example.com';

class FakeR2Bucket {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string; size?: number }>();
  readonly deletedKeys: string[] = [];
  readonly putKeys: string[] = [];

  seed(key: string, bytes: Uint8Array, contentType = 'audio/mpeg', fakeSize?: number) {
    this.objects.set(key, { bytes, contentType, size: fakeSize });
  }

  async get(key: string) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      size: entry.size ?? entry.bytes.byteLength,
      httpMetadata: { contentType: entry.contentType },
      arrayBuffer: async () => entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength),
    };
  }

  async put(key: string, bytes: Uint8Array, options: { httpMetadata: { contentType: string } }) {
    this.putKeys.push(key);
    this.objects.set(key, { bytes: new Uint8Array(bytes), contentType: options.httpMetadata.contentType });
  }

  async delete(key: string) {
    this.deletedKeys.push(key);
    this.objects.delete(key);
  }
}

class FakeRtdb {
  readonly store = new Map<string, unknown>();

  set(path: string, value: unknown) {
    if (value === null || value === undefined) this.store.delete(path);
    else this.store.set(path, JSON.parse(JSON.stringify(value)));
  }

  get = async (path: string): Promise<unknown> => {
    const direct = this.store.get(path);
    if (direct !== undefined) return JSON.parse(JSON.stringify(direct));
    return null;
  };

  applyPatch(updates: Record<string, unknown>) {
    for (const [path, value] of Object.entries(updates)) {
      this.set(path, value);
    }
  }

  asAdapter(): ListeningV2RtdbAdapter {
    return {
      read: (path) => this.get(path),
      write: async (path, value) => { this.set(path, value); },
      patch: async (updates) => { this.applyPatch(updates); },
      remove: async (path) => { this.set(path, null); },
    };
  }
}

function makeRequest(body: Record<string, unknown>) {
  return new Request('https://worker.example.com/api/listening-v2/clone-part', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function seedPublicPart(
  rtdb: FakeRtdb,
  bucket: FakeR2Bucket,
  options: {
    partId?: string;
    ownerId?: string;
    visibility?: 'public' | 'private';
    state?: 'published' | 'archived';
    audioKind: 'r2' | 'b2' | 'none';
    fakeSizeBytes?: number;
  },
) {
  const partId = options.partId ?? 'pub_part_1';
  const versionId = `${partId}_v1`;
  const ownerId = options.ownerId ?? 'author_1';
  const master = createCanonical40QuestionListeningV2Document();
  const partDoc = extractListeningV2PartPackage(master, master.parts[0], partId, {
    canonicalTitle: 'Cambridge 18 — Part 1: Library Tour',
    ieltsPartType: 1,
  });

  const audioBytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02]);
  const checksum = createHash('sha256').update(audioBytes).digest('hex');

  let updatedPart0 = { ...partDoc.parts[0] };
  if (options.audioKind === 'r2') {
    const assetId = 'src_r2_asset_1';
    const sessionId = 'src_sess_1';
    const fileName = 'tour.mp3';
    const durableKey = `assessment-assets/listening/${ownerId}/${assetId}/${fileName}`;
    const tempKey = `temp/listening/${ownerId}/${sessionId}/${assetId}-${fileName}`;
    const publicUrl = `${PUBLIC_URL}/${durableKey}`;
    bucket.seed(durableKey, audioBytes, 'audio/mpeg', options.fakeSizeBytes);
    rtdb.set(`media_assets/${assetId}`, {
      assetId,
      canonicalAssetId: assetId,
      ownerId,
      uploadSessionId: sessionId,
      tempKey,
      durableKey,
      publicUrl,
      checksum,
      checksumAlgorithm: 'sha256',
      sizeBytes: options.fakeSizeBytes ?? audioBytes.byteLength,
      contentType: 'audio/mpeg',
      state: 'committed',
      createdAt: 1000,
      updatedAt: 1000,
      references: { versions: { [versionId]: true } },
    });
    updatedPart0 = {
      ...updatedPart0,
      audio: {
        audioUrl: publicUrl,
        assetId,
        durationSeconds: 300,
        waitTimeBefore: 10,
        playLimit: 1,
      },
    };
  } else if (options.audioKind === 'b2') {
    const assetId = 'src_b2_asset_1';
    rtdb.set(`media_assets/${assetId}`, {
      assetId,
      canonicalAssetId: assetId,
      ownerId,
      storageProvider: 'b2',
      sourceDraftId: 'src_draft_1',
      sectionId: updatedPart0.partId,
      testType: 'listening-v2',
      sizeBytes: options.fakeSizeBytes ?? audioBytes.byteLength,
      contentType: 'audio/mpeg',
      state: 'committed',
      createdAt: 1000,
      updatedAt: 1000,
      references: { versions: { [versionId]: true } },
    });
    updatedPart0 = {
      ...updatedPart0,
      audio: {
        audioUrl: '',
        assetId,
        externalAudio: {
          provider: 'b2',
          assetId,
          connectionId: 'conn_1',
          fileName: 'b2-tour.mp3',
          contentType: 'audio/mpeg',
          sizeBytes: options.fakeSizeBytes ?? audioBytes.byteLength,
        },
        durationSeconds: 300,
        waitTimeBefore: 10,
        playLimit: 1,
      },
    };
  } else {
    const { audio: _a, ...noAudio } = updatedPart0;
    updatedPart0 = noAudio;
  }

  const versionDoc = {
    ...partDoc,
    parts: [updatedPart0, partDoc.parts[1], partDoc.parts[2], partDoc.parts[3]] as ListeningV2PublishedVersionRecord['document']['parts'],
  };

  const metadata: ListeningV2MaterialMetadata = {
    engine: 'listening-v2',
    materialKind: 'listening-v2-part',
    testId: partId,
    ownerId,
    title: versionDoc.title,
    description: versionDoc.description,
    difficulty: versionDoc.difficulty,
    tags: versionDoc.tags,
    visibility: options.visibility ?? 'public',
    state: options.state ?? 'published',
    latestVersionId: versionId,
    latestVersionNumber: 1,
    totalQuestions: 10,
    durationMinutes: 8,
    ieltsPartType: 1,
    sourceFullTestId: 'origin_master_1',
    sourceFullTestTitle: 'Cambridge 18',
    sourceSlot: 1,
    sourceQuestionRange: '1-10',
    updatedAt: 1000,
  };

  const version: ListeningV2PublishedVersionRecord = {
    versionId,
    versionNumber: 1,
    testId: partId,
    ownerId,
    publishedAt: 1000,
    document: versionDoc,
    materialKind: 'listening-v2-part',
    publishedVisibility: 'public',
  };

  rtdb.set(`users/${ownerId}`, { role: 'teacher', status: 'active' });
  rtdb.set('users/cloner_1', { role: 'teacher', status: 'active' });
  rtdb.set(`listening_v2/material_metadata/${partId}`, metadata);
  rtdb.set(`listening_v2/versions/${versionId}`, version);

  return { partId, versionId, ownerId, audioBytes, checksum };
}

describe('Listening V2 M7: POST /api/listening-v2/clone-part', () => {
  it('clones an R2-backed Public Part into an owned assertListeningPhysicalAsset-compliant private Part', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'r2' });
    let capturedClaim: Record<string, unknown> | undefined;

    const handler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => 'attempt-r2-1111',
      commit: async (updates, claim) => {
        capturedClaim = claim as unknown as Record<string, unknown>;
        rtdb.applyPatch(updates);
      },
    });

    const res = await handler({
      request: makeRequest({
        sourcePartId: seeded.partId,
        sourceVersionId: seeded.versionId,
        operationId: 'op-r2-clone-001',
      }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });

    expect(res.status).toBe(200);
    expect(res.payload.ok).toBe(true);
    expect(res.payload.replayed).toBe(false);

    const identity = deriveCloneIdentity('cloner_1', seeded.versionId, 'op-r2-clone-001');
    expect(res.payload.partMaterialId).toBe(identity.clonedPartId);
    expect(res.payload.versionId).toBe(identity.clonedVersionId);
    expect(res.payload.assetId).toBe(identity.clonedAssetId);
    expect(capturedClaim).toEqual({
      op: 'clone',
      id: identity.clonedPartId,
      toVer: identity.clonedVersionId,
      opId: 'op-r2-clone-001',
    });

    const clonedMedia = await rtdb.get(`media_assets/${identity.clonedAssetId}`) as Record<string, unknown>;
    expect(() => assertListeningPhysicalAsset(clonedMedia, identity.clonedAssetId, 'cloner_1')).not.toThrow();
    expect(clonedMedia.storageProvider).toBeUndefined();
    expect(clonedMedia.durableKey).toBe(
      `assessment-assets/listening/cloner_1/${identity.clonedAssetId}/attempt-r2-1111-tour.mp3`,
    );
    expect(clonedMedia.tempKey).toBe(
      `temp/listening/cloner_1/${identity.uploadSessionId}/${identity.clonedAssetId}-attempt-r2-1111-tour.mp3`,
    );
    expect(clonedMedia.checksum).toBe(seeded.checksum);
    expect(bucket.objects.has(String(clonedMedia.durableKey))).toBe(true);

    const clonedMeta = await rtdb.get(`listening_v2/material_metadata/${identity.clonedPartId}`) as ListeningV2MaterialMetadata;
    expect(clonedMeta.ownerId).toBe('cloner_1');
    expect(clonedMeta.visibility).toBe('private');
    expect(clonedMeta.state).toBe('published');
    expect(clonedMeta.materialKind).toBe('listening-v2-part');
    expect(clonedMeta.latestVersionNumber).toBe(1);
    expect(clonedMeta.sourceFullTestId).toBeUndefined();
    expect(clonedMeta.sourceQuestionRange).toBe('1-10');
  });

  it('clones a B2 external-audio Public Part into an owned managed R2 copy and strips externalAudio', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'b2' });

    const handler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => 'attempt-b2-2222',
      downloadB2Audio: async () => ({
        bytes: seeded.audioBytes,
        contentType: 'audio/mpeg',
        safeFileName: 'b2-tour.mp3',
      }),
      commit: async (updates) => { rtdb.applyPatch(updates); },
    });

    const res = await handler({
      request: makeRequest({
        sourcePartId: seeded.partId,
        sourceVersionId: seeded.versionId,
        operationId: 'op-b2-clone-001',
      }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 6000,
    });

    expect(res.status).toBe(200);
    const identity = deriveCloneIdentity('cloner_1', seeded.versionId, 'op-b2-clone-001');
    const clonedMedia = await rtdb.get(`media_assets/${identity.clonedAssetId}`) as Record<string, unknown>;
    expect(() => assertListeningPhysicalAsset(clonedMedia, identity.clonedAssetId, 'cloner_1')).not.toThrow();
    expect(clonedMedia.storageProvider).toBeUndefined();

    const clonedVer = await rtdb.get(`listening_v2/versions/${identity.clonedVersionId}`) as ListeningV2PublishedVersionRecord;
    expect(clonedVer.document.parts[0].audio?.externalAudio).toBeUndefined();
    expect(clonedVer.document.parts[0].audio?.assetId).toBe(identity.clonedAssetId);
    expect(clonedVer.document.parts[0].audio?.audioUrl).toBe(clonedMedia.publicUrl);
    expect(clonedVer.document.parts[0].audio?.waitTimeBefore).toBe(10);
    expect(clonedVer.document.parts[0].audio?.playLimit).toBe(1);
  });

  it('rejects > 50 MB audio for both R2 and B2 sources (and streaming cap)', async () => {
    const rtdbR2 = new FakeRtdb();
    const bucketR2 = new FakeR2Bucket();
    const seededR2 = seedPublicPart(rtdbR2, bucketR2, {
      audioKind: 'r2',
      fakeSizeBytes: MAX_CLONE_AUDIO_BYTES + 1,
    });
    const handlerR2 = createListeningV2ClonePartWorkerHandler({
      read: rtdbR2.get,
      commit: async () => {},
    });
    const resR2 = await handlerR2({
      request: makeRequest({
        sourcePartId: seededR2.partId,
        sourceVersionId: seededR2.versionId,
        operationId: 'op-big-r2',
      }),
      env: { LISTENING_AUDIO_BUCKET: bucketR2, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(resR2.status).toBe(413);
    expect(resR2.payload.error).toBe('audio_too_large');

    const rtdbB2 = new FakeRtdb();
    const bucketB2 = new FakeR2Bucket();
    const seededB2 = seedPublicPart(rtdbB2, bucketB2, {
      audioKind: 'b2',
      fakeSizeBytes: MAX_CLONE_AUDIO_BYTES + 1024,
    });
    const handlerB2 = createListeningV2ClonePartWorkerHandler({
      read: rtdbB2.get,
      commit: async () => {},
    });
    const resB2 = await handlerB2({
      request: makeRequest({
        sourcePartId: seededB2.partId,
        sourceVersionId: seededB2.versionId,
        operationId: 'op-big-b2',
      }),
      env: { LISTENING_AUDIO_BUCKET: bucketB2, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(resB2.status).toBe(413);
    expect(resB2.payload.error).toBe('audio_too_large');

    // Verify streaming cap aborts chunked responses exceeding maxBytes without buffering unbounded memory.
    let pulledChunks = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulledChunks += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    await expect(readStreamWithMaxBytes(new Response(stream), 2048)).rejects.toMatchObject({
      status: 413,
      code: 'audio_too_large',
    });
    expect(pulledChunks).toBeLessThanOrEqual(4);
  });

  it('rejects own Part, private Part, archived Part, stale version, non-Part, and restore_in_progress', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'none' });
    const handler = createListeningV2ClonePartWorkerHandler({ read: rtdb.get, commit: async () => {} });

    // Own Part
    const ownRes = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-own' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: seeded.ownerId,
      now: () => 5000,
    });
    expect(ownRes.status).toBe(403);
    expect(ownRes.payload.error).toBe('cannot_clone_own_part');

    // Stale sourceVersionId
    const staleRes = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: 'stale_ver', operationId: 'op-stale' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(staleRes.status).toBe(403);

    // Private Part
    rtdb.set(`listening_v2/material_metadata/${seeded.partId}`, {
      ...(await rtdb.get(`listening_v2/material_metadata/${seeded.partId}`) as Record<string, unknown>),
      visibility: 'private',
    });
    const privRes = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-priv' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(privRes.status).toBe(403);

    // Archived Part
    rtdb.set(`listening_v2/material_metadata/${seeded.partId}`, {
      ...(await rtdb.get(`listening_v2/material_metadata/${seeded.partId}`) as Record<string, unknown>),
      visibility: 'public',
      state: 'archived',
    });
    const archRes = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-arch' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(archRes.status).toBe(403);

    // Restore in progress (all 3 shapes)
    rtdb.set(`listening_v2/material_metadata/${seeded.partId}`, {
      ...(await rtdb.get(`listening_v2/material_metadata/${seeded.partId}`) as Record<string, unknown>),
      state: 'published',
    });
    for (const flag of [true, { active: true }, { inProgress: true }]) {
      rtdb.set('system_flags/restore_in_progress', flag);
      const res = await handler({
        request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-rest' }),
        env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
        uid: 'cloner_1',
        now: () => 5000,
      });
      expect(res.status).toBe(503);
      expect(res.payload.error).toBe('restore_in_progress');
    }
  });

  it('handles lost-response retry replay without deleting winning audio or re-uploading', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'r2' });

    const handler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => 'attempt-lost-resp',
      commit: async (updates) => {
        // Commit actually succeeds on RTDB, then network drops before HTTP response returns!
        rtdb.applyPatch(updates);
        throw new Error('firebase_rtdb_patch_transport_failed');
      },
    });

    const first = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-lost-1' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(first.status).toBe(200);
    expect(bucket.deletedKeys).toHaveLength(0);
    expect(bucket.putKeys).toHaveLength(1);

    // Subsequent retry replays immediately from RTDB without touching R2.
    const second = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-lost-1' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 6000,
    });
    expect(second.status).toBe(200);
    expect(second.payload.replayed).toBe(true);
    expect(bucket.putKeys).toHaveLength(1);
    expect(bucket.deletedKeys).toHaveLength(0);
  });

  it('handles concurrent-retry race: losing attempt deletes ONLY its own unreferenced attemptId key and replays winner', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'r2' });
    const identity = deriveCloneIdentity('cloner_1', seeded.versionId, 'op-race-1');

    let attemptCounter = 0;
    let committedOnce = false;
    let uploadsStarted = 0;
    let releaseUploads!: () => void;
    const bothUploaded = new Promise<void>((resolve) => { releaseUploads = resolve; });
    const origPut = bucket.put.bind(bucket);
    bucket.put = async (key, bytes, options) => {
      await origPut(key, bytes, options);
      uploadsStarted += 1;
      if (uploadsStarted === 2) releaseUploads();
      await bothUploaded;
    };

    const handler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => `attempt-race-${++attemptCounter}`,
      commit: async (updates) => {
        if (!committedOnce) {
          committedOnce = true;
          rtdb.applyPatch(updates);
          return;
        }
        throw new Error('firebase_rtdb_multi_location_patch_failed:401:Permission denied');
      },
    });

    // Run two concurrent requests BEFORE either commits so both pass the initial replay check and upload distinct attemptId keys.
    const [resA, resB] = await Promise.all([
      handler({
        request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-race-1' }),
        env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
        uid: 'cloner_1',
        now: () => 5000,
      }),
      handler({
        request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-race-1' }),
        env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
        uid: 'cloner_1',
        now: () => 5001,
      }),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(bucket.putKeys).toHaveLength(2);
    expect(bucket.deletedKeys).toHaveLength(1);

    const committedMedia = await rtdb.get(`media_assets/${identity.clonedAssetId}`) as Record<string, unknown>;
    const winningKey = String(committedMedia.durableKey);
    expect(bucket.objects.has(winningKey)).toBe(true);
    expect(bucket.deletedKeys[0]).not.toBe(winningKey);
    expect(bucket.objects.has(bucket.deletedKeys[0])).toBe(false);
  });

  it('remains playable and independent after source Part is archived and source B2 connection is revoked, and supports Studio v2 edit + Master reuse', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'b2' });

    const handler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => 'attempt-indep-1',
      downloadB2Audio: async () => ({
        bytes: seeded.audioBytes,
        contentType: 'audio/mpeg',
        safeFileName: 'b2-tour.mp3',
      }),
      commit: async (updates) => { rtdb.applyPatch(updates); },
    });

    const cloned = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-indep-1' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(cloned.status).toBe(200);
    const clonedPartId = String(cloned.payload.partMaterialId);
    const clonedVersionId = String(cloned.payload.versionId);

    // Archive source Part & remove source B2 asset record (simulating B2 revocation).
    rtdb.set(`listening_v2/material_metadata/${seeded.partId}`, {
      ...(await rtdb.get(`listening_v2/material_metadata/${seeded.partId}`) as Record<string, unknown>),
      state: 'archived',
      visibility: 'private',
    });
    rtdb.set('media_assets/src_b2_asset_1', null);

    // Cloned Part still plays via deliverListeningV2 (mode: 'teacher_preview') using its owned R2 asset!
    const clonedVersion = await rtdb.get(`listening_v2/versions/${clonedVersionId}`) as ListeningV2PublishedVersionRecord;
    const deliveryRes = await deliverListeningV2({
      request: new Request('https://worker.example.com/api/listening-v2/delivery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'teacher_preview',
          testId: clonedPartId,
          versionId: clonedVersionId,
          partId: clonedVersion.document.parts[0].partId,
        }),
      }),
      env: {
        LISTENING_DELIVERY_SECRET: 'test-delivery-secret-32-chars-minimum-ok',
        readDatabaseValue: rtdb.get,
      },
      uid: 'cloner_1',
      now: () => 7000,
    });
    expect(deliveryRes.init.status).toBe(200);
    expect((deliveryRes.body as Record<string, unknown>).url).toContain('/listening-delivery/content');

    // Open cloned Part in Studio -> edit -> publish v2.
    const adapter = rtdb.asAdapter();
    const opened = await openOrCreateListeningV2PartDraftFromStore({
      partMaterialId: clonedPartId,
      ownerId: 'cloner_1',
      adapter,
    });
    expect(opened.draft.revision).toBe(1);
    const editedDoc = { ...opened.draft.document, title: 'My Customized Cloned Part v2' };
    await adapter.write(`listening_v2/drafts/${clonedPartId}`, {
      ...opened.draft,
      revision: 2,
      document: editedDoc,
    });
    const v2Published = await publishListeningV2PartFromStore({
      testId: clonedPartId,
      ownerId: 'cloner_1',
      expectedRevision: 2,
    }, adapter);
    expect(v2Published.version.versionNumber).toBe(2);
    expect(v2Published.metadata.title).toBe('My Customized Cloned Part v2');

    // Reuse cloned Part inside a Master Full Test.
    const masterId = 'master_using_clone_1';
    const masterBase = { ...createCanonical40QuestionListeningV2Document(), documentId: masterId };
    const assembled = insertLibraryPartIntoSlot(masterBase, 1, v2Published.version.document, {
      partMaterialId: clonedPartId,
      versionId: v2Published.version.versionId,
      versionNumber: 2,
    });
    await adapter.write(`listening_v2/drafts/${masterId}`, {
      testId: masterId,
      ownerId: 'cloner_1',
      revision: 1,
      document: assembled,
      updatedAt: 8000,
    });
    await adapter.write(`listening_v2/material_metadata/${masterId}`, {
      engine: 'listening-v2',
      materialKind: 'listening-v2-draft',
      testId: masterId,
      ownerId: 'cloner_1',
      title: assembled.title,
      description: assembled.description,
      difficulty: assembled.difficulty,
      tags: assembled.tags,
      visibility: 'private',
      state: 'draft',
      totalQuestions: 40,
      durationMinutes: 30,
      updatedAt: 8000,
    });
    const masterResult = await publishListeningV2FromStore({
      testId: masterId,
      ownerId: 'cloner_1',
      expectedRevision: 1,
    }, adapter);
    expect(masterResult.version.partRefs?.[0]).toEqual({
      slot: 1,
      partMaterialId: clonedPartId,
      versionId: v2Published.version.versionId,
    });
  });

  it('preserves uploaded R2 object on ambiguous transport error when read-back is empty, but deletes on definitive 4xx rejection', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'r2' });

    // 1. Ambiguous transport error where PATCH has not yet landed when read-back runs -> MUST NOT delete R2 object.
    const ambiguousHandler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => 'attempt-ambig-1',
      commit: async () => {
        throw new Error('firebase_rtdb_patch_transport_failed');
      },
    });
    const ambigRes = await ambiguousHandler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-ambig-1' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(ambigRes.status).toBe(503);
    expect(ambigRes.payload.error).toBe('clone_commit_uncertain');
    expect(bucket.deletedKeys).toHaveLength(0);
    expect(bucket.objects.has(bucket.putKeys[0])).toBe(true);

    // 2. Definitive 4xx RTDB rejection (exact patchMultiLocation error format without trailing colon) -> MUST delete ONLY this attempt's unreferenced R2 object.
    const rejectHandler = createListeningV2ClonePartWorkerHandler({
      read: rtdb.get,
      randomUUID: () => 'attempt-reject-2',
      commit: async () => {
        throw new Error('firebase_rtdb_multi_location_patch_failed:403');
      },
    });
    const rejectRes = await rejectHandler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-reject-2' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5001,
    });
    expect(rejectRes.status).toBe(409);
    expect(rejectRes.payload.error).toBe('clone_rejected');
    expect(bucket.deletedKeys).toHaveLength(1);
    expect(bucket.deletedKeys[0]).toContain('attempt-reject-2');
    expect(bucket.objects.has(bucket.putKeys[0])).toBe(true);
  });

  it('rejects unmanaged direct-URL Parts with 422 and rejects corrupted R2 source bytes on SHA-256 mismatch', async () => {
    const rtdb = new FakeRtdb();
    const bucket = new FakeR2Bucket();
    const seeded = seedPublicPart(rtdb, bucket, { audioKind: 'none' });
    const ver = await rtdb.get(`listening_v2/versions/${seeded.versionId}`) as ListeningV2PublishedVersionRecord;
    const directUrlVer = {
      ...ver,
      document: {
        ...ver.document,
        parts: [
          { ...ver.document.parts[0], audio: { audioUrl: 'https://external.example.com/raw.mp3' } },
          ver.document.parts[1],
          ver.document.parts[2],
          ver.document.parts[3],
        ],
      },
    };
    rtdb.set(`listening_v2/versions/${seeded.versionId}`, directUrlVer);

    const handler = createListeningV2ClonePartWorkerHandler({ read: rtdb.get, commit: async () => {} });
    const directRes = await handler({
      request: makeRequest({ sourcePartId: seeded.partId, sourceVersionId: seeded.versionId, operationId: 'op-direct-1' }),
      env: { LISTENING_AUDIO_BUCKET: bucket, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(directRes.status).toBe(422);
    expect(directRes.payload.error).toBe('unmanaged_audio_not_clonable');

    // R2 source integrity mismatch (tampered bytes with same length)
    const rtdbCorrupt = new FakeRtdb();
    const bucketCorrupt = new FakeR2Bucket();
    const seededR2 = seedPublicPart(rtdbCorrupt, bucketCorrupt, { audioKind: 'r2' });
    const srcMedia = await rtdbCorrupt.get('media_assets/src_r2_asset_1') as Record<string, unknown>;
    bucketCorrupt.seed(String(srcMedia.durableKey), new Uint8Array(seededR2.audioBytes.byteLength).fill(0xff), 'audio/mpeg');
    const corruptHandler = createListeningV2ClonePartWorkerHandler({ read: rtdbCorrupt.get, commit: async () => {} });
    const corruptRes = await corruptHandler({
      request: makeRequest({ sourcePartId: seededR2.partId, sourceVersionId: seededR2.versionId, operationId: 'op-corrupt-1' }),
      env: { LISTENING_AUDIO_BUCKET: bucketCorrupt, PUBLIC_URL },
      uid: 'cloner_1',
      now: () => 5000,
    });
    expect(corruptRes.status).toBe(409);
    expect(corruptRes.payload.error).toBe('source_audio_unavailable');
  });
});

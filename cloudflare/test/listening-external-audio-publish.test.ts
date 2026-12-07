import { exportPKCS8, generateKeyPair } from 'jose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BackblazeAudioSource } from '../src/upload-worker/external-audio/b2-source.ts';
import { createExternalAudioConnections } from '../src/upload-worker/external-audio/connections.ts';
import { createAudioCredentialStore } from '../src/upload-worker/external-audio/credential-store.ts';
import { ExternalAudioError } from '../src/upload-worker/external-audio/protocol.ts';
import { createUploadWorker } from '../worker.js';

if (!('DurableObject' in globalThis)) {
  Object.assign(globalThis, { DurableObject: class {} });
}

const now = () => 1_800_000_000_000;
const appProject = 'luyentap-pdf-qa-20261021';
const appHost = `${appProject}-default-rtdb.asia-southeast1.firebasedatabase.app`;
const storeProject = 'fixture-listening-audio-qa';
const storeHost = `${storeProject}-default-rtdb.firebaseio.com`;
const apiHost = 'api004.backblazeb2.com';
const s3Host = 's3.us-west-004.backblazeb2.com';
const ownerId = 'teacher-1';
const draftId = 'draft-cambridge-14-test-1';
const testId = 'test-cambridge-14-test-1';
const appOrigin = 'http://localhost:5173';
const encryptionKey = (fill: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)));
const keyring = () => JSON.stringify({
  environment: 'qualification',
  active: 'v1',
  keys: { v1: encryptionKey(7) },
});

let appPrivateKey: string;
let storePrivateKey: string;

beforeAll(async () => {
  appPrivateKey = await exportPKCS8((await generateKeyPair('RS256', { extractable: true })).privateKey);
  storePrivateKey = await exportPKCS8((await generateKeyPair('RS256', { extractable: true })).privateKey);
});

afterEach(() => vi.restoreAllMocks());

function makeQuestions(count = 40) {
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    return {
      number,
      type: 'short-answer',
      question: `Question ${number}`,
      answer: `Answer ${number}`,
      sectionNumber: Math.min(4, Math.floor(index / 10) + 1),
      points: 1,
    };
  });
}

function makeDraftDocument(assetIds: readonly string[], isPublic = true) {
  return {
    title: 'IELTS Cambridge 14: Test 1 - Listening',
    type: 'IELTS' as const,
    skill: 'Listening' as const,
    duration: 40,
    difficulty: 'Intermediate' as const,
    questionCount: 40,
    isPublic,
    isComplete: true,
    displayMode: 'image' as const,
    questionImages: [
      {
        sectionNumber: 1,
        imageUrl: 'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/test-page-1.png',
      },
    ],
    metadata: {
      description: 'Four-section IELTS Listening test',
      instructions: 'Answer all 40 questions.',
      tags: ['ielts'],
    },
    audioSections: assetIds.map((assetId, idx) => ({
      number: idx + 1,
      name: `Part ${idx + 1}`,
      audioUrl: '',
      externalAudio: { scope: 'section' as const, assetId },
      startQuestion: idx * 10 + 1,
      endQuestion: (idx + 1) * 10,
    })),
    questions: makeQuestions(40),
    settings: {
      allowPause: true,
      showTimer: true,
      shuffleQuestions: false,
      showResults: 'immediate' as const,
      allowReview: true,
      passingScore: 60,
      allowReplay: false,
    },
  };
}

interface SectionFixtureSpec {
  readonly sectionNumber: number;
  readonly assetId: string;
  readonly connectionId: string;
  readonly bucketId: string;
  readonly fileName: string;
  readonly fileId: string;
  readonly sizeBytes: number;
  readonly missing?: boolean;
  readonly changedSize?: number;
}

const conn1Id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const conn2Id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

async function createExternalPublishFixture(options: {
  readonly sections?: readonly SectionFixtureSpec[];
  readonly multiConnection?: boolean;
  readonly failBulkDraftAssetsRead?: boolean;
  readonly failMediaAssetPutOnce?: string;
  readonly onRangeProbe?: (fileId: string, mutateStore: (fn: (state: Record<string, any>) => void) => void) => void;
  readonly onAppPatch?: (appState: Record<string, any>, storeState: Record<string, any>) => void;
  readonly saNonce?: string;
} = {}) {
  const sections: readonly SectionFixtureSpec[] = options.sections ?? [1, 2, 3, 4].map((num) => ({
    sectionNumber: num,
    assetId: `00000000-0000-4000-8000-00000000000${num}`,
    connectionId: options.multiConnection && num >= 3 ? conn2Id : conn1Id,
    bucketId: options.multiConnection && num >= 3 ? 'bucket-2' : 'bucket-1',
    fileName: `shared/cam14/part-${num}.mp3`,
    fileId: `4_zbucket${options.multiConnection && num >= 3 ? 2 : 1}_fpart${num}`,
    sizeBytes: 100_000 + num * 1000,
  }));

  const env = {
    FIREBASE_PROJECT_ID: appProject,
    FIREBASE_DB_URL: `https://${appHost}`,
    GOOGLE_SA_KEY: JSON.stringify({
      client_email: `app-worker-${options.saNonce ?? 'default'}@${appProject}.iam.gserviceaccount.com`,
      private_key: appPrivateKey,
    }),
    LISTENING_AUTHORING_IDEMPOTENCY_SECRET: 'authoring-secret-test-value-32-chars',
    UPLOAD_GRANT_SECRET: 'legacy-upload-grant-test-secret',
    UPLOAD_RATE_LIMITER: { limit: async () => ({ success: true }) },
    LISTENING_AUDIO_BUCKET: {},
    EXTERNAL_AUDIO_ROUTES_ENABLED: 'enabled',
    EXTERNAL_AUDIO_ENVIRONMENT: 'qualification',
    EXTERNAL_AUDIO_DRAFTS_ENABLED: 'enabled',
    EXTERNAL_AUDIO_PRIVATE_HOMEWORK_ENABLED: 'enabled',
    EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED: 'enabled',
    EXTERNAL_AUDIO_STORE_PROJECT_ID: storeProject,
    EXTERNAL_AUDIO_STORE_DATABASE_URL: `https://${storeHost}`,
    EXTERNAL_AUDIO_STORE_SERVICE_ACCOUNT: JSON.stringify({
      project_id: storeProject,
      client_email: `external-audio-worker@${storeProject}.iam.gserviceaccount.com`,
      private_key: storePrivateKey,
    }),
    EXTERNAL_AUDIO_ENCRYPTION_KEYRING: keyring(),
  };

  const sealer = createAudioCredentialStore(env);
  const scope1 = { accountId: 'account-1', bucketId: 'bucket-1', bucketName: 'teacher-archive-1', prefix: 'shared/' };
  const scope2 = { accountId: 'account-2', bucketId: 'bucket-2', bucketName: 'teacher-archive-2', prefix: 'shared/' };
  const key1 = { applicationKeyId: 'key-id-conn-1', applicationKey: 'secret-conn-1' };
  const key2 = { applicationKeyId: 'key-id-conn-2', applicationKey: 'secret-conn-2' };
  const env1 = await sealer.seal(ownerId, conn1Id, scope1, key1);
  const env2 = await sealer.seal(ownerId, conn2Id, scope2, key2);

  const storeState: Record<string, any> = {
    external_audio_connections: {
      [ownerId]: options.multiConnection
        ? {
            generation: 2,
            activeConnectionId: conn2Id,
            connections: {
              [conn1Id]: { id: conn1Id, scope: scope1, state: 'archived', envelope: env1, checkedAt: now(), health: 'healthy' },
              [conn2Id]: { id: conn2Id, scope: scope2, state: 'active', envelope: env2, checkedAt: now(), health: 'healthy' },
            },
          }
        : {
            generation: 1,
            activeConnectionId: conn1Id,
            connections: {
              [conn1Id]: { id: conn1Id, scope: scope1, state: 'active', envelope: env1, checkedAt: now(), health: 'healthy' },
            },
          },
    },
    external_audio_draft_assets: {
      [ownerId]: Object.fromEntries(sections.map((section) => [
        section.assetId,
        {
          testType: 'ielts-listening',
          draftId,
          sectionId: String(section.sectionNumber),
          asset: {
            storageProvider: 'b2',
            ownerId,
            connectionId: section.connectionId,
            assetId: section.assetId,
            bucketId: section.bucketId,
            objectKey: section.fileName,
            providerVersionId: section.fileId,
            contentType: 'audio/mpeg',
            sizeBytes: section.sizeBytes,
            health: 'healthy',
          },
        },
      ])),
    },
  };

  const draftDocument = makeDraftDocument(sections.map(({ assetId }) => assetId), true);
  const appState: Record<string, any> = {
    users: { [ownerId]: { role: 'teacher' } },
    system_flags: {
      listening_authoring_writes_enabled: true,
      restore_in_progress: false,
    },
    listening_authoring: {
      drafts: {
        [draftId]: {
          schemaVersion: 1,
          recordType: 'draft',
          draftId,
          testId,
          ownerId,
          state: 'active',
          conflictToken: 1,
          assetIds: Object.fromEntries(sections.map(({ assetId }) => [assetId, true])),
          createdAt: now() - 1000,
          createdBy: ownerId,
          updatedAt: now() - 500,
          updatedBy: ownerId,
          lastOperationId: 'save-op-1',
          document: draftDocument,
        },
      },
    },
  };

  const readTree = (tree: Record<string, any>, path: string) =>
    path.split('/').filter(Boolean).reduce<any>((node, seg) => (node && typeof node === 'object' ? node[seg] : undefined), tree) ?? null;
  const writeTree = (tree: Record<string, any>, path: string, value: any) => {
    const keys = path.split('/').filter(Boolean);
    const parent = keys.slice(0, -1).reduce((node, key) => (node[key] ??= {}), tree);
    if (value === null) delete parent[keys.at(-1)!];
    else parent[keys.at(-1)!] = value;
  };

  let appEtagCounter = 1;
  let failedMediaAssetOnce = false;
  const fetches: { method: string; url: string; host: string; path: string }[] = [];
  const sectionByFileId = new Map(sections.map((section) => [section.fileId, section]));

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');
    fetches.push({ method: request.method, url: request.url, host: url.hostname, path });

    if (url.hostname === 'oauth2.googleapis.com') {
      return Response.json({ access_token: 'mock-oauth-token', expires_in: 3600 });
    }

    if (url.hostname === appHost) {
      if (request.method === 'GET') {
        const value = readTree(appState, path);
        return new Response(JSON.stringify(value), { headers: { etag: `"app-etag-${appEtagCounter}"` } });
      }
      if (request.method === 'PUT') {
        if (
          options.failMediaAssetPutOnce &&
          !failedMediaAssetOnce &&
          path === `media_assets/${options.failMediaAssetPutOnce}`
        ) {
          failedMediaAssetOnce = true;
          return new Response('{}', { status: 503 });
        }
        appEtagCounter += 1;
        writeTree(appState, path, JSON.parse(await request.text()));
        return new Response('{}', { status: 200 });
      }
      if (request.method === 'PATCH') {
        appEtagCounter += 1;
        const updates = JSON.parse(await request.text()) as Record<string, unknown>;
        for (const [key, value] of Object.entries(updates)) {
          writeTree(appState, key, value);
        }
        options.onAppPatch?.(appState, storeState);
        return new Response('{}', { status: 200 });
      }
    }

    if (url.hostname === storeHost) {
      if (options.failBulkDraftAssetsRead && path === `external_audio_draft_assets/${ownerId}`) {
        return new Response('payload too large', { status: 500 });
      }
      const value = readTree(storeState, path);
      return new Response(JSON.stringify(value), { headers: { ETag: '"store-etag-1"' } });
    }

    if (url.hostname === 'api.backblazeb2.com') {
      const authHeader = request.headers.get('Authorization') ?? '';
      const decoded = atob(authHeader.slice(6));
      const isSecond = decoded.startsWith('key-id-conn-2:');
      return Response.json({
        accountId: isSecond ? 'account-2' : 'account-1',
        authorizationToken: isSecond ? 'b2-token-2' : 'b2-token-1',
        apiInfo: {
          storageApi: {
            apiUrl: `https://${apiHost}`,
            s3ApiUrl: `https://${s3Host}`,
            allowed: {
              buckets: [{ id: isSecond ? 'bucket-2' : 'bucket-1', name: isSecond ? 'teacher-archive-2' : 'teacher-archive-1' }],
              capabilities: ['listBuckets', 'listFiles', 'readFiles'],
              namePrefix: 'shared/',
            },
          },
        },
      });
    }

    if (url.hostname === apiHost) {
      if (url.pathname.endsWith('/b2_list_buckets')) {
        const { accountId, bucketId } = await request.json() as { accountId: string; bucketId: string };
        return Response.json({
          buckets: [{
            accountId,
            bucketId,
            bucketName: bucketId === 'bucket-2' ? 'teacher-archive-2' : 'teacher-archive-1',
            bucketType: 'allPrivate',
          }],
        });
      }
      if (url.pathname.endsWith('/b2_get_file_info')) {
        const fileId = url.searchParams.get('fileId') ?? '';
        const spec = sectionByFileId.get(fileId);
        if (!spec || spec.missing) {
          return Response.json({ code: 'file_not_present' }, { status: 400 });
        }
        return Response.json({
          accountId: spec.bucketId === 'bucket-2' ? 'account-2' : 'account-1',
          bucketId: spec.bucketId,
          action: 'upload',
          fileName: spec.fileName,
          fileId: spec.fileId,
          contentType: 'audio/mpeg',
          contentLength: spec.changedSize ?? spec.sizeBytes,
        });
      }
    }

    if (url.hostname === s3Host) {
      expect(request.headers.get('Range')).toBe('bytes=0-0');
      const versionId = url.searchParams.get('versionId') ?? '';
      const spec = sectionByFileId.get(versionId)!;
      options.onRangeProbe?.(versionId, (mutate) => mutate(storeState));
      const size = spec.changedSize ?? spec.sizeBytes;
      return new Response(new Uint8Array([0]), {
        status: 206,
        headers: {
          'x-amz-version-id': spec.fileId,
          'Content-Range': `bytes 0-0/${size}`,
          'Content-Length': '1',
        },
      });
    }

    throw new Error(`Unexpected fetch: ${request.method} ${request.url}`);
  });

  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);

  const worker = createUploadWorker({
    now,
    firebaseVerifier: {
      async verifyAuthorizationHeader(header: string | null) {
        return header === 'Bearer teacher-token' ? { valid: true, uid: ownerId } : { valid: false };
      },
    },
  });

  const post = (path: string, body: unknown, idempotencyKey: string) =>
    worker.fetch(new Request(`https://r2-upload-signer.example${path}`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer teacher-token',
        Origin: appOrigin,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(body),
    }), env);

  return { env, appState, storeState, sections, draftDocument, fetches, post, readTree };
}

describe('Listening external-audio publish subrequest budget and resilience', () => {
  it('publishes a 4-section public IELTS B2 test well below the 50-subrequest Workers Free ceiling (cold and warm)', async () => {
    const f = await createExternalPublishFixture({ saNonce: 'cold-4-section' });

    // Save-draft first (warms app SA token and checks save-draft subrequest budget too)
    const saveStart = f.fetches.length;
    const saveResponse = await f.post('/listening-authoring/save-draft', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'save-4-section',
      document: f.draftDocument,
      trigger: 'explicit',
    }, 'save-4-section');
    const saved = await saveResponse.json() as Record<string, any>;
    expect(saveResponse.status).toBe(200);
    expect(saved.status).toBe('saved');
    const saveFetches = f.fetches.slice(saveStart);
    expect(saveFetches.length, saveFetches.map((r) => `${r.method} ${r.host}/${r.path}`).join('\n')).toBeLessThanOrEqual(22);

    // Publish with warm app SA token
    const publishStart = f.fetches.length;
    const publishResponse = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: saved.conflictToken,
      idempotencyKey: 'publish-4-section-warm',
    }, 'publish-4-section-warm');
    const published = await publishResponse.json() as Record<string, any>;
    const publishFetches = f.fetches.slice(publishStart);

    expect(publishResponse.status).toBe(200);
    expect(published).toMatchObject({ status: 'published', draftId, versionNumber: 1, conflictToken: 3 });

    // Strict Workers Free subrequest ceiling check (well below 50!)
    expect(publishFetches.length, publishFetches.map((r) => `${r.method} ${r.host}/${r.path}`).join('\n')).toBeLessThanOrEqual(35);

    // Security & dedup invariants
    expect(publishFetches.filter((r) => r.host === 'oauth2.googleapis.com')).toHaveLength(1);
    expect(publishFetches.filter((r) => r.host === 'api.backblazeb2.com')).toHaveLength(1);
    expect(publishFetches.filter((r) => r.path.endsWith('b2_list_buckets'))).toHaveLength(1);
    expect(publishFetches.filter((r) => r.path.endsWith('b2_get_file_info'))).toHaveLength(4);
    expect(publishFetches.filter((r) => r.host === s3Host)).toHaveLength(4);
    expect(publishFetches.filter((r) => r.host === storeHost && r.path === `external_audio_connections/${ownerId}`)).toHaveLength(2);
    expect(publishFetches.filter((r) => r.host === storeHost && r.path.startsWith('external_audio_draft_assets/'))).toHaveLength(1);

    // All 4 media_assets + runtime + student_safe + material_catalog projections written
    for (const section of f.sections) {
      expect(f.readTree(f.appState, `media_assets/${section.assetId}`)).toMatchObject({
        storageProvider: 'b2',
        state: 'committed',
        ownerId,
        sourceDraftId: draftId,
        sectionNumber: section.sectionNumber,
        references: {
          versions: { [published.versionId]: true },
          tests: { [testId]: true },
        },
      });
    }
    expect(f.readTree(f.appState, `tests/${testId}`)).toMatchObject({
      isPublished: true,
      isPublic: true,
      versionId: published.versionId,
      requiresAudioAttempt: true,
    });
    const studentSafe = f.readTree(f.appState, `student_safe_tests/${testId}`);
    expect(studentSafe).toMatchObject({ isPublished: true, isPublic: true });
    expect(JSON.stringify(studentSafe)).not.toContain('externalAudio');
    expect(f.readTree(f.appState, `material_catalog/material_summary_indexes/v1/by_id/${testId}`)).toMatchObject({
      materialId: testId,
      visibility: 'public',
      lifecycleState: 'active',
    });

    // Cold SA token cache publish (brand-new SA identity so app OAuth runs cold)
    const cold = await createExternalPublishFixture({ saNonce: 'cold-publish-only' });
    const coldResponse = await cold.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-4-section-cold',
    }, 'publish-4-section-cold');
    expect(coldResponse.status).toBe(200);
    expect(cold.fetches.length, cold.fetches.map((r) => `${r.method} ${r.host}/${r.path}`).join('\n')).toBeLessThanOrEqual(36);
  });

  it('groups B2 auth per unique connection and preserves per-section blockers without aborting sibling sections', async () => {
    const sections: SectionFixtureSpec[] = [
      { sectionNumber: 1, assetId: '10000000-0000-4000-8000-000000000001', connectionId: conn1Id, bucketId: 'bucket-1', fileName: 'shared/p1.mp3', fileId: '4_zbucket1_fp1', sizeBytes: 1000 },
      { sectionNumber: 2, assetId: '10000000-0000-4000-8000-000000000002', connectionId: conn1Id, bucketId: 'bucket-1', fileName: 'shared/p2.mp3', fileId: '4_zbucket1_fp2', sizeBytes: 2000, missing: true },
      { sectionNumber: 3, assetId: '10000000-0000-4000-8000-000000000003', connectionId: conn2Id, bucketId: 'bucket-2', fileName: 'shared/p3.mp3', fileId: '4_zbucket2_fp3', sizeBytes: 3000, changedSize: 9999 },
      { sectionNumber: 4, assetId: '10000000-0000-4000-8000-000000000004', connectionId: conn2Id, bucketId: 'bucket-2', fileName: 'shared/p4.mp3', fileId: '4_zbucket2_fp4', sizeBytes: 4000 },
    ];
    const f = await createExternalPublishFixture({ sections, multiConnection: true, saNonce: 'multi-conn' });

    const response = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-multi-conn-partial-fail',
    }, 'publish-multi-conn-partial-fail');
    const body = await response.json() as Record<string, any>;

    expect(response.status).toBe(422);
    expect(body.status).toBe('blocked');
    expect(body.blockers).toEqual([
      expect.objectContaining({
        field: 'audioSections[1].externalAudio',
        guidance: expect.stringContaining('Restore the selected recording version in Backblaze'),
      }),
      expect.objectContaining({
        field: 'audioSections[2].externalAudio',
        guidance: expect.stringContaining('Restore the selected recording version in Backblaze'),
      }),
    ]);
    // Distinct connections authorize independently (exactly 2 authorize calls for 2 connections, not 4!)
    expect(f.fetches.filter((r) => r.host === 'api.backblazeb2.com')).toHaveLength(2);
    expect(f.fetches.filter((r) => r.path.endsWith('b2_list_buckets'))).toHaveLength(2);
    expect(f.readTree(f.appState, `tests/${testId}`)).toBeNull();
  });

  it('blocks publish when a connection is revoked during the B2 Range probe (assertCurrent linearization)', async () => {
    const f = await createExternalPublishFixture({
      saNonce: 'revoke-race',
      onRangeProbe: (fileId, mutateStore) => {
        if (fileId.endsWith('fpart3')) {
          mutateStore((state) => {
            const owner = state.external_audio_connections[ownerId];
            owner.generation = 2;
            delete owner.activeConnectionId;
            owner.connections[conn1Id] = {
              id: conn1Id,
              scope: owner.connections[conn1Id].scope,
              state: 'revoked',
              checkedAt: now() + 10,
              health: 'revoked_connection',
            };
          });
        }
      },
    });

    const response = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-revoke-race',
    }, 'publish-revoke-race');
    const body = await response.json() as Record<string, any>;

    expect(response.status).toBe(422);
    expect(body.status).toBe('blocked');
    expect(body.blockers).toHaveLength(4);
    expect(f.readTree(f.appState, `tests/${testId}`)).toBeNull();
    expect(Object.keys(f.readTree(f.appState, 'listening_authoring/versions') ?? {})).toHaveLength(0);
  });

  it('recovers cleanly via idempotent replay after a mid-projection 500 without rewriting committed media_assets', async () => {
    const firstAssetId = '00000000-0000-4000-8000-000000000001';
    const thirdAssetId = '00000000-0000-4000-8000-000000000003';
    const f = await createExternalPublishFixture({
      saNonce: 'post-commit-replay',
      failMediaAssetPutOnce: thirdAssetId,
    });

    const first = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-replay-key',
    }, 'publish-replay-key');
    expect(first.status).toBe(500);
    // Canonical version committed, sections 1 & 2 written, runtime projection missing
    expect(Object.keys(f.readTree(f.appState, 'listening_authoring/versions') ?? {})).toHaveLength(1);
    expect(f.readTree(f.appState, `tests/${testId}`)).toBeNull();
    expect(f.readTree(f.appState, `media_assets/${firstAssetId}`)).not.toBeNull();
    expect(f.readTree(f.appState, `media_assets/${thirdAssetId}`)).toBeNull();

    const replayStart = f.fetches.length;
    const replay = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-replay-key',
    }, 'publish-replay-key');
    const replayed = await replay.json() as Record<string, any>;
    const replayFetches = f.fetches.slice(replayStart);

    expect(replay.status).toBe(200);
    expect(replayed).toMatchObject({ status: 'published', draftId, versionNumber: 1, conflictToken: 2 });
    // Replay skips B2 verification, uses 1 hoisted external-audio OAuth + 1 bulk draft asset read,
    // skips PUT on already-committed sections 1 & 2, and finishes projections well under 50 calls.
    expect(replayFetches.length, replayFetches.map((r) => `${r.method} ${r.host}/${r.path}`).join('\n')).toBeLessThanOrEqual(25);
    expect(replayFetches.filter((r) => r.host === 'oauth2.googleapis.com')).toHaveLength(1);
    expect(replayFetches.filter((r) => r.host === 'api.backblazeb2.com')).toHaveLength(0);
    expect(replayFetches.filter((r) => r.method === 'PUT' && r.path === `media_assets/${firstAssetId}`)).toHaveLength(0);
    expect(replayFetches.filter((r) => r.method === 'PUT' && r.path === `media_assets/${thirdAssetId}`)).toHaveLength(1);
    expect(f.readTree(f.appState, `tests/${testId}`)).toMatchObject({ versionId: replayed.versionId, isPublished: true });
  });

  it('falls back to per-asset draft reads when bulk readDraftAssets returns store_unavailable and still stays under 50 subrequests', async () => {
    const f = await createExternalPublishFixture({
      saNonce: 'bulk-fallback',
      failBulkDraftAssetsRead: true,
    });

    const response = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-bulk-fallback',
    }, 'publish-bulk-fallback');
    expect(response.status).toBe(200);
    expect(f.fetches.length, f.fetches.map((r) => `${r.method} ${r.host}/${r.path}`).join('\n')).toBeLessThanOrEqual(42);
    expect(f.readTree(f.appState, `tests/${testId}`)).toMatchObject({ isPublished: true });
  });

  it('blocks publish when connection generation advances during the B2 Range probe without revocation', async () => {
    const f = await createExternalPublishFixture({
      saNonce: 'generation-race',
      onRangeProbe: (fileId, mutateStore) => {
        if (fileId.endsWith('fpart3')) {
          mutateStore((state) => {
            // Connection stays active (e.g. concurrent rotation/update), only owner generation advances.
            state.external_audio_connections[ownerId].generation = 2;
          });
        }
      },
    });

    const response = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-generation-race',
    }, 'publish-generation-race');
    const body = await response.json() as Record<string, any>;

    expect(response.status).toBe(422);
    expect(body.status).toBe('blocked');
    expect(body.blockers).toHaveLength(4);
    for (const blocker of body.blockers) {
      expect(blocker.guidance).toContain('Recheck the external audio connection in your profile');
    }
    expect(f.readTree(f.appState, `tests/${testId}`)).toBeNull();
    expect(Object.keys(f.readTree(f.appState, 'listening_authoring/versions') ?? {})).toHaveLength(0);
  });

  it('rejects cross-owner assets inside verifyPinnedAssets before touching B2 while still verifying sibling owner assets', async () => {
    const f = await createExternalPublishFixture({ saNonce: 'cross-owner-guard' });
    const service = createExternalAudioConnections({
      store: createAudioCredentialStore(f.env),
      source: new BackblazeAudioSource(),
      now,
    });
    const [section1, section2] = f.sections;
    const foreignAsset = {
      storageProvider: 'b2' as const,
      ownerId: 'other-teacher',
      connectionId: section1!.connectionId,
      assetId: section1!.assetId,
      bucketId: section1!.bucketId,
      objectKey: section1!.fileName,
      providerVersionId: section1!.fileId,
      contentType: 'audio/mpeg',
      sizeBytes: section1!.sizeBytes,
      health: 'healthy' as const,
    };
    const ownAsset = {
      storageProvider: 'b2' as const,
      ownerId,
      connectionId: section2!.connectionId,
      assetId: section2!.assetId,
      bucketId: section2!.bucketId,
      objectKey: section2!.fileName,
      providerVersionId: section2!.fileId,
      contentType: 'audio/mpeg',
      sizeBytes: section2!.sizeBytes,
      health: 'healthy' as const,
    };

    const results = await service.verifyPinnedAssets(ownerId, [foreignAsset, ownAsset], { probePlayback: true });

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ ok: false, asset: foreignAsset });
    expect(!results[0]!.ok && results[0]!.error).toBeInstanceOf(ExternalAudioError);
    expect(!results[0]!.ok && (results[0]!.error as ExternalAudioError).code).toBe('draft_audio_not_found');
    expect(results[1]).toEqual({ ok: true, asset: ownAsset });
    // Foreign asset never triggers B2 inspection or Range probe; only ownAsset does.
    const fileInfoCalls = f.fetches.filter((r) => r.path.endsWith('b2_get_file_info'));
    expect(fileInfoCalls).toHaveLength(1);
    expect(fileInfoCalls[0]!.url).toContain(section2!.fileId);
    expect(f.fetches.filter((r) => r.host === s3Host)).toHaveLength(1);
  });

  it('bypasses in-request verifiedDraftAssets cache when a racing newer version wins material synchronization', async () => {
    let injectedRacingV2 = false;
    const updatedSection1Size = 222_222;
    const racingVersionId = 'version-racing-v2';

    const f = await createExternalPublishFixture({
      saNonce: 'racing-newer-version',
      onAppPatch: (appState, storeState) => {
        if (injectedRacingV2) return;
        injectedRacingV2 = true;
        const versions = appState.listening_authoring.versions as Record<string, any>;
        const [v1] = Object.values(versions);
        const section1AssetId = f.sections[0]!.assetId;
        // Update the authoritative external-audio store metadata before v2 synchronizes.
        storeState.external_audio_draft_assets[ownerId][section1AssetId].asset.sizeBytes = updatedSection1Size;
        // Inject a concurrently committed newer version on the same testId.
        versions[racingVersionId] = {
          ...structuredClone(v1),
          versionId: racingVersionId,
          versionNumber: v1.versionNumber + 1,
          previousVersionId: v1.versionId,
          publishedAt: now() + 50,
          updatedAt: now() + 50,
        };
      },
    });

    const response = await f.post('/listening-authoring/publish', {
      draftId,
      expectedConflictToken: 1,
      idempotencyKey: 'publish-racing-v2',
    }, 'publish-racing-v2');

    expect(response.status).toBe(200);
    // Draft assets must be read twice: once during v1 publish verification, and again during v2
    // projection because allowInRequestCache is false whenever latest.versionId !== versionId.
    expect(
      f.fetches.filter((r) => r.host === storeHost && r.path === `external_audio_draft_assets/${ownerId}`),
    ).toHaveLength(2);
    expect(f.readTree(f.appState, `media_assets/${f.sections[0]!.assetId}`)).toMatchObject({
      sizeBytes: updatedSection1Size,
      references: {
        versions: { [racingVersionId]: true },
        tests: { [testId]: true },
      },
    });
    expect(f.readTree(f.appState, `tests/${testId}`)).toMatchObject({
      isPublished: true,
      versionId: racingVersionId,
    });
  });
});

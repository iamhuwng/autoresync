/**
 * Firebase RTDB Emulator security-rules test suite for Listening V2 Milestone 7:
 * - Full atomic `lp.op === 'clone'` multi-location PATCH (with managed R2 `media_assets`,
 *   `versions`, `version_index`, `projections/student_safe`, `material_metadata`, and
 *   `material_summary_indexes/v1/...`) succeeds against real `database.rules.json`
 * - Duplicate/concurrent second `lp.op === 'clone'` PATCH for the same `clonedPartId` is
 *   rejected by `!material_metadata/{clonedPartId}.exists()`
 * - Cross-owner spoof, `visibility: 'public'`, `storageProvider: 'b2'`, wrong
 *   `latestVersionNumber`, or `restore_in_progress` are rejected
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { createCanonical40QuestionListeningV2Document } from '../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { extractListeningV2PartPackage } from '../../services/listening-v2/listeningV2PartPackages.service';
import { buildListeningV2StudentProjection } from '../../services/listening-v2/listeningV2Projection.service';
import { createListeningV2PartSummary } from '../../services/materialCatalog/listeningV2PartSummary.service';
import { buildMaterialSummaryUpdatePayload } from '../../services/materialCatalog/materialSummaryPort.service';
import type { ListeningV2MaterialMetadata } from '../../services/listening-v2/listeningV2Publish.types';
import {
  buildCloneCommitPayload,
  deriveCloneIdentity,
} from '../../../cloudflare/src/upload-worker/listening-v2-clone-helpers';

let testEnv: RulesTestEnvironment;

function teacherLpDb(teacherId: string, lp: Record<string, unknown>) {
  const flat: Record<string, unknown> = { lp_until: Date.now() + 60_000 };
  for (const [k, v] of Object.entries(lp)) {
    if (v !== undefined) flat[`lp_${k}`] = v;
  }
  return testEnv.authenticatedContext(teacherId, flat).database();
}

function buildClonePatch(overrides?: {
  ownerId?: string;
  visibility?: 'private' | 'public';
  latestVersionNumber?: number;
  storageProvider?: 'b2';
}) {
  const ownerId = overrides?.ownerId ?? 'teacher-2';
  const clonedPartId = 'lisv2_clone_0123456789abcdef01234567';
  const clonedVersionId = `${clonedPartId}_v1`;
  const clonedAssetId = 'lisv2_ca_0123456789abcdef01234567';
  const uploadSessionId = 'lisv2_cs_0123456789abcdef01234567';
  const durableKey = `assessment-assets/listening/${ownerId}/${clonedAssetId}/attempt-1-part1.mp3`;
  const tempKey = `temp/listening/${ownerId}/${uploadSessionId}/${clonedAssetId}-attempt-1-part1.mp3`;
  const publicUrl = `https://cdn.example.com/${durableKey}`;
  const checksum = createHash('sha256').update('audio-bytes').digest('hex');

  const master = createCanonical40QuestionListeningV2Document();
  const baseDoc = extractListeningV2PartPackage(master, master.parts[0], clonedPartId, {
    canonicalTitle: 'Cloned Public Part 1',
    ieltsPartType: 1,
  });
  const doc = {
    ...baseDoc,
    parts: [
      {
        ...baseDoc.parts[0],
        audio: { audioUrl: publicUrl, streamUrl: publicUrl, assetId: clonedAssetId },
      },
      baseDoc.parts[1],
      baseDoc.parts[2],
      baseDoc.parts[3],
    ] as typeof baseDoc.parts,
  };
  const projection = buildListeningV2StudentProjection(doc, {
    testId: clonedPartId,
    versionId: clonedVersionId,
    materialKind: 'listening-v2-part',
    ieltsPartType: 1,
    includeTranscript: false,
  });
  const visibility = overrides?.visibility ?? 'private';
  const latestVersionNumber = overrides?.latestVersionNumber ?? 1;
  const metadata: ListeningV2MaterialMetadata = {
    engine: 'listening-v2',
    materialKind: 'listening-v2-part',
    testId: clonedPartId,
    ownerId,
    title: doc.title,
    description: doc.description,
    difficulty: doc.difficulty,
    tags: doc.tags,
    visibility,
    state: 'published',
    latestVersionId: clonedVersionId,
    latestVersionNumber,
    totalQuestions: projection.totalQuestions,
    durationMinutes: doc.durationMinutes,
    ieltsPartType: 1,
    titleSource: 'custom',
    updatedAt: 5000,
  };
  const summary = createListeningV2PartSummary(metadata, projection);
  const mediaAsset: Record<string, unknown> = {
    assetId: clonedAssetId,
    canonicalAssetId: clonedAssetId,
    ownerId,
    createdBy: ownerId,
    uploadSessionId,
    tempKey,
    durableKey,
    publicUrl,
    checksum,
    checksumAlgorithm: 'sha256',
    sizeBytes: 11,
    contentType: 'audio/mpeg',
    state: 'committed',
    createdAt: 5000,
    committedAt: 5000,
    updatedAt: 5000,
    lastReferencedAt: 5000,
    references: { versions: { [clonedVersionId]: true } },
    ...(overrides?.storageProvider ? { storageProvider: overrides.storageProvider } : {}),
  };

  return {
    clonedPartId,
    clonedVersionId,
    clonedAssetId,
    patch: {
      [`media_assets/${clonedAssetId}`]: mediaAsset,
      [`listening_v2/versions/${clonedVersionId}`]: {
        versionId: clonedVersionId,
        versionNumber: latestVersionNumber,
        testId: clonedPartId,
        ownerId,
        publishedAt: 5000,
        document: doc,
        materialKind: 'listening-v2-part',
        publishedVisibility: visibility,
        assetIds: { [clonedAssetId]: true },
      },
      [`listening_v2/version_index/${clonedPartId}/${clonedVersionId}`]: {
        versionId: clonedVersionId,
        versionNumber: latestVersionNumber,
        testId: clonedPartId,
        ownerId,
        publishedAt: 5000,
      },
      [`listening_v2/projections/student_safe/${clonedVersionId}`]: projection,
      [`listening_v2/material_metadata/${clonedPartId}`]: metadata,
      ...buildMaterialSummaryUpdatePayload(summary, null),
    },
  };
}

describe('Listening V2 M7 RTDB security rules (Emulator)', () => {
  beforeAll(async () => {
    const hostPort = (process.env.FIREBASE_DATABASE_EMULATOR_HOST ?? '127.0.0.1:9000').split(':');
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-luyentap-m7-rules',
      database: {
        host: hostPort[0],
        port: Number(hostPort[1] ?? 9000),
        rules: readFileSync('database.rules.json', 'utf8'),
      },
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearDatabase();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('/').set({
        users: {
          'teacher-1': { role: 'teacher', status: 'active' },
          'teacher-2': { role: 'teacher', status: 'active' },
        },
      });
    });
  });

  it('allows full atomic lp.op === clone multi-location PATCH (including live Worker buildCloneCommitPayload) and rejects duplicate second clone for same clonedPartId', async () => {
    const { clonedPartId, clonedVersionId, patch } = buildClonePatch();
    const db = teacherLpDb('teacher-2', {
      op: 'clone',
      id: clonedPartId,
      toVer: clonedVersionId,
      opId: 'op-m7-1',
    });

    await assertSucceeds(db.ref('/').update(patch));

    // Concurrent / duplicate second clone PATCH for the same clonedPartId MUST fail.
    await assertFails(db.ref('/').update(patch));

    // Also verify the LIVE Worker buildCloneCommitPayload output directly against real database.rules.json
    const identity = deriveCloneIdentity('teacher-2', 'src_part_v1', 'op-m7-live');
    const master = createCanonical40QuestionListeningV2Document();
    const srcDoc = extractListeningV2PartPackage(master, master.parts[0], 'src_part', {
      canonicalTitle: 'Live Worker Payload Part 1',
      ieltsPartType: 1,
    });
    const durableKey = `assessment-assets/listening/teacher-2/${identity.clonedAssetId}/att-1-part1.mp3`;
    const tempKey = `temp/listening/teacher-2/${identity.uploadSessionId}/${identity.clonedAssetId}-att-1-part1.mp3`;
    const publicUrl = `https://cdn.example.com/${durableKey}`;
    const checksum = createHash('sha256').update('live-audio').digest('hex');
    const livePayload = buildCloneCommitPayload({
      uid: 'teacher-2',
      now: 6000,
      identity,
      sourceMeta: {
        engine: 'listening-v2',
        materialKind: 'listening-v2-part',
        testId: 'src_part',
        ownerId: 'teacher-1',
        title: srcDoc.title,
        visibility: 'public',
        state: 'published',
        latestVersionId: 'src_part_v1',
        latestVersionNumber: 1,
        ieltsPartType: 1,
        updatedAt: 5000,
      },
      sourceVersion: {
        versionId: 'src_part_v1',
        versionNumber: 1,
        testId: 'src_part',
        ownerId: 'teacher-1',
        publishedAt: 5000,
        document: srcDoc,
        materialKind: 'listening-v2-part',
      },
      uploadedAudio: {
        assetId: identity.clonedAssetId,
        uploadSessionId: identity.uploadSessionId,
        tempKey,
        durableKey,
        publicUrl,
        checksum,
        sizeBytes: 10,
        contentType: 'audio/mpeg',
        mediaAssetRecord: {
          assetId: identity.clonedAssetId,
          canonicalAssetId: identity.clonedAssetId,
          ownerId: 'teacher-2',
          createdBy: 'teacher-2',
          uploadSessionId: identity.uploadSessionId,
          tempKey,
          durableKey,
          publicUrl,
          checksum,
          checksumAlgorithm: 'sha256',
          sizeBytes: 10,
          contentType: 'audio/mpeg',
          state: 'committed',
          createdAt: 6000,
          committedAt: 6000,
          updatedAt: 6000,
          lastReferencedAt: 6000,
          references: { versions: { [identity.clonedVersionId]: true } },
        },
      },
    });
    const liveDb = teacherLpDb('teacher-2', {
      op: 'clone',
      id: identity.clonedPartId,
      toVer: identity.clonedVersionId,
      opId: 'op-m7-live',
    });
    await assertSucceeds(liveDb.ref('/').update(livePayload.updates));
  });

  it('rejects cross-owner spoof, public visibility, b2 storageProvider, wrong latestVersionNumber, and restore_in_progress', async () => {
    // Cross-owner spoof
    const spoof = buildClonePatch({ ownerId: 'teacher-1' });
    await assertFails(
      teacherLpDb('teacher-2', {
        op: 'clone',
        id: spoof.clonedPartId,
        toVer: spoof.clonedVersionId,
        opId: 'op-spoof',
      }).ref('/').update(spoof.patch),
    );

    // visibility: 'public'
    const pub = buildClonePatch({ visibility: 'public' });
    await assertFails(
      teacherLpDb('teacher-2', {
        op: 'clone',
        id: pub.clonedPartId,
        toVer: pub.clonedVersionId,
        opId: 'op-pub',
      }).ref('/').update(pub.patch),
    );

    // storageProvider: 'b2'
    const b2 = buildClonePatch({ storageProvider: 'b2' });
    await assertFails(
      teacherLpDb('teacher-2', {
        op: 'clone',
        id: b2.clonedPartId,
        toVer: b2.clonedVersionId,
        opId: 'op-b2',
      }).ref('/').update(b2.patch),
    );

    // Wrong latestVersionNumber (2 instead of 1)
    const ver2 = buildClonePatch({ latestVersionNumber: 2 });
    await assertFails(
      teacherLpDb('teacher-2', {
        op: 'clone',
        id: ver2.clonedPartId,
        toVer: ver2.clonedVersionId,
        opId: 'op-v2',
      }).ref('/').update(ver2.patch),
    );

    // restore_in_progress active
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('system_flags/restore_in_progress').set({ active: true });
    });
    const valid = buildClonePatch();
    await assertFails(
      teacherLpDb('teacher-2', {
        op: 'clone',
        id: valid.clonedPartId,
        toVer: valid.clonedVersionId,
        opId: 'op-restore',
      }).ref('/').update(valid.patch),
    );
  });
});

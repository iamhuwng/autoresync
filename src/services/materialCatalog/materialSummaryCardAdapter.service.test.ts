import { describe, expect, it } from 'vitest';
import { adaptMaterialSummaryToTeacherCard } from './materialSummaryCardAdapter.service';
import {
  MATERIAL_SUMMARY_SCHEMA_VERSION,
  type MaterialSummary,
} from './materialSummaryPort.service';

describe('materialSummaryCardAdapter', () => {
  it('uses the existing THCS editor contract for catalog summaries', () => {
    const card = adaptMaterialSummaryToTeacherCard({
      materialId: 'thcs-1', producerId: 'thcs-test', testTypeIds: ['thcs'],
      primaryTestTypeId: 'thcs', title: 'Imported test', tags: [],
    } as unknown as MaterialSummary);
    expect(card).toMatchObject({ id: 'thcs-1', testType: 'THCS-THPT', type: 'THCS-THPT' });
  });

  it('adapts every summary family without canonical hydration', () => {
    const summary: MaterialSummary = {
      schemaVersion: MATERIAL_SUMMARY_SCHEMA_VERSION,
      materialId: 'passage-1',
      producerId: 'reading-v2-passage',
      materialKind: 'reading-passage',
      surfaceFamily: 'passage',
      ownerId: 'teacher-1',
      title: 'Passage',
      visibility: 'public',
      lifecycleState: 'active',
      skillId: 'reading',
      testTypeIds: ['custom' as any],
      testTypeMembership: { custom: true },
      tags: ['reading-passage'],
      questionCount: 13,
      updatedAt: '2026-07-07T00:00:00.000Z',
    };

    expect(adaptMaterialSummaryToTeacherCard(summary)).toMatchObject({
      id: 'passage-1',
      producerId: 'reading-v2-passage',
      materialKind: 'reading-passage',
      deliveryEngine: 'reading-v2',
      isPublic: true,
      questionCount: 13,
    });
  });

  it('adapts listening-v2 summaries with engine and version metadata for Teacher Lobby routing', () => {
    const summary: MaterialSummary = {
      schemaVersion: MATERIAL_SUMMARY_SCHEMA_VERSION,
      materialId: 'lisv2-1',
      producerId: 'listening-v2',
      materialKind: 'listening-part',
      surfaceFamily: 'assessment',
      ownerId: 'teacher-1',
      title: 'IELTS Listening Practice 1',
      visibility: 'private',
      lifecycleState: 'active',
      skillId: 'listening',
      primaryTestTypeId: 'ielts' as any,
      testTypeIds: ['ielts' as any],
      testTypeMembership: { ielts: true },
      tags: ['listening-part'],
      questionCount: 10,
      durationMinutes: 30,
      sourceSnapshotVersionId: 'lisv2-1_v1_1700000000000',
      hasStudentSafeProjection: true,
      deliveryProjectionReady: true,
      studentSafeProjectionReady: true,
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    expect(adaptMaterialSummaryToTeacherCard(summary)).toMatchObject({
      id: 'lisv2-1',
      producerId: 'listening-v2',
      engine: 'listening-v2',
      deliveryEngine: 'listening-v2',
      listeningV2VersionId: 'lisv2-1_v1_1700000000000',
      productLabel: 'Listening V2',
      hasStudentSafeProjection: true,
      questionCount: 10,
      isPublic: false,
    });
  });
});

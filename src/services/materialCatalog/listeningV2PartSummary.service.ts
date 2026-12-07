import type { ListeningV2MaterialMetadata } from '../listening-v2/listeningV2Repository.service';
import { materialCatalogIds } from '../../types/materialCatalog.types';
import { LISTENING_V2_ENGINE, LISTENING_V2_SCHEMA_VERSION } from '../../types/listeningV2Taxonomy';
import { normalizeMaterialSummary, type MaterialSummary } from './materialSummaryPort.service';

export function hasPinnedListeningV2PartProjection(
  metadata: ListeningV2MaterialMetadata,
  projection: unknown,
): boolean {
  if (!projection || typeof projection !== 'object' || !metadata.latestVersionId) return false;
  const row = projection as Record<string, unknown>;
  const numbering = row.numbering as { totalQuestions?: unknown } | undefined;
  return row.engine === LISTENING_V2_ENGINE && row.schemaVersion === LISTENING_V2_SCHEMA_VERSION &&
    row.projectionKind === 'student' &&
    row.versionId === metadata.latestVersionId && row.testId === metadata.testId &&
    row.documentId === metadata.testId && row.totalQuestions === metadata.totalQuestions &&
    numbering?.totalQuestions === metadata.totalQuestions && Array.isArray(row.parts) &&
    row.parts.length === 4 && Boolean(row.taskGroups && row.interactions);
}

export function createListeningV2PartSummary(
  metadata: ListeningV2MaterialMetadata,
  projection: unknown,
): MaterialSummary {
  if (metadata.materialKind !== 'listening-v2-part' || !metadata.latestVersionId ||
      metadata.state === 'draft') {
    throw new Error('Listening Part summaries require a published Listening Part.');
  }
  const ielts = materialCatalogIds.testTypeId('ielts');
  const orderSlot = metadata.ieltsPartType ?? metadata.sourceSlot;
  return normalizeMaterialSummary({
    schemaVersion: 1,
    materialId: metadata.testId,
    producerId: 'listening-v2-part',
    materialKind: 'listening-v2-part',
    surfaceFamily: 'listening-part',
    skillId: 'listening',
    ownerId: metadata.ownerId,
    title: metadata.title,
    visibility: metadata.visibility,
    lifecycleState: metadata.state === 'published' ? 'active' : 'archived',
    testTypeIds: [ielts],
    primaryTestTypeId: ielts,
    tags: metadata.tags?.length ? metadata.tags : ['listening-v2-part'],
    questionCount: metadata.totalQuestions,
    durationMinutes: metadata.durationMinutes,
    sourceSnapshotVersionId: metadata.latestVersionId,
    ...(metadata.sourceFullTestId ? { sourceFullTestId: metadata.sourceFullTestId } : {}),
    ...(metadata.sourceFullTestTitle ? { sourceFullTestTitle: metadata.sourceFullTestTitle } : {}),
    ...(orderSlot !== undefined ? { sourceOrderDisplay: `Part ${orderSlot}` } : {}),
    ...(metadata.sourceQuestionRange ? { sourceQuestionRange: metadata.sourceQuestionRange } : {}),
    hasStudentSafeProjection: hasPinnedListeningV2PartProjection(metadata, projection),
    updatedAt: new Date(metadata.updatedAt).toISOString(),
  });
}

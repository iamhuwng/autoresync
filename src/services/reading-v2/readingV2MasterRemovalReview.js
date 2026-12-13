import { readReadingV2PublicationBase } from './readingV2PublicationGuard.service';
import { readingV2StoragePaths } from './readingV2StoragePaths.service';
import { logTeacherMaterialsDiagnostic } from '../../utils/teacherMaterialsDiagnostics';

export async function prepareReadingV2MasterRemoval({
  reviewed, reviewedPassageIds, actorId, actorRole, read, includeLinkedPassages,
}) {
  const materialId = reviewed.testMaterialId || reviewed.materialId || reviewed.id;
  const metadata = await read(readingV2StoragePaths.materialMetadata(materialId));
  const ownerId = metadata?.ownerId;
  const compositionId = metadata?.compositionId;
  const canRemove = ownerId && compositionId && metadata.materialKind === 'full-test'
    && (ownerId === actorId || actorRole === 'super_admin');
  const canonical = canRemove ? await readReadingV2PublicationBase({
    read, materialId, ownerId, expectedHead: reviewed.publishedVersionId,
  }) : null;
  const passageRefs = Array.isArray(canonical?.record.passageRefs) ? canonical.record.passageRefs : [];
  logTeacherMaterialsDiagnostic('reading_v2_master_remove_preflight', {
    materialId, actorId, cardOwnerId: reviewed.ownerId, canonicalOwnerId: ownerId,
    cardCompositionId: reviewed.compositionId, canonicalCompositionId: compositionId,
    publishedVersionId: metadata?.publishedSnapshotVersionId, canonicalLoaded: Boolean(canonical),
    passageCount: passageRefs.length, includeLinkedPassages,
  });
  if (!canonical || canonical.metadata.compositionId !== compositionId) {
    throw new Error('Could not verify ownership of this Reading V2 master.');
  }
  if (canonical.metadata.state !== 'published') {
    throw new Error('This Reading V2 master is no longer published.');
  }

  const linkedPassagesToArchive = [];
  if (includeLinkedPassages) {
    const ids = passageRefs.map((ref) => ref.passageMaterialId || ref.materialId || ref.id);
    if (!ids.length || ids.length !== reviewedPassageIds.length
      || ids.some((id, index) => !id || id !== reviewedPassageIds[index])) {
      throw new Error('The linked Reading Passages changed. Close this review and reopen it.');
    }
    for (const [index, ref] of passageRefs.entries()) {
      const base = await readReadingV2PublicationBase({
        read, materialId: ids[index], ownerId: actorId,
        expectedHead: ref.currentVersionId || ref.snapshotVersionId || ref.publishedSnapshotVersionId,
      });
      if (base.metadata.materialKind !== 'reading-passage'
        || !['published', 'archived'].includes(base.metadata.state)) {
        throw new Error('A linked Reading Passage is no longer available to archive.');
      }
      if (base.metadata.state === 'published') {
        linkedPassagesToArchive.push({ passageRef: ref, index });
      }
    }
  }

  return {
    master: {
      ...reviewed, ...canonical.record,
      ownerId, compositionId, testMaterialId: materialId, publishedVersionId: canonical.snapshotVersionId,
    },
    passageRefs,
    linkedPassagesToArchive,
  };
}

import { isReadingV2Payload } from '../../config/readingV2FeatureFlags';
import { buildReadingV2ExtractedFullTestCompositionId } from '../../services/reading-v2/readingV2PassageExtraction.service';
import { readingV2StoragePaths } from '../../services/reading-v2/readingV2StoragePaths.service';

export const isReadingV2MasterMaterial = (material) => {
  if (!isReadingV2Payload(material)) {
    return false;
  }

  const materialKind = String(material?.materialKind || material?.metadata?.materialKind || '').toLowerCase();
  const hasCompositionIdentity = Boolean(material?.compositionId || material?.fullTestCompositionId);
  const isPassageKind = materialKind.includes('passage') && !materialKind.includes('full-test');

  return !isPassageKind && (hasCompositionIdentity || materialKind.includes('full-test'));
};

export const isPublishedReadingV2MasterMaterial = (material) => (
  isReadingV2MasterMaterial(material)
  && (
    material?.state === 'published'
    || material?.status === 'published'
    || Boolean(material?.publishedVersionId || material?.publishedSnapshotVersionId)
  )
);

const deriveReadingV2SelectedPassageCompositionId = (materialId) => {
  if (typeof materialId !== 'string' || !materialId.startsWith('composition-')) {
    return undefined;
  }

  return materialId.slice('composition-'.length) || undefined;
};

export const toReadingV2MasterModalRecord = (material) => {
  const materialId = material?.materialId || material?.id || material?.testMaterialId;
  const publishedVersionId =
    material?.publishedVersionId ||
    material?.publishedSnapshotVersionId ||
    material?.metadata?.publishedVersionId ||
    material?.metadata?.publishedSnapshotVersionId;
  const compositionId =
    material?.compositionId ||
    material?.fullTestCompositionId ||
    material?.metadata?.compositionId ||
    deriveReadingV2SelectedPassageCompositionId(materialId) ||
    (
      materialId && publishedVersionId
        ? buildReadingV2ExtractedFullTestCompositionId(materialId)
        : undefined
    );

  return {
    ...material,
    materialId,
    testMaterialId: material?.testMaterialId || materialId,
    compositionId,
    publishedVersionId,
  };
};

export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export const resolveReadingV2MasterModalRecord = async (material, repository, preferCanonical = false) => {
  const base = toReadingV2MasterModalRecord(material);
  const existingRefs = Array.isArray(base.passageRefs) ? base.passageRefs : base.passages;

  if ((!preferCanonical && Array.isArray(existingRefs) && existingRefs.length > 0) || !repository?.read) {
    return {
      ...base,
      compositionLoadState: Array.isArray(existingRefs) && existingRefs.length > 0 ? 'ready' : 'not-required',
    };
  }

  const explicitCompositionId =
    material?.compositionId ||
    material?.fullTestCompositionId ||
    material?.metadata?.compositionId;
  let compositionId = explicitCompositionId;

  if ((!compositionId || preferCanonical) && base.materialId) {
    try {
      const metadata = await repository.read(readingV2StoragePaths.materialMetadata(base.materialId));
      if (isRecord(metadata) && typeof metadata.compositionId === 'string' && metadata.compositionId.trim()) {
        compositionId = metadata.compositionId.trim();
      }
    } catch {
      // Metadata enrichment is a compatibility lookup. Fall through to the
      // deterministic legacy/selected-master identity already derived on base.
    }
  }

  compositionId = compositionId || base.compositionId;
  if (!compositionId) {
    return {
      ...base,
      compositionLoadState: 'not-required',
    };
  }

  try {
    const composition = await repository.read(readingV2StoragePaths.fullTestCompositions(compositionId));
    if (!isRecord(composition) || !Array.isArray(composition.passageRefs)) {
      return {
        ...base,
        compositionId,
        compositionLoadState: 'missing-composition',
      };
    }

    return {
      ...base,
      ...composition,
      materialId: base.materialId,
      testMaterialId: composition.testMaterialId || base.testMaterialId,
      compositionId,
      publishedVersionId: composition.publishedVersionId || base.publishedVersionId,
      passageRefs: composition.passageRefs,
      compositionLoadState: 'ready',
    };
  } catch (error) {
    return {
      ...base,
      compositionId,
      compositionLoadState: 'load-failed',
      compositionLoadError: error instanceof Error ? error.message : String(error),
    };
  }
};

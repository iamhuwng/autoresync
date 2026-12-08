import { equalTo, get, orderByChild, query, ref, remove, update } from 'firebase/database';
import { database } from '../firebase';
import type { ReadingV2FullTestComposition } from '../../types/readingV2.types';
import type { ReadingV2MasterPassageRef } from '../../components/reading-v2/master/ReadingV2MasterEditModal';
import type { ReadingV2TeacherCompositionPassageInput } from './readingV2TeacherComposition.service';
import { readingV2StoragePaths } from './readingV2StoragePaths.service';

export type ReadingV2CompositionDraftRecord = ReadingV2FullTestComposition & {
  readonly state: 'draft';
  readonly mode?: 'draft';
  readonly draftRevision?: number;
};

const FULL_TEST_COMPOSITIONS_ROOT = 'reading_v2/full_test_compositions';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const parseUpdatedAtMs = (entry: { readonly updatedAt?: string; readonly createdAt?: string }): number => {
  const raw = entry.updatedAt || entry.createdAt || '';
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const mapMasterPassageRefsToCompositionInputs = (
  passageRefs: readonly ReadingV2MasterPassageRef[],
): ReadingV2TeacherCompositionPassageInput[] => passageRefs.map((passageRef) => ({
  materialId: passageRef.passageMaterialId || passageRef.materialId || passageRef.id,
  ownerId: passageRef.ownerId,
  title: passageRef.title || passageRef.titleSnapshot,
  questionCount: passageRef.questionCount ?? passageRef.questionCountSnapshot,
  durationMinutes: (passageRef as { readonly durationMinutes?: number; readonly durationSnapshot?: number }).durationMinutes
    ?? (passageRef as { readonly durationSnapshot?: number }).durationSnapshot,
  publishedSnapshotVersionId: passageRef.snapshotVersionId || passageRef.currentVersionId,
  currentVersionId: passageRef.currentVersionId || passageRef.snapshotVersionId,
  sourceOrderDisplay: passageRef.sourceOrderDisplaySnapshot,
  sourceQuestionRange: passageRef.questionRangeSnapshot,
  primaryTestTypeId: (passageRef as { readonly primaryTestTypeId?: string }).primaryTestTypeId,
  testTypeIds: passageRef.testTypeIdsSnapshot || passageRef.testTypeIds || [],
  visibility: passageRef.visibility || 'private',
  state: 'published',
  accessible: true,
  selectable: true,
}));

export async function listTeacherReadingV2CompositionDrafts(
  ownerId: string,
): Promise<ReadingV2CompositionDraftRecord[]> {
  if (!ownerId) {
    return [];
  }

  const ownerQuery = query(
    ref(database, FULL_TEST_COMPOSITIONS_ROOT),
    orderByChild('ownerId'),
    equalTo(ownerId),
  );
  const snapshot = await get(ownerQuery);
  const raw = snapshot.val();
  if (!isRecord(raw)) {
    return [];
  }

  return Object.entries(raw)
    .map(([key, value]) => {
      if (!isRecord(value)) {
        return null;
      }
      if (value.ownerId !== ownerId || value.state !== 'draft') {
        return null;
      }
      return {
        ...value,
        compositionId: typeof value.compositionId === 'string' && value.compositionId.trim()
          ? value.compositionId
          : key,
      } as ReadingV2CompositionDraftRecord;
    })
    .filter((entry): entry is ReadingV2CompositionDraftRecord => entry !== null)
    .sort((left, right) => parseUpdatedAtMs(right) - parseUpdatedAtMs(left));
}

export async function getTeacherReadingV2CompositionDraft(
  compositionId: string,
): Promise<ReadingV2CompositionDraftRecord | null> {
  if (!compositionId) {
    return null;
  }

  const snapshot = await get(ref(database, readingV2StoragePaths.fullTestCompositions(compositionId)));
  const raw = snapshot.val();
  if (!isRecord(raw) || raw.state !== 'draft') {
    return null;
  }

  return {
    ...raw,
    compositionId: typeof raw.compositionId === 'string' && raw.compositionId.trim()
      ? raw.compositionId
      : compositionId,
  } as ReadingV2CompositionDraftRecord;
}

export async function deleteTeacherReadingV2CompositionDraft(
  compositionId: string,
): Promise<{ success: boolean; error?: string }> {
  if (!compositionId) {
    return { success: false, error: 'Missing Reading V2 composition id.' };
  }

  try {
    const path = readingV2StoragePaths.fullTestCompositions(compositionId);
    const snapshot = await get(ref(database, path));
    const current = snapshot.val();
    if (!current) {
      return { success: true };
    }
    if (!isRecord(current) || current.state !== 'draft') {
      return {
        success: false,
        error: 'Published Reading V2 masters cannot be deleted as drafts.',
      };
    }

    const draftVersionId = typeof current.publishedVersionId === 'string' && current.publishedVersionId.trim()
      ? current.publishedVersionId.trim()
      : null;

    if (draftVersionId) {
      const versionPath = readingV2StoragePaths.fullTestCompositionVersions(compositionId, draftVersionId);
      await update(ref(database), {
        [path]: null,
        [versionPath]: null,
      });
    } else {
      await remove(ref(database, path));
    }
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to delete Reading V2 draft.',
    };
  }
}

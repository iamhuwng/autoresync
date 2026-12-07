import { get, limitToLast, orderByChild, query, ref } from 'firebase/database';
import { database } from '../firebase';
import { listMaterialSummaryPage } from '../materialCatalog/materialSummaryPort.service';
import type { LibraryFilters, LibraryMaterial } from '../../types/solo.types';

export async function listPublicListeningParts(
  filters: LibraryFilters & { readonly partFilter?: 'all' | 'Part 1' | 'Part 2' | 'Part 3' | 'Part 4' },
): Promise<LibraryMaterial[]> {
  if ((filters.source && filters.source !== 'public') || (filters.skill && filters.skill !== 'listening') ||
      (filters.type && filters.type !== 'test') || filters.difficulty) return [];
  const search = filters.searchQuery?.trim().toLowerCase();
  const partFilter = filters.partFilter && filters.partFilter !== 'all' ? filters.partFilter : undefined;
  const page = await listMaterialSummaryPage({
    scope: 'public', surfaceFamily: 'listening-part', materialKind: 'listening-v2-part',
  }, {
    readPage: async (path, limit) => (await get(query(ref(database, path), orderByChild('updatedAt'), limitToLast(limit)))).val(),
  }, { limit: 50 });

  return page.rows.filter((row) => row.hasStudentSafeProjection && row.sourceSnapshotVersionId &&
    (!partFilter || row.sourceOrderDisplay === partFilter) &&
    (!search || [row.title, row.description, row.sourceOrderDisplay, ...row.tags].some((value) => value?.toLowerCase().includes(search))))
    .map((row) => ({
      id: row.materialId, title: row.title, type: 'test', skill: 'listening',
      estimatedDuration: row.durationMinutes, questionCount: row.questionCount ?? 0,
      ...(row.sourceOrderDisplay ? { sourceOrderDisplay: row.sourceOrderDisplay } : {}),
      ...(row.tags?.length ? { tags: [...row.tags] } : {}),
      source: { type: 'public' },
      soloConfig: {
        soloEnabled: true,
        defaults: { timerMinutes: row.durationMinutes ?? null, feedbackTiming: 'after_completion', suggestedAttempts: 1 },
        contexts: {
          selfStudy: { enabled: true, publicLibrary: true }, homework: { enabled: true, allowTeacherOverride: true },
          courseMaterial: { canMarkRequired: true },
        },
      },
    }));
}

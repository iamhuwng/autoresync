import { endBefore, get, limitToLast, orderByChild, query, ref, type Database } from 'firebase/database';
import type { MaterialBookMaterialRef } from '../../types/materialCatalog.types';
import type { BookMaterialSummary } from '../../services/materialCatalog/bookEditor.service';
import {
  listMaterialSummaryPage,
  type MaterialSummary,
  type MaterialSummaryPageCursor,
  type MaterialSummaryPageQuery,
} from '../../services/materialCatalog/materialSummaryPort.service';
import { listeningV2AssignmentIntent } from '../../services/listening-v2/listeningV2AssignmentIntent';

const BOOK_SUMMARY_PAGE_LIMIT = 100;
const MAX_BOOK_SUMMARY_PAGES = 5;

export function isListeningV2BookMaterial(kind: string) {
  return kind === 'listening-v2-full-test' || kind === 'listening-v2-part' || kind === 'listening-part';
}

export function toListeningV2BookCandidates(summaries: readonly MaterialSummary[]): BookMaterialSummary[] {
  return summaries.flatMap((summary) => {
    if ((summary.producerId !== 'listening-v2' && summary.producerId !== 'listening-v2-part') ||
        !summary.sourceSnapshotVersionId || summary.hasStudentSafeProjection !== true) return [];
    return [{
      materialId: summary.materialId, ownerId: summary.ownerId, title: summary.title,
      materialKind: summary.materialKind, testTypeIds: summary.testTypeIds, visibility: summary.visibility,
      publishedSnapshotVersionId: summary.sourceSnapshotVersionId,
      sourceFullTestTitle: summary.sourceFullTestTitle,
      sourceOrderDisplay: summary.sourceOrderDisplay,
    }];
  });
}

export async function loadListeningV2BookCandidates(
  database: Database,
  ownerId: string,
): Promise<BookMaterialSummary[]> {
  const queries: readonly MaterialSummaryPageQuery[] = [
    { scope: 'owned', ownerId, surfaceFamily: 'assessment' },
    { scope: 'owned', ownerId, surfaceFamily: 'listening-part' },
    { scope: 'public', surfaceFamily: 'assessment' },
    { scope: 'public', surfaceFamily: 'listening-part' },
  ];
  const reader = {
    readPage: async (path: string, limit: number, before?: MaterialSummaryPageCursor) => (
      await get(query(
        ref(database, path),
        orderByChild('updatedAt'),
        ...(before ? [endBefore(before.updatedAt, before.materialId)] : []),
        limitToLast(limit),
      ))
    ).val(),
  };
  const settled = await Promise.allSettled(
    queries.map(async (pageQuery) => {
      const collected: MaterialSummary[] = [];
      let cursor: MaterialSummaryPageCursor | undefined;
      for (let pageIndex = 0; pageIndex < MAX_BOOK_SUMMARY_PAGES; pageIndex += 1) {
        const page = await listMaterialSummaryPage(pageQuery, reader, {
          limit: BOOK_SUMMARY_PAGE_LIMIT,
          cursor,
        });
        collected.push(...page.rows);
        if (!page.hasMore || !page.cursor) break;
        cursor = page.cursor;
      }
      return collected;
    }),
  );
  const summaries = settled.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    console.warn('[BookEditor] Failed to load Listening V2 material summary bucket:', queries[index], result.reason);
    return [];
  });
  return toListeningV2BookCandidates(summaries);
}

export function createListeningV2BookHomeworkIntent(ref: MaterialBookMaterialRef) {
  if (!ref.snapshotVersionId) return null;
  return listeningV2AssignmentIntent({ id: ref.materialId, version: ref.snapshotVersionId, title: ref.titleSnapshot });
}

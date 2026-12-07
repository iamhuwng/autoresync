import type { ListeningV2PublishedMaterialKind } from '../../types/listeningV2.types';

export const LISTENING_V2_CLIENT_VERSION = 'm5' as const;

export interface CourseMaterialPlacementRow {
  readonly id?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly materialId?: string;
  readonly materialKind?: string;
  readonly snapshotVersionId?: string;
  readonly titleSnapshot?: string;
}

export type ResolvedCoursePlacementResult =
  | {
    readonly status: 'resolved';
    readonly placementId: string;
    readonly entry: CourseMaterialPlacementRow;
    readonly materialKind?: ListeningV2PublishedMaterialKind;
  }
  | {
    readonly status: 'ambiguous';
    readonly placementIds: readonly string[];
    readonly message: string;
  }
  | {
    readonly status: 'unavailable';
    readonly message: string;
  };

export interface CourseSessionReloadErrorInfo {
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

const DEFAULT_RELOAD_MESSAGE =
  'Please reload the page to continue — your saved answers are preserved.';

export function isCourseSessionReloadError(error: unknown): CourseSessionReloadErrorInfo | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (
    candidate.status === 409 &&
    typeof candidate.code === 'string' &&
    candidate.code.startsWith('course_session_reload_required')
  ) {
    const rawMsg = typeof candidate.message === 'string' ? candidate.message.trim() : '';
    const message = rawMsg && rawMsg !== candidate.code ? rawMsg : DEFAULT_RELOAD_MESSAGE;
    return { status: 409, code: candidate.code, message };
  }
  return null;
}

export function buildListeningV2CourseDraftKey(input: {
  readonly studentId: string;
  readonly testId: string;
  readonly versionId: string;
  readonly courseId: string;
  readonly placementId: string;
}): string {
  return `lisv2_draft_${input.studentId}_${input.testId}_${input.versionId}_course_${input.courseId}_pl_${input.placementId}`;
}

export function buildLegacyPreM4CourseDraftKey(input: {
  readonly studentId: string;
  readonly testId: string;
  readonly versionId: string;
  readonly courseId: string;
}): string {
  return `lisv2_draft_${input.studentId}_${input.testId}_${input.versionId}_${input.courseId}`;
}

function isMatchingCourseMaterialRow(
  entry: unknown,
  scope: { readonly materialId: string; readonly courseId: string; readonly moduleId: string },
): entry is CourseMaterialPlacementRow {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const row = entry as CourseMaterialPlacementRow;
  return (
    row.courseId === scope.courseId &&
    row.moduleId === scope.moduleId &&
    row.materialId === scope.materialId &&
    row.materialKind !== 'book-delivery'
  );
}

function toListeningV2Kind(raw: unknown): ListeningV2PublishedMaterialKind | undefined {
  if (raw === 'listening-v2-part') return 'listening-v2-part';
  if (raw === 'listening-v2-full-test') return 'listening-v2-full-test';
  return undefined;
}

export interface CoursePlacementReader {
  readPlacementById(placementId: string): Promise<CourseMaterialPlacementRow | null>;
  readPlacementsByModule(moduleId: string): Promise<Record<string, CourseMaterialPlacementRow> | null>;
}

const defaultCoursePlacementReader: CoursePlacementReader = {
  async readPlacementById(placementId) {
    const [{ get, ref }, { database }] = await Promise.all([
      import('firebase/database'),
      import('../firebase'),
    ]);
    const snap = await get(ref(database, `course_materials/${placementId}`));
    return snap.exists() ? (snap.val() as CourseMaterialPlacementRow) : null;
  },
  async readPlacementsByModule(moduleId) {
    const [{ equalTo, get, orderByChild, query, ref }, { database }] = await Promise.all([
      import('firebase/database'),
      import('../firebase'),
    ]);
    const snap = await get(
      query(ref(database, 'course_materials'), orderByChild('moduleId'), equalTo(moduleId)),
    );
    return snap.exists() ? (snap.val() as Record<string, CourseMaterialPlacementRow>) : null;
  },
};

export async function resolveCoursePlacementForPractice(
  scope: {
    readonly materialId: string;
    readonly courseId: string;
    readonly moduleId: string;
    readonly placementId?: string;
  },
  reader: CoursePlacementReader = defaultCoursePlacementReader,
): Promise<ResolvedCoursePlacementResult> {
  if (scope.placementId) {
    const exact = await reader.readPlacementById(scope.placementId);
    if (!isMatchingCourseMaterialRow(exact, scope)) {
      return {
        status: 'unavailable',
        message: 'This Course placement is no longer available.',
      };
    }
    return {
      status: 'resolved',
      placementId: scope.placementId,
      entry: exact,
      materialKind: toListeningV2Kind(exact.materialKind),
    };
  }

  const byModule = await reader.readPlacementsByModule(scope.moduleId);
  const matches = Object.entries(byModule ?? {}).filter(([, entry]) =>
    isMatchingCourseMaterialRow(entry, scope),
  );
  if (matches.length === 0) {
    return {
      status: 'unavailable',
      message: 'This Course placement is no longer available.',
    };
  }
  if (matches.length > 1) {
    return {
      status: 'ambiguous',
      placementIds: matches.map(([id]) => id),
      message:
        'Multiple placements of this material exist in this module. Please reopen it directly from your Course page.',
    };
  }
  const [resolvedId, resolvedEntry] = matches[0];
  return {
    status: 'resolved',
    placementId: resolvedId,
    entry: resolvedEntry,
    materialKind: toListeningV2Kind(resolvedEntry.materialKind),
  };
}

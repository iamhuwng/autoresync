import type { FirebaseRtdbQuery } from './listening-authoring/rtdb.ts';

type Row = Record<string, any>;
const row = (value: unknown): value is Row => Boolean(value && typeof value === 'object' && !Array.isArray(value));

export async function readListeningCourseAccess(
  read: (path: string, query?: FirebaseRtdbQuery) => Promise<any>,
  scope: { testId: string; versionId?: string; courseId?: string; moduleId?: string; placementId?: string },
  studentId: string,
  versionOwnerId: string,
  now: number,
  options?: { listeningV2: boolean },
): Promise<{ course: Row; current: Row; placement?: Row; settings: readonly unknown[] } | null> {
  if ([scope.testId, scope.courseId, scope.moduleId].some(id => typeof id !== 'string' || !id || /[.#$\[\]\/\u0000-\u001f]/u.test(id))) return null;
  if (scope.placementId !== undefined && (typeof scope.placementId !== 'string' || !scope.placementId || /[.#$\[\]\/\u0000-\u001f]/u.test(scope.placementId))) return null;
  const [course, module, enrollments, materials, current] = await Promise.all([
    read(`courses/${scope.courseId}`), read(`course_modules/${scope.moduleId}`),
    read('course_enrollments', { orderBy: 'studentId', equalTo: studentId }),
    read('course_materials', { orderBy: 'moduleId', equalTo: scope.moduleId }),
    read(options?.listeningV2 ? `listening_v2/material_metadata/${scope.testId}` : `tests/${scope.testId}`),
  ]);
  if (!row(course) || course.archivedAt || typeof course.ownerId !== 'string' || !row(module)
    || module.courseId !== scope.courseId || !row(enrollments) || !row(materials)
    || !row(current) || current.ownerId !== versionOwnerId
    || !Object.values(enrollments).some(entry => row(entry) && entry.studentId === studentId && entry.courseId === scope.courseId
      && entry.status === 'active' && (entry.expiresAt === 0 || (typeof entry.expiresAt === 'number' && entry.expiresAt > now)))) return null;

  const isListeningV2Part = Boolean(options?.listeningV2) && current.materialKind === 'listening-v2-part';
  const placementMatches = (entry: unknown): entry is Row =>
    row(entry)
    && entry.materialId === scope.testId
    && entry.courseId === scope.courseId
    && entry.moduleId === scope.moduleId
    && entry.materialKind !== 'book-delivery'
    && (!options?.listeningV2 || (isListeningV2Part
      ? entry.materialKind === 'listening-v2-part' && typeof entry.snapshotVersionId === 'string' && entry.snapshotVersionId === scope.versionId
      : (entry.snapshotVersionId ?? current.latestVersionId) === scope.versionId));

  let matchedPlacement: Row | undefined;
  if (scope.placementId) {
    const exact = materials[scope.placementId];
    if (!placementMatches(exact)) return null;
    matchedPlacement = exact;
  } else {
    matchedPlacement = Object.values(materials).find(placementMatches);
    if (!matchedPlacement) return null;
  }

  if (options?.listeningV2) {
    const isValidatedPinnedPlacement =
      typeof matchedPlacement.snapshotVersionId === 'string' && matchedPlacement.snapshotVersionId.length > 0 && (
        (typeof matchedPlacement.placementPinRuleVersion === 'number' && matchedPlacement.placementPinRuleVersion >= 2)
        || (isListeningV2Part && matchedPlacement.materialKind === 'listening-v2-part' && current.ownerId === course.ownerId)
      );
    if (
      !isValidatedPinnedPlacement
      && (current.state !== 'published' || (course.ownerId !== versionOwnerId && current.visibility !== 'public'))
    ) {
      return null;
    }
    if (isValidatedPinnedPlacement && current.state !== 'published' && current.state !== 'archived') {
      return null;
    }
  }
  const [materialSettings, moduleSettings] = await Promise.all([
    read(`courses/${scope.courseId}/modules/${scope.moduleId}/materials/${scope.testId}/practiceSettings`),
    read(`courses/${scope.courseId}/modules/${scope.moduleId}/practiceSettings`),
  ]);
  const settings = [materialSettings, moduleSettings, course.practiceSettings];
  const enabled = settings
    .find(settings => row(settings) && settings.enabled !== undefined && settings.enabled !== 'default')?.enabled;
  if (enabled !== undefined && enabled !== true) return null;
  return { course, current, placement: matchedPlacement, settings };
}

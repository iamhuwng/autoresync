import React, { useCallback, useState } from 'react';
import { toast } from '../../components/modern';
import { getReadingPassageId } from '../../hooks/test/useMaterialSelection';
import {
  archiveReadingV2PassageMaterial,
  restoreReadingV2PassageMaterial,
} from '../../services/reading-v2/readingV2PassageArchive.service';
import { logTeacherMaterialsDiagnostic } from '../../utils/teacherMaterialsDiagnostics';
import {
  MaterialsPassageArchiveConfirmation,
  MaterialsPassageRestoreConfirmation,
} from './MaterialsReadingConfirmations';

const getReadingPassageUsageCounts = (passage) => ({
  masterRefCount: Number(passage?.masterRefCount ?? passage?.usageSummary?.masterRefCount ?? 0),
  bookRefCount: Number(passage?.bookRefCount ?? passage?.usageSummary?.bookRefCount ?? 0),
  activeHomeworkCount: Number(passage?.activeHomeworkCount ?? passage?.usageSummary?.activeHomeworkCount ?? 0),
});

export function useMaterialsPassageLifecycle({ teacherId, repository, onArchived, onRestored, trackAction }) {
  const [readingPassageArchiveRequest, setReadingPassageArchiveRequest] = useState(null);
  const [readingPassageArchiveAcknowledged, setReadingPassageArchiveAcknowledged] = useState(false);
  const [readingPassageRestoreRequest, setReadingPassageRestoreRequest] = useState(null);

  const archivePassage = useCallback((passage, materialId, usageCounts, usedElsewhere) => {
    return archiveReadingV2PassageMaterial({
      actorUserId: teacherId,
      actorRole: 'teacher',
      correlationId: `${teacherId}:${materialId}:archive`,
      sourceFeatureId: 'teacher_materials_reading_passage_archived',
      sourceRoute: '/lobby',
      passage: {
        materialId,
        ownerId: passage.ownerId,
        title: passage.title || 'Untitled Reading Passage',
        visibility: passage.visibility || passage.scope || 'private',
        materialKind: 'reading-passage',
        testTypeIds: passage.testTypeIds || passage.testTypes?.map((testType) => testType.testTypeId).filter(Boolean) || [],
        sourceFullTestId: passage.sourceFullTestId,
        updatedAt: passage.updatedAt || new Date().toISOString(),
        publishedSnapshotVersionId: passage.publishedSnapshotVersionId || passage.currentVersionId,
        questionCount: passage.questionCount,
      },
      repository,
      usageSummary: {
        usedElsewhere,
        usageCategories: [
          usageCounts.masterRefCount ? 'master' : null,
          usageCounts.bookRefCount ? 'book' : null,
          usageCounts.activeHomeworkCount ? 'homework' : null,
        ].filter(Boolean),
      },
    });
  }, [repository, teacherId]);

  const handleArchiveReadingPassage = useCallback(async (passage) => {
    const materialId = getReadingPassageId(passage);
    if (!materialId || !teacherId) {
      return;
    }

    setReadingPassageArchiveRequest(passage);
    setReadingPassageArchiveAcknowledged(false);
    trackAction('reading_passage_removed_from_library_requested', {
      materialId,
      source: 'teacher_materials_reading_passage_row',
    });
  }, [trackAction, teacherId]);

  const handleCancelArchiveReadingPassage = useCallback(() => {
    setReadingPassageArchiveRequest(null);
    setReadingPassageArchiveAcknowledged(false);
  }, []);

  const handleConfirmArchiveReadingPassage = useCallback(async () => {
    const passages = readingPassageArchiveRequest?.passages || (readingPassageArchiveRequest ? [readingPassageArchiveRequest] : []);
    if (!passages.length || !teacherId) {
      return;
    }
    const requiresAcknowledgement = passages.some((passage) => {
      const counts = getReadingPassageUsageCounts(passage);
      return counts.masterRefCount > 0 || counts.bookRefCount > 0 || counts.activeHomeworkCount > 0;
    });
    if (requiresAcknowledgement && !readingPassageArchiveAcknowledged) {
      return;
    }
    const archivedIds = new Set();
    try {
      for (const passage of passages) {
        const materialId = getReadingPassageId(passage);
        if (!materialId) continue;
        const usageCounts = getReadingPassageUsageCounts(passage);
        const usedElsewhere = usageCounts.masterRefCount > 0 || usageCounts.bookRefCount > 0 || usageCounts.activeHomeworkCount > 0;
        await archivePassage(passage, materialId, usageCounts, usedElsewhere);
        archivedIds.add(materialId);
        trackAction('reading_passage_removed_from_library', { materialId, source: 'teacher_materials_reading_passage_row' });
      }
      onArchived(archivedIds);
      setReadingPassageArchiveRequest(null);
      setReadingPassageArchiveAcknowledged(false);
      toast.success(passages.length === 1
        ? `Removed "${passages[0].title || 'Reading Passage'}" from the library.`
        : `Removed ${archivedIds.size} of ${passages.length} Reading Passages from the library.`);
      archivedIds.forEach((materialId) => {
        trackAction('teacher_materials_reading_passage_archived', { materialId, source: 'teacher_materials_reading_passage_row' });
        logTeacherMaterialsDiagnostic('reading_passage_archived', { materialId, source: 'teacher_materials_reading_passage_row' });
      });
    } catch (error) {
      console.error('Failed to archive Reading Passage:', error);
      if (archivedIds.size) {
        onArchived(archivedIds);
        toast.warning(`Removed ${archivedIds.size} of ${passages.length} Reading Passages. Retry the remaining selection.`);
      } else toast.error('Failed to archive Reading Passage.');
      logTeacherMaterialsDiagnostic('reading_passage_archive_failed', {
        materialId: passages[0] ? getReadingPassageId(passages[0]) : null,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [
    readingPassageArchiveAcknowledged,
    readingPassageArchiveRequest,
    archivePassage,
    onArchived,
    trackAction,
    teacherId,
  ]);

  const handleRestoreReadingPassage = useCallback((passage) => {
    const materialId = getReadingPassageId(passage);
    if (!materialId || !teacherId) {
      return;
    }
    setReadingPassageRestoreRequest({ passage });
    trackAction('reading_passage_restore_requested', {
      materialId,
      source: 'teacher_materials_reading_passage_archive_row',
    });
  }, [trackAction, teacherId]);

  const restoreLinkedPassage = useCallback((brokenRef, onSourceRestored) => {
    setReadingPassageRestoreRequest({
      passage: {
        materialId: brokenRef.passageMaterialId || brokenRef.materialId,
        ownerId: brokenRef.ownerId || teacherId,
        title: brokenRef.titleSnapshot || brokenRef.title || 'Untitled Reading Passage',
        visibility: 'private',
        // The master's pinned version is historical. Restore resolves the live source head.
        materialKind: 'reading-passage',
      },
      onSourceRestored,
    });
  }, [teacherId]);

  const handleCancelRestoreReadingPassage = useCallback(() => {
    setReadingPassageRestoreRequest(null);
  }, []);

  const handleConfirmRestoreReadingPassage = useCallback(async (restoreVisibility) => {
    const passage = readingPassageRestoreRequest?.passage;
    const materialId = getReadingPassageId(passage);
    if (!materialId || !teacherId) {
      return;
    }

    try {
      const { title } = await restoreReadingV2PassageMaterial({
        actorUserId: teacherId,
        actorRole: 'teacher',
        passage: {
          materialId,
          ownerId: passage.ownerId,
          title: passage.title || 'Untitled Reading Passage',
          visibility: passage.visibility || 'private',
          materialKind: 'reading-passage',
          testTypeIds: passage.testTypeIds || passage.testTypes?.map((testType) => testType.testTypeId).filter(Boolean) || [],
          sourceFullTestId: passage.sourceFullTestId,
          updatedAt: passage.updatedAt || new Date().toISOString(),
          currentVersionId: passage.currentVersionId || passage.publishedSnapshotVersionId,
          publishedSnapshotVersionId: passage.publishedSnapshotVersionId || passage.currentVersionId,
          questionCount: passage.questionCount,
        },
        repository,
        restoreVisibility,
        correlationId: `${teacherId}:${materialId}:${restoreVisibility}:restore`,
        sourceFeatureId: 'teacher_materials_reading_passage_restore',
        sourceRoute: '/lobby',
      });
      setReadingPassageRestoreRequest(null);
      onRestored(materialId, restoreVisibility);
      readingPassageRestoreRequest.onSourceRestored?.();
      toast.success(`Restored "${title}".`);
      trackAction('reading_passage_restored', {
        materialId,
        restoreVisibility,
        source: 'teacher_materials_reading_passage_archive_row',
      });
      logTeacherMaterialsDiagnostic('reading_passage_restored', {
        materialId,
        restoreVisibility,
        source: 'teacher_materials_reading_passage_archive_row',
      });
    } catch (error) {
      console.error('Failed to restore Reading Passage:', error);
      toast.error('Failed to restore Reading Passage.');
      logTeacherMaterialsDiagnostic('reading_passage_restore_failed', {
        materialId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [onRestored, readingPassageRestoreRequest, repository, trackAction, teacherId]);

  const archiveSelectedPassages = useCallback(async (selectedReadingPassages) => {
    const ownedPassages = selectedReadingPassages.filter((passage) => passage?.isOwner);
    if (ownedPassages.length === 0 || !teacherId) {
      return;
    }

    if (ownedPassages.length === 1) {
      handleArchiveReadingPassage(ownedPassages[0]);
      return;
    }

    setReadingPassageArchiveRequest({ passages: ownedPassages, title: `${ownedPassages.length} selected Reading Passages` });
    setReadingPassageArchiveAcknowledged(false);
    trackAction('reading_passage_removed_from_library_requested', {
      count: ownedPassages.length,
      source: 'teacher_materials_selection_toolbar',
    });
  }, [
    handleArchiveReadingPassage,
    trackAction,
    teacherId,
  ]);

  return {
    archivePassage: handleArchiveReadingPassage,
    restorePassage: handleRestoreReadingPassage,
    restoreLinkedPassage,
    archiveSelectedPassages,
    archiveOverlay: readingPassageArchiveRequest && (
      <MaterialsPassageArchiveConfirmation
        title={readingPassageArchiveRequest.title}
        usageCounts={(readingPassageArchiveRequest.passages || [readingPassageArchiveRequest])
          .map(getReadingPassageUsageCounts)
          .reduce((total, counts) => ({
            masterRefCount: total.masterRefCount + counts.masterRefCount,
            bookRefCount: total.bookRefCount + counts.bookRefCount,
            activeHomeworkCount: total.activeHomeworkCount + counts.activeHomeworkCount,
          }), { masterRefCount: 0, bookRefCount: 0, activeHomeworkCount: 0 })}
        acknowledged={readingPassageArchiveAcknowledged}
        onAcknowledge={setReadingPassageArchiveAcknowledged}
        onCancel={handleCancelArchiveReadingPassage}
        onConfirm={handleConfirmArchiveReadingPassage}
      />
    ),
    restoreOverlay: readingPassageRestoreRequest && (
      <MaterialsPassageRestoreConfirmation
        title={readingPassageRestoreRequest.passage.title}
        onCancel={handleCancelRestoreReadingPassage}
        onConfirm={handleConfirmRestoreReadingPassage}
      />
    ),
  };
}

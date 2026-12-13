import { useCallback } from 'react';
import { toast } from '../../components/modern';
import { buildRoute } from '../../constants/routes';
import { getReadingPassageId } from '../../hooks/test/useMaterialSelection';
import { writeReadingV2AuditEvent } from '../../services/reading-v2/readingV2AuditTrail.service';
import { cloneReadingV2PublicPassageToTeacherLibrary } from '../../services/reading-v2/readingV2PassageClone.service';
import { logTeacherMaterialsDiagnostic } from '../../utils/teacherMaterialsDiagnostics';
import { readingMaterialsRepository } from './readingMaterialsRepository';

export function useReadingMasterPassageActions({
  master, teacherId, role, navigateTo, trackAction, restoreLinkedPassage, setReadingPassageRows,
}) {
  const writeReadingV2MasterRepairAudit = useCallback((sourceFeatureId, brokenRef, after) => {
    if (!master || !teacherId) {
      return;
    }

    const createdAt = new Date().toISOString();
    const compositionId = master.compositionId || master.id || master.materialId || master.testMaterialId || 'unknown-master';
    const eventId = `${compositionId}:reading_master_broken_ref_repaired:${brokenRef.refId || brokenRef.passageMaterialId || brokenRef.materialId || 'ref'}:${Date.now()}`;

    void writeReadingV2AuditEvent({
      eventId,
      createdAt,
      actorUserId: teacherId,
      actorRole: role === 'super_admin' ? 'super_admin' : 'teacher',
      action: 'reading_master_broken_ref_repaired',
      entityType: 'reading-master',
      entityId: compositionId,
      ownerId: master.ownerId || teacherId,
      materialId: master.testMaterialId || master.materialId,
      versionId: master.publishedVersionId,
      titleSnapshot: master.title || master.metadata?.title,
      before: {
        refId: brokenRef.refId,
        materialId: brokenRef.passageMaterialId || brokenRef.materialId,
        snapshotVersionId: brokenRef.snapshotVersionId,
        reason: brokenRef.reason,
      },
      after,
      correlationId: eventId,
      sourceFeatureId,
      sourceRoute: '/lobby',
    }).catch(() => undefined);
  }, [role, master, teacherId]);

  const handleOpenReadingV2PassageStudio = useCallback((request) => {
    const routePath = buildRoute(request.routeName, request.params);
    if (request.target === 'new-tab' && typeof window !== 'undefined' && window.open) {
      window.open(routePath, '_blank', 'noopener,noreferrer');
      return;
    }

    navigateTo(request.routeName, request.params, { reason: 'reading_v2_master_open_passage_studio' });
  }, [navigateTo]);

  const addClonedReadingPassageRow = useCallback((result) => {
    setReadingPassageRows((currentRows) => {
      const clonedRow = {
        id: result.material.passageMaterialId,
        materialId: result.material.passageMaterialId,
        ownerId: teacherId,
        deliveryEngine: 'reading-v2',
        title: result.material.title,
        materialKind: 'reading-passage',
        skill: 'Reading',
        skillType: 'reading-v2',
        questionCount: result.passageRef.questionCount,
        duration: result.material.durationMinutes || 0,
        durationMinutes: result.material.durationMinutes || 0,
        updatedAt: result.material.updatedAt,
        visibility: 'private',
        scope: 'private',
        isOwner: true,
        selectable: true,
        primaryTestTypeId: result.material.primaryTestTypeId,
        testTypeIds: result.material.testTypeIds || [],
        testTypes: [],
        sourceOrderDisplay: result.material.sourceOrder?.displaySnapshot,
        sourceQuestionRange: result.material.sourceQuestionRange,
        sourceFullTestId: result.material.sourceFullTestId,
        sourceFullTestTitle: result.material.sourceTitleSnapshot,
        publishedSnapshotVersionId: result.material.currentSnapshotVersionId,
        currentVersionId: result.material.currentSnapshotVersionId,
        hasStudentSafeProjection: true,
        accessible: true,
        archived: false,
        actions: [
          { key: 'edit', label: 'Edit' },
          { key: 'assign-homework', label: 'Assign homework' },
          { key: 'archive', label: 'Remove from library', ownerOnly: true },
        ],
        metadata: {
          title: result.material.title,
          tags: [],
          visibility: 'private',
          materialKind: 'reading-passage',
          deliveryEngine: 'reading-v2',
          productLabel: 'Reading V2',
          sourceOrderDisplay: result.material.sourceOrder?.displaySnapshot,
          sourceQuestionRange: result.material.sourceQuestionRange,
          sourceFullTestTitle: result.material.sourceTitleSnapshot,
          publishedSnapshotVersionId: result.material.currentSnapshotVersionId,
        },
      };
      return [
        clonedRow,
        ...currentRows.filter((row) => getReadingPassageId(row) !== result.material.passageMaterialId),
      ];
    });
  }, [setReadingPassageRows, teacherId]);

  const handleCloneReadingV2MasterPassage = useCallback(async ({ master, passageRef }) => {
    if (!teacherId) {
      throw new Error('You must be signed in to clone a Reading Passage.');
    }

    const sourceMaterialId = passageRef?.passageMaterialId || passageRef?.materialId || passageRef?.id;
    const sourceSnapshotVersionId = passageRef?.snapshotVersionId || passageRef?.currentVersionId;
    if (!sourceMaterialId || !sourceSnapshotVersionId) {
      throw new Error('This Reading Passage is missing a pinned version and cannot be cloned.');
    }

    trackAction('reading_v2_master_passage_clone_requested', {
      source: 'teacher_lobby_master_modal',
      masterMaterialId: master?.testMaterialId || master?.materialId,
      sourceMaterialId,
    });

    const result = await cloneReadingV2PublicPassageToTeacherLibrary({
      sourceMaterialId,
      sourceSnapshotVersionId,
      actorTeacherId: teacherId,
      repository: readingMaterialsRepository,
    });

    addClonedReadingPassageRow(result);

    trackAction('reading_v2_master_passage_cloned', {
      source: 'teacher_lobby_master_modal',
      masterMaterialId: master?.testMaterialId || master?.materialId,
      sourceMaterialId,
      clonedMaterialId: result.material.passageMaterialId,
    });
    logTeacherMaterialsDiagnostic('reading_v2_master_passage_cloned', {
      masterMaterialId: master?.testMaterialId || master?.materialId,
      sourceMaterialId,
      clonedMaterialId: result.material.passageMaterialId,
    });

    return result.passageRef;
  }, [
    addClonedReadingPassageRow,
    trackAction,
    teacherId,
  ]);

  const handleCloneReadingV2LibraryPassage = useCallback(async (passage) => {
    if (!teacherId) {
      return;
    }

    const sourceMaterialId = getReadingPassageId(passage);
    const sourceSnapshotVersionId = passage?.publishedSnapshotVersionId || passage?.currentVersionId;
    if (!sourceMaterialId || !sourceSnapshotVersionId) {
      toast.error('This Reading Passage is missing a pinned version and cannot be cloned.');
      return;
    }

    trackAction('reading_v2_library_passage_clone_requested', {
      source: 'teacher_materials_reading_passage_row',
      sourceMaterialId,
    });

    try {
      const result = await cloneReadingV2PublicPassageToTeacherLibrary({
        sourceMaterialId,
        sourceSnapshotVersionId,
        actorTeacherId: teacherId,
        repository: readingMaterialsRepository,
      });
      addClonedReadingPassageRow(result);
      trackAction('reading_v2_library_passage_cloned', {
        source: 'teacher_materials_reading_passage_row',
        sourceMaterialId,
        clonedMaterialId: result.material.passageMaterialId,
      });
    } catch (error) {
      console.error('Failed to clone Reading Passage:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to clone Reading Passage.');
    }
  }, [
    addClonedReadingPassageRow,
    trackAction,
    teacherId,
  ]);

  const handleRepairReadingV2WithExisting = ({ brokenRef, replacement }) => {
    trackAction('reading_v2_master_ref_repaired_existing', {
      source: 'teacher_lobby_master_modal',
      brokenMaterialId: brokenRef.passageMaterialId || brokenRef.materialId,
      replacementMaterialId: replacement.materialId || replacement.id,
    });
    writeReadingV2MasterRepairAudit('reading_v2_master_ref_repaired_existing', brokenRef, {
      repairAction: 'replace-existing',
      replacementMaterialId: replacement.materialId || replacement.id,
    });
  };

  const handleRemoveReadingV2BrokenRef = (brokenRef) => {
    trackAction('reading_v2_master_ref_removed', {
      source: 'teacher_lobby_master_modal',
      materialId: brokenRef.passageMaterialId || brokenRef.materialId,
    });
    writeReadingV2MasterRepairAudit('reading_v2_master_ref_removed', brokenRef, {
      repairAction: 'remove-ref',
    });
  };

  const handleRemakeReadingV2BrokenRef = (brokenRef) => {
    trackAction('reading_v2_master_ref_remake_started', {
      source: 'teacher_lobby_master_modal',
      materialId: brokenRef.passageMaterialId || brokenRef.materialId,
    });
  };

  const handleRestoreReadingV2BrokenSource = (brokenRef, onSourceRestored) => {
    trackAction('reading_v2_master_ref_repair_started', {
      source: 'teacher_lobby_master_modal',
      action: 'restore',
      materialId: brokenRef.passageMaterialId || brokenRef.materialId,
    });
    writeReadingV2MasterRepairAudit('reading_v2_master_ref_repair_started', brokenRef, {
      repairAction: 'restore-source-started',
    });
    restoreLinkedPassage(brokenRef, onSourceRestored);
  };

  return {
    handleOpenReadingV2PassageStudio,
    handleCloneReadingV2MasterPassage,
    handleCloneReadingV2LibraryPassage,
    handleRepairReadingV2WithExisting,
    handleRemoveReadingV2BrokenRef,
    handleRemakeReadingV2BrokenRef,
    handleRestoreReadingV2BrokenSource,
  };
}

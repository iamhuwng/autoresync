import React, { useCallback, useState } from 'react';
import { toast } from '../../components/modern';
import { archiveReadingV2PassageMaterial } from '../../services/reading-v2/readingV2PassageLibrary.service';
import { removeReadingV2MasterComposition } from '../../services/reading-v2/readingV2TeacherComposition.service';
import { prepareReadingV2MasterRemoval } from '../../services/reading-v2/readingV2MasterRemovalReview';
import { logTeacherMaterialsDiagnostic } from '../../utils/teacherMaterialsDiagnostics';
import { MaterialsMasterRemovalConfirmation } from './MaterialsReadingConfirmations';
import { readingMaterialsRepository } from './readingMaterialsRepository';
import { resolveReadingV2MasterModalRecord } from './readingMasterRecord';

const getReadingV2MasterTitle = (master) =>
  master?.title || master?.metadata?.title || 'Untitled Reading V2 master';

const getReadingV2MasterRemovalNotice = ({ master, includeLinkedPassages, passageCount, archivedCount }) => {
  const title = getReadingV2MasterTitle(master);
  if (!passageCount) {
    return `Removed "${title}".`;
  }

  if (!includeLinkedPassages) {
    return `Removed "${title}". Linked Reading Passages were kept.`;
  }

  if (!archivedCount) {
    return `Removed "${title}". Linked Reading Passages were already archived.`;
  }

  const passageLabel = archivedCount === 1 ? 'Reading Passage was archived' : 'Reading Passages were archived';
  return `Removed "${title}". ${archivedCount} linked ${passageLabel}.`;
};

const getReadingV2MasterPassageRefs = (master) => {
  if (Array.isArray(master?.passageRefs)) {
    return master.passageRefs;
  }
  if (Array.isArray(master?.passages)) {
    return master.passages;
  }
  return [];
};

const getReadingV2MasterPassageId = (passageRef) =>
  passageRef?.passageMaterialId || passageRef?.materialId || passageRef?.id || '';

const getReadingV2MasterPassageTitle = (passageRef, index) =>
  passageRef?.title || passageRef?.titleSnapshot || `Reading Passage ${index + 1}`;

const toReadingV2MasterArchivePassage = (passageRef, master, index) => {
  const materialId = getReadingV2MasterPassageId(passageRef);
  const ownerId = passageRef?.ownerId || master?.ownerId;
  const versionId = passageRef?.currentVersionId || passageRef?.snapshotVersionId || passageRef?.publishedSnapshotVersionId;

  return {
    materialId,
    ownerId,
    title: getReadingV2MasterPassageTitle(passageRef, index),
    visibility: passageRef?.visibility || master?.visibility || 'private',
    materialKind: 'reading-passage',
    testTypeIds: passageRef?.testTypeIds || passageRef?.testTypeIdsSnapshot || master?.testTypeIds || [],
    sourceFullTestId: passageRef?.source?.sourceFullTestId || master?.testMaterialId || master?.materialId || master?.id,
    updatedAt: passageRef?.updatedAt || master?.updatedAt || new Date().toISOString(),
    currentVersionId: versionId,
    publishedSnapshotVersionId: versionId,
    questionCount: passageRef?.questionCount ?? passageRef?.questionCountSnapshot,
  };
};

async function archiveLinkedPassage(passageRef, master, index, teacherId, actorRole) {
  const archivePassage = {
    ...toReadingV2MasterArchivePassage(passageRef, master, index),
    ownerId: teacherId,
  };
  await archiveReadingV2PassageMaterial({
    actorUserId: teacherId,
    actorRole,
    teacherId,
    passage: archivePassage,
    repository: readingMaterialsRepository,
    usageSummary: {
      usedElsewhere: true,
      usageCategories: ['master'],
    },
    correlationId: `${teacherId}:${master.compositionId || master.testMaterialId}:linked:${archivePassage.materialId}`,
    sourceFeatureId: 'teacher_materials_reading_master_and_linked_passages_removed',
    sourceRoute: '/lobby',
  });
}

export function useMaterialsReadingMasterRemoval({ teacherId, role, refreshTests, trackAction }) {
  const actorRole = role === 'super_admin' ? 'super_admin' : 'teacher';
  const [readingV2MasterRemoveRequest, setReadingV2MasterRemoveRequest] = useState(null);
  const [readingV2MasterRemoveAcknowledged, setReadingV2MasterRemoveAcknowledged] = useState(false);
  const [readingV2MasterRemoveStatus, setReadingV2MasterRemoveStatus] = useState('idle');

  const reviewRemoval = useCallback(async (test, source) => {
    const master = await resolveReadingV2MasterModalRecord(test, readingMaterialsRepository, true);
    setReadingV2MasterRemoveRequest(master);
    setReadingV2MasterRemoveAcknowledged(false);
    setReadingV2MasterRemoveStatus('idle');
    trackAction('master_delete_requested', {
      materialId: master?.testMaterialId || master?.materialId || master?.id,
      compositionId: master?.compositionId,
      source,
    });
  }, [trackAction]);

  const handleCancelReadingV2MasterRemove = useCallback(() => {
    setReadingV2MasterRemoveRequest(null);
    setReadingV2MasterRemoveAcknowledged(false);
    setReadingV2MasterRemoveStatus('idle');
  }, []);

  const handleConfirmReadingV2MasterRemove = useCallback(async ({ includeLinkedPassages }) => {
    const reviewed = readingV2MasterRemoveRequest;
    let master = reviewed;
    if (!master || !teacherId || readingV2MasterRemoveStatus === 'removing') {
      return;
    }

    let passageRefs = getReadingV2MasterPassageRefs(master);
    const nonOwnedRefs = passageRefs.filter((passageRef) => {
      const ownerId = passageRef?.ownerId || master.ownerId;
      return ownerId && ownerId !== teacherId;
    });
    if (includeLinkedPassages && (nonOwnedRefs.length > 0 || !readingV2MasterRemoveAcknowledged)) {
      return;
    }

    setReadingV2MasterRemoveStatus('removing');

    let preflightPassed = false;
    let archivedCount = 0;
    try {
      const plan = await prepareReadingV2MasterRemoval({
        reviewed,
        reviewedPassageIds: passageRefs.map(getReadingV2MasterPassageId),
        actorId: teacherId,
        actorRole: role,
        read: readingMaterialsRepository.read,
        includeLinkedPassages,
      });
      master = plan.master;
      passageRefs = plan.passageRefs;
      preflightPassed = true;
      if (includeLinkedPassages) {
        trackAction('master_linked_passages_remove_requested', {
          materialId: master.testMaterialId || master.materialId || master.id,
          compositionId: master.compositionId,
          passageCount: passageRefs.length,
          source: 'teacher_materials_master_delete_modal',
        });

        for (const { passageRef, index } of plan.linkedPassagesToArchive) {
          await archiveLinkedPassage(passageRef, master, index, teacherId, actorRole);
          archivedCount += 1;
        }
      }

      await removeReadingV2MasterComposition({
        actorUserId: teacherId,
        actorRole,
        composition: {
          ...master,
          ownerId: master.ownerId,
          testMaterialId: master.testMaterialId || master.materialId || master.id,
          title: getReadingV2MasterTitle(master),
          visibility: master.visibility || 'private',
          testTypeIds: master.testTypeIds || [],
          updatedAt: master.updatedAt || new Date().toISOString(),
          passageRefs,
        },
        repository: readingMaterialsRepository,
        correlationId: `${teacherId}:${master.compositionId || master.testMaterialId}:remove`,
        sourceFeatureId: includeLinkedPassages
          ? 'teacher_materials_reading_master_and_linked_passages_removed'
          : 'teacher_materials_reading_master_removed',
        sourceRoute: '/lobby',
      });

      trackAction(
        includeLinkedPassages
          ? 'teacher_materials_reading_master_and_linked_passages_removed'
          : 'teacher_materials_reading_master_removed',
        {
          materialId: master.testMaterialId || master.materialId || master.id,
          compositionId: master.compositionId,
          passageCount: passageRefs.length,
          source: 'teacher_materials_master_delete_modal',
        },
      );
      logTeacherMaterialsDiagnostic('reading_v2_master_removed', {
        materialId: master.testMaterialId || master.materialId || master.id,
        compositionId: master.compositionId,
        linkedPassagesArchived: includeLinkedPassages,
        passageCount: passageRefs.length,
      });
      toast.success(getReadingV2MasterRemovalNotice({
        master,
        includeLinkedPassages,
        passageCount: passageRefs.length,
        archivedCount,
      }));
      setReadingV2MasterRemoveRequest(null);
      setReadingV2MasterRemoveAcknowledged(false);
      setReadingV2MasterRemoveStatus('idle');
      await refreshTests();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to remove Reading V2 master.';
      console.error('Failed to remove Reading V2 master:', error);
      const outcome = archivedCount
        ? `${archivedCount} linked Reading Passage(s) archived before master removal failed. ${message}`
        : message;
      toast.error(outcome);
      if (!preflightPassed) logTeacherMaterialsDiagnostic('reading_v2_master_remove_blocked', {
        materialId: reviewed.testMaterialId || reviewed.materialId || reviewed.id,
        includeLinkedPassages, message,
      });
      setReadingV2MasterRemoveStatus('failed');
      logTeacherMaterialsDiagnostic('reading_v2_master_remove_failed', {
        materialId: master.testMaterialId || master.materialId || master.id,
        compositionId: master.compositionId,
        linkedPassagesRequested: includeLinkedPassages,
        message,
      });
    }
  }, [
    role,
    readingV2MasterRemoveAcknowledged,
    readingV2MasterRemoveRequest,
    readingV2MasterRemoveStatus,
    actorRole,
    refreshTests,
    trackAction,
    teacherId,
  ]);

  const overlay = readingV2MasterRemoveRequest && (
    <MaterialsMasterRemovalConfirmation
      title={getReadingV2MasterTitle(readingV2MasterRemoveRequest)}
      passageRefs={getReadingV2MasterPassageRefs(readingV2MasterRemoveRequest)}
      ownerId={readingV2MasterRemoveRequest.ownerId}
      teacherId={teacherId}
      acknowledged={readingV2MasterRemoveAcknowledged}
      removing={readingV2MasterRemoveStatus === 'removing'}
      onAcknowledge={setReadingV2MasterRemoveAcknowledged}
      onCancel={handleCancelReadingV2MasterRemove}
      onConfirm={handleConfirmReadingV2MasterRemove}
    />
  );

  return { reviewRemoval, overlay };
}

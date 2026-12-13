import React, { useCallback, useEffect, useState } from 'react';
import { toast } from '../../components/modern';
import { getReadingPassageId } from '../../hooks/test/useMaterialSelection';
import {
  createReadingV2TeacherSelectedPassageDraft,
  publishReadingV2TeacherSelectedPassageCompositionEdit,
  saveReadingV2TeacherSelectedPassageDraft,
} from '../../services/reading-v2/readingV2TeacherComposition.service';
import { mapMasterPassageRefsToCompositionInputs } from '../../services/reading-v2/readingV2CompositionDrafts.service';
import { readingV2StoragePaths } from '../../services/reading-v2/readingV2StoragePaths.service';
import { logTeacherMaterialsDiagnostic } from '../../utils/teacherMaterialsDiagnostics';
import { MaterialsReadingMasterEditor } from './MaterialsMasterEditors';
import { isRecord, resolveReadingV2MasterModalRecord, toReadingV2MasterModalRecord } from './readingMasterRecord';
import { readingMaterialsRepository } from './readingMaterialsRepository';
import { useReadingMasterPassageActions } from './useReadingMasterPassageActions';

export function useMaterialsReadingMasterAuthoring({
  teacherId, role, navigateTo, trackAction, refreshDrafts, refreshTests,
  passageLibraryActive, showPassageLibrary, showMyContent, clearSelection,
  readingPassageRows, setReadingPassageRows, restoreLinkedPassage,
}) {
  const [readingV2MasterModalState, setReadingV2MasterModalState] = useState({
    open: false,
    mode: 'published',
    master: null,
  });
  const [readingV2ExistingPassageDraftMetadata, setReadingV2ExistingPassageDraftMetadata] = useState(null);
  const [readingPassageFullTestCreateState, setReadingPassageFullTestCreateState] = useState({
    status: 'idle',
    message: null,
  });
  useEffect(() => {
    if (!passageLibraryActive) {
      setReadingPassageFullTestCreateState((current) => (
        current.status === 'idle' && current.message === null
          ? current
          : { status: 'idle', message: null }
      ));
    }
  }, [passageLibraryActive]);

  const handleStartReadingV2ExistingPassages = useCallback((metadata) => {
    setReadingV2ExistingPassageDraftMetadata(metadata);
    showPassageLibrary();
  }, [showPassageLibrary]);

  const handleCloseReadingV2MasterModal = useCallback(() => {
    setReadingV2MasterModalState({
      open: false,
      mode: 'published',
      master: null,
    });
  }, []);

  const openPublishedMaster = useCallback((test) => {
    const master = {
      ...toReadingV2MasterModalRecord(test),
      compositionLoadState: 'loading',
    };
    trackAction('reading_v2_master_edit_opened', {
      source: 'teacher_lobby_test_card',
      skill: 'reading-v2',
      testId: master.materialId,
      materialId: master.materialId,
      compositionId: master.compositionId || null,
      publishedVersionId: master.publishedVersionId || null,
    });
    if (master.hasBrokenRefs || master.brokenRefSummary?.hasBrokenRefs) {
      trackAction('reading_v2_master_broken_refs_viewed', {
        source: 'teacher_lobby_test_card',
        materialId: master.materialId,
        brokenRefCount: master.brokenRefCount || master.brokenRefSummary?.brokenRefCount || 0,
      });
    }
    setReadingV2MasterModalState({
      open: true,
      mode: 'published',
      master,
    });
    void resolveReadingV2MasterModalRecord(test, readingMaterialsRepository)
      .then((resolvedMaster) => {
        setReadingV2MasterModalState((current) => (
          current.open && current.master?.materialId === master.materialId
            ? {
                ...current,
                master: resolvedMaster,
              }
            : current
        ));
        logTeacherMaterialsDiagnostic('reading_v2_master_composition_resolved', {
          materialId: resolvedMaster.materialId,
          compositionId: resolvedMaster.compositionId || null,
          passageRefCount: Array.isArray(resolvedMaster.passageRefs) ? resolvedMaster.passageRefs.length : 0,
          compositionLoadState: resolvedMaster.compositionLoadState,
        });
      });
  }, [trackAction]);

  const handleSaveReadingV2MasterDraft = useCallback(async (payload) => {
    if (!teacherId || !payload?.master || payload.mode !== 'draft') {
      return false;
    }

    try {
      const result = await saveReadingV2TeacherSelectedPassageDraft({
        teacherId,
        composition: payload.master,
        passages: mapMasterPassageRefsToCompositionInputs(payload.passageRefs),
        repository: readingMaterialsRepository,
        metadata: {
          title: payload.title,
          visibility: payload.visibility,
        },
      });

      setReadingV2MasterModalState((current) => (
        current.open && current.mode === 'draft'
          ? {
            ...current,
            master: {
              ...current.master,
              ...result.draft,
              compositionLoadState: 'ready',
            },
          }
          : current
      ));
      void refreshDrafts();
      toast.success(`Saved draft "${result.draft.title}".`);
      trackAction('reading_v2_master_metadata_saved', {
        source: 'teacher_lobby_master_modal',
        mode: 'draft',
        compositionId: result.draft.compositionId,
        titleLength: result.draft.title.length,
        passageCount: result.draft.passageRefs.length,
      });
      return true;
    } catch (error) {
      console.error('Failed to save Reading V2 master draft:', error);
      toast.error(error instanceof Error ? error.message : 'Could not save Reading V2 draft.');
      return false;
    }
  }, [
    refreshDrafts,
    trackAction,
    teacherId,
  ]);

  const handleResumeReadingV2CompositionDraft = useCallback(async (draftToResume) => {
    const compositionId = draftToResume?.compositionId || draftToResume?.id;
    if (!compositionId) {
      toast.error('Could not open Reading V2 draft.');
      return;
    }

    try {
      const composition = await readingMaterialsRepository.read(readingV2StoragePaths.fullTestCompositions(compositionId));
      if (!isRecord(composition) || composition.state !== 'draft') {
        toast.error('This Reading V2 draft is no longer available as a draft. Refresh Drafts and try again.');
        void refreshDrafts();
        return;
      }

      trackAction('reading_v2_master_edit_opened', {
        source: 'teacher_lobby_draft_card',
        mode: 'draft',
        compositionId,
        materialId: composition.testMaterialId || null,
      });
      setReadingV2MasterModalState({
        open: true,
        mode: 'draft',
        master: {
          ...composition,
          compositionId,
          compositionLoadState: 'ready',
        },
      });
    } catch (error) {
      console.error('Failed to resume Reading V2 composition draft:', error);
      toast.error(error instanceof Error ? error.message : 'Could not open Reading V2 draft.');
    }
  }, [
    refreshDrafts,
    trackAction,
  ]);

  const handlePublishReadingV2MasterEdit = useCallback(async (payload) => {
    if (!teacherId || !payload?.master) {
      return;
    }

    trackAction(
      payload.master?.hasBrokenRefs
        ? 'reading_v2_master_repair_publish_submitted'
        : 'reading_v2_master_publish_submitted',
      {
        source: 'teacher_lobby_master_modal',
        mode: payload.mode,
        passageCount: payload.passageRefs.length,
      },
    );

    try {
      const result = await publishReadingV2TeacherSelectedPassageCompositionEdit({
        teacherId,
        composition: payload.master,
        passages: mapMasterPassageRefsToCompositionInputs(payload.passageRefs),
        repository: readingMaterialsRepository,
        metadata: {
          title: payload.title,
          visibility: payload.visibility,
        },
      });

      const publishedMaster = {
        ...payload.master,
        ...result.composition,
        compositionLoadState: 'ready',
        brokenRefSummary: null,
        hasBrokenRefs: false,
        brokenRefCount: 0,
        brokenRefReasons: [],
        brokenRefs: [],
      };
      const isDraftPublish = payload.mode === 'draft';
      const publishedTitle = publishedMaster.title || payload.title || 'Selected Reading Passages';
      const visibilityLabel = publishedMaster.visibility === 'public' ? 'Public' : 'Private';
      setReadingV2MasterModalState((current) => ({
        ...(isDraftPublish
          ? {
            open: false,
          }
          : current),
        mode: 'published',
        master: {
          ...current.master,
          ...publishedMaster,
        },
      }));
      await refreshTests();
      if (isDraftPublish) {
        void refreshDrafts();
        showMyContent();
        clearSelection();
        toast.success(
          `Published "${publishedTitle}". It is now visible in My Content.`,
        );
      } else {
        toast.success(
          `Published changes to "${publishedTitle}". Visibility is now ${visibilityLabel}.`,
        );
      }
      trackAction('reading_v2_master_publish_completed', {
        source: 'teacher_lobby_master_modal',
        materialId: result.composition.testMaterialId,
        compositionId: result.composition.compositionId,
        publishedVersionId: result.composition.publishedVersionId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to publish Reading V2 master edit.';
      console.error('Failed to publish Reading V2 master edit:', error);
      toast.error(message);
      trackAction('reading_v2_master_publish_failed', {
        source: 'teacher_lobby_master_modal',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [
    refreshDrafts,
    refreshTests,
    showMyContent,
    clearSelection,
    trackAction,
    teacherId,
  ]);

  const isCreatingReadingPassageFullTest = readingPassageFullTestCreateState.status === 'creating';
  const readingPassageFullTestCreateError =
    readingPassageFullTestCreateState.status === 'failed'
      ? readingPassageFullTestCreateState.message
      : null;
  const readingPassageFullTestCreateLabel =
    readingPassageFullTestCreateState.status === 'creating'
      ? 'Creating full test...'
      : readingPassageFullTestCreateState.status === 'failed'
        ? 'Retry create full test'
        : 'Create full test from selected';

  const handleCreateFullTestFromSelectedReadingPassages = useCallback(async (selectedReadingPassages) => {
    if (isCreatingReadingPassageFullTest || !teacherId || selectedReadingPassages.length === 0) {
      return;
    }

    const passageIds = selectedReadingPassages.map((passage) => getReadingPassageId(passage));
    setReadingPassageFullTestCreateState({ status: 'creating', message: null });
    trackAction('createReadingFullTestFromSelectedPassages', {
      passageIds,
      source: 'teacher_materials_reading_passage_selection_toolbar',
    });

    try {
      const result = await createReadingV2TeacherSelectedPassageDraft({
        teacherId,
        passages: selectedReadingPassages,
        repository: readingMaterialsRepository,
        metadata: readingV2ExistingPassageDraftMetadata
          ? {
            title: readingV2ExistingPassageDraftMetadata.title || undefined,
            durationMinutes: readingV2ExistingPassageDraftMetadata.durationMinutes,
            visibility: 'private',
          }
          : undefined,
      });

      trackAction('teacher_materials_reading_full_test_composition_created', {
        compositionId: result.draft.compositionId,
        materialId: result.draft.testMaterialId,
        passageCount: selectedReadingPassages.length,
        source: 'teacher_materials_reading_passage_selection_toolbar',
        mode: 'draft',
      });
      logTeacherMaterialsDiagnostic('reading_passage_full_test_composition_created', {
        compositionId: result.draft.compositionId,
        materialId: result.draft.testMaterialId,
        passageCount: selectedReadingPassages.length,
        questionCount: result.draft.questionCount,
        mode: 'draft',
      });
      setReadingPassageFullTestCreateState({ status: 'idle', message: null });
      clearSelection();
      setReadingV2ExistingPassageDraftMetadata(null);
      setReadingV2MasterModalState({
        open: true,
        mode: 'draft',
        master: result.draft,
      });
      toast.success(`Created a Reading full-test draft from ${selectedReadingPassages.length} passages.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to create Reading full test.';
      console.error('Failed to create Reading full-test composition:', error);
      setReadingPassageFullTestCreateState({
        status: 'failed',
        message,
      });
      toast.error(message);
      logTeacherMaterialsDiagnostic('reading_passage_full_test_composition_failed', {
        passageCount: selectedReadingPassages.length,
        message,
      });
    }
  }, [
    clearSelection,
    isCreatingReadingPassageFullTest,
    readingV2ExistingPassageDraftMetadata,
    trackAction,
    teacherId,
  ]);

  const passageActions = useReadingMasterPassageActions({
    master: readingV2MasterModalState.master, teacherId, role, navigateTo, trackAction,
    restoreLinkedPassage, setReadingPassageRows,
  });

  const overlay = (
    <MaterialsReadingMasterEditor
      editor={readingV2MasterModalState}
      teacherId={teacherId || ''}
      replacementPassages={readingPassageRows}
      onClose={handleCloseReadingV2MasterModal}
      onOpenPassageStudio={passageActions.handleOpenReadingV2PassageStudio}
      onClonePassage={passageActions.handleCloneReadingV2MasterPassage}
      onRepairWithExisting={passageActions.handleRepairReadingV2WithExisting}
      onRemoveBrokenRef={passageActions.handleRemoveReadingV2BrokenRef}
      onRemakeBrokenRef={passageActions.handleRemakeReadingV2BrokenRef}
      onRestoreBrokenSource={passageActions.handleRestoreReadingV2BrokenSource}
      onSaveDraft={handleSaveReadingV2MasterDraft}
      onPublish={handlePublishReadingV2MasterEdit}
    />
  );

  return {
    openPublishedMaster,
    resumeDraft: handleResumeReadingV2CompositionDraft,
    startFromPassageLibrary: handleStartReadingV2ExistingPassages,
    createFromPassages: handleCreateFullTestFromSelectedReadingPassages,
    cloneLibraryPassage: passageActions.handleCloneReadingV2LibraryPassage,
    createStatus: {
      busy: isCreatingReadingPassageFullTest,
      error: readingPassageFullTestCreateError,
      label: readingPassageFullTestCreateLabel,
    },
    overlay,
  };
}

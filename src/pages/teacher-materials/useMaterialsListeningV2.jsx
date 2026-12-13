import React, { useCallback, useState } from 'react';
import { isListeningV2Item } from '../../components/modern/materialListAdapter';
import { toast } from '../../components/modern';
import { ListeningV2PreviewOverlay } from '../../components/listening-v2/studio/ListeningV2PreviewOverlay';
import { useListeningV2MasterModal } from '../../components/listening-v2/master/useListeningV2MasterModal';
import { MaterialsListeningMasterEditor } from './MaterialsMasterEditors';

function isPublishedMaster(material) {
  return material.materialKind !== 'listening-v2-part' && (
    material.state === 'published'
    || material.status === 'published'
    || material.isPublished === true
    || Boolean(material.listeningV2VersionId || material.sourceSnapshotVersionId || material.latestVersionId)
  );
}

export function useMaterialsListeningV2({ teacherId, isPublicLibrary, navigateTo, trackAction, refreshTests, showMyContent }) {
  const [previewTarget, setPreviewTarget] = useState(null);
  const editor = useListeningV2MasterModal({
    ownerId: teacherId || '',
    refreshTests,
    onPublishedDraft: showMyContent,
    trackAction,
  });
  const openMaster = editor.openListeningV2MasterModal;
  const openMasterDraft = useCallback((testId) => openMaster(testId, 'draft'), [openMaster]);

  const previewTest = useCallback((test) => {
    const testId = test?.testId || test?.id;
    const versionId = test?.listeningV2VersionId || test?.sourceSnapshotVersionId || test?.latestVersionId;
    if (!testId || !versionId) {
      toast.error('Preview is unavailable for this Listening V2 test.');
      return;
    }
    trackAction('teacher_lobby_listening_v2_preview', {
      testId,
      versionId,
      source: isPublicLibrary ? 'public_library' : 'my_content',
    });
    setPreviewTarget({ testId, versionId, title: test.title || test.metadata?.title || 'Listening V2 Test' });
  }, [isPublicLibrary, trackAction]);

  const editTest = useCallback((test, redirect) => {
    if (!isListeningV2Item(test)) return false;
    if (!teacherId || test.ownerId !== teacherId || isPublicLibrary) {
      previewTest(test);
      return true;
    }
    const testId = test.testId || test.id;
    if (!testId) {
      toast.error('This Listening V2 test could not be identified.');
    } else if (isPublishedMaster(test)) {
      openMaster(testId, 'published', {
        title: test.title || test.metadata?.title,
        durationMinutes: test.duration ?? test.durationMinutes,
        visibility: test.visibility === 'public' || test.isPublic ? 'public' : 'private',
      });
    } else {
      trackAction('editTest', { source: 'teacher_lobby_test_card', skill: 'listening-v2', testId });
      redirect('TEACHER_LISTENING_V2_REVISE', { testId });
    }
    return true;
  }, [isPublicLibrary, openMaster, previewTest, teacherId, trackAction]);

  const resumeDraft = useCallback((draft) => {
    trackAction('resumeListeningV2Draft', { materialId: draft.id });
    if (draft.listeningV2Collection) {
      openMasterDraft(draft.id);
      return;
    }
    navigateTo('TEACHER_LISTENING_V2_DRAFT', { testId: draft.id }, {
      reason: 'teacher_lobby_resume_listening_v2_draft',
      state: { listeningV2StudioKind: 'scratch' },
    });
  }, [navigateTo, openMasterDraft, trackAction]);

  return {
    editTest, openMaster, openMasterDraft, previewTest, resumeDraft,
    masterOverlay: <MaterialsListeningMasterEditor editor={editor} teacherId={teacherId || ''} trackAction={trackAction} />,
    previewOverlay: (
      <ListeningV2PreviewOverlay
        open={Boolean(previewTarget)}
        publishedTarget={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    ),
  };
}

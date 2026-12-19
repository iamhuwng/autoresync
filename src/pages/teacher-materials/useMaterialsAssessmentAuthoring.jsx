import React, { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { toast } from '../../components/modern';
import { isReadingV2Payload } from '../../config/readingV2FeatureFlags';
import { loadListeningTestForEditing } from '../../features/assessment/listening/authoring/listeningTestEditing';
import { getTestFromFirebase } from '../../services/testStorage';
import { getThcsTestFromFirebase } from '../../services/thcsTestStorage';
import { MaterialsAssessmentEditors, useMaterialsWritingDraftEditor } from './MaterialsAuthoringOverlays';
import { isPublishedReadingV2MasterMaterial } from './readingMasterRecord';
import { useMaterialsListeningV2 } from './useMaterialsListeningV2';

const TEST_CARD = 'teacher_lobby_test_card';
const DRAFT_CARD = 'teacher_lobby_draft_card';

const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const isMaterialKey = (value) => typeof value === 'string' && /^[\p{L}\p{N}_-]+$/u.test(value);

async function loadThcsEditorTest(testId) {
  const result = await getThcsTestFromFirebase(testId);
  if (!result.success || !result.data) throw new Error(result.error || 'Could not load the test.');
  if (!Array.isArray(result.data.sections) || !result.data.sections.length || !result.data.sections.every(isRecord)) {
    throw new Error('This test has no editable sections in its stored record.');
  }
  return result.data;
}

async function loadIeltsEditorTest(testId, canonicalTest) {
  // A catalog row only has counts and metadata. The editor requires stored questions.
  const result = canonicalTest ? { success: true, data: canonicalTest } : await getTestFromFirebase(testId);
  if (!result.success || !result.data) {
    throw new Error('The stored test could not be loaded. Restore or republish the test before editing.');
  }
  if (!Array.isArray(result.data.questions) || !result.data.questions.every(isRecord)) {
    throw new Error('The stored test has no editable questions. Restore or republish the test before editing.');
  }
  return loadListeningTestForEditing(result.data);
}

async function loadWritingDraft(test, teacherId) {
  const { ensureWritingEditableDraft, getWritingDraft } = await import('../../services/writingTestService');
  const result = await ensureWritingEditableDraft(test, teacherId);
  if (!result.success || !result.draftId) throw new Error(result.error || 'Failed to prepare writing draft');
  const draft = await getWritingDraft(result.draftId);
  if (!draft.success || !draft.data) throw new Error(draft.error || 'Failed to load writing draft');
  return draft.data;
}

async function loadProfileEditTarget(materialId, teacherId, role) {
  if (!isMaterialKey(materialId)) throw new Error('The material could not be identified.');
  const result = await getTestFromFirebase(materialId);
  if (!result.success || !isRecord(result.data)) {
    throw new Error(result.error || 'The material could not be loaded for editing.');
  }

  const test = result.data;
  if (test.id && test.id !== materialId) throw new Error('The stored material does not match the requested test.');
  if (test.ownerId !== teacherId && test.createdBy !== teacherId && role !== 'super_admin') {
    throw new Error('You do not have permission to edit this material.');
  }

  // The canonical IELTS record uses type. Dispatch uses the material family field.
  return { ...test, id: materialId, testType: test.testType || test.type };
}

function useMaterialsEditIntents({ teacherId, role, navigateTo, editTest, openListeningMaster }) {
  const { key, state } = useLocation();
  const materialId = state?.editMaterialId;
  const masterId = state?.editListeningV2MasterId;
  const masterMode = state?.editListeningV2MasterMode === 'draft' ? 'draft' : 'published';
  const dispatchEdit = useEffectEvent((test, redirect) => editTest(test, { canonicalTest: test, redirect }));
  const dispatchMaster = useEffectEvent((id, mode) => openListeningMaster(id, mode));

  useEffect(() => {
    if ((!materialId && !masterId) || !teacherId) return;
    let cancelled = false;
    const replaceIntent = (reason) => navigateTo('TEACHER_MATERIALS', {}, { force: true, replace: true, reason });

    // Defer dispatch until this route entry survives the initial effect setup.
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      if (!materialId) {
        if (isMaterialKey(masterId)) {
          dispatchMaster(masterId, masterMode);
        } else {
          toast.error('The Listening V2 master could not be identified.');
        }
        replaceIntent('listening_v2_master_edit_handoff_consumed');
        return;
      }

      try {
        const test = await loadProfileEditTarget(materialId, teacherId, role);
        if (cancelled) return;

        let redirected = false;
        const redirect = (route, params, options) => {
          redirected = navigateTo(route, params, { ...options, force: true, replace: true })?.success === true;
        };
        await dispatchEdit(test, redirect);
        if (!cancelled && !redirected) replaceIntent('teacher_material_profile_edit_handoff_consumed');
      } catch (error) {
        if (cancelled) return;
        console.error('[TeacherLobby] Failed to open handed-off material:', error);
        toast.error(error instanceof Error ? error.message : 'Could not open this material for editing.');
        replaceIntent('teacher_material_profile_edit_handoff_consumed');
      }
    });

    return () => { cancelled = true; };
  }, [key, masterId, masterMode, materialId, navigateTo, role, teacherId]);
}

export function useMaterialsAssessmentAuthoring({
  teacherId, role, isPublicLibrary, navigateTo, trackAction, refreshDrafts, refreshTests, showMyContent,
  openPublishedReadingMaster, resumeReadingDraft, startFromPassageLibrary,
}) {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const pipeline = searchParams.get('readingV2AutoPipeline');
  const readingV2AutoPipelineLane = (import.meta.env.DEV || import.meta.env.MODE === 'test') && pipeline === 'v4-full-doc'
    ? pipeline
    : undefined;
  const [creationOpen, setCreationOpen] = useState(false);
  const lastConsumedCreateModalKeyRef = useRef(null);

  useEffect(() => {
    if (
      location.state?.openCreateModal !== true
      || lastConsumedCreateModalKeyRef.current === location.key
    ) {
      return;
    }
    lastConsumedCreateModalKeyRef.current = location.key;
    setCreationOpen(true);
    const { openCreateModal: _consumed, ...restState } =
      location.state && typeof location.state === 'object' ? location.state : {};
    navigateTo('TEACHER_MATERIALS', {}, {
      force: true,
      replace: true,
      search: location.search,
      state: Object.keys(restState).length > 0 ? restState : null,
      reason: 'teacher_create_test_modal_handoff_consumed',
    });
  }, [location.key, location.search, location.state, navigateTo]);
  const [editor, setEditor] = useState(null);
  const { openWritingDraftEditor, overlay: writingOverlay } = useMaterialsWritingDraftEditor({
    refreshDrafts, refreshTests, trackAction,
  });
  const {
    editTest: editListeningV2, openMaster: openListeningMaster, openMasterDraft, previewTest,
    resumeDraft: resumeListeningV2Draft, masterOverlay, previewOverlay,
  } = useMaterialsListeningV2({ teacherId, isPublicLibrary, navigateTo, trackAction, refreshTests, showMyContent });

  const editTest = useCallback(async (test, { canonicalTest, redirect = navigateTo } = {}) => {
    if (editListeningV2(test, redirect)) return;
    const readingMaterialId = isReadingV2Payload(test) ? test?.materialId || test?.id : null;
    if (readingMaterialId) {
      if (isPublishedReadingV2MasterMaterial(test)) {
        openPublishedReadingMaster(test);
      } else {
        trackAction('editTest', { source: TEST_CARD, skill: 'reading-v2', testId: readingMaterialId });
        redirect('TEACHER_READING_V2_REVISE', { materialId: readingMaterialId }, {
          reason: 'teacher_lobby_edit_reading_v2_material',
        });
      }
      return;
    }

    const skill = String(test?.skill || '').toLowerCase();
    const testId = test?.id;
    const isThcs = test?.testType === 'THCS-THPT';
    const isIelts = test?.testType === 'IELTS';
    if (!isThcs && (!isIelts || (skill !== 'listening' && skill !== 'writing'))) {
      trackAction('editTest', { source: TEST_CARD, skill: skill || null, testId: testId || null, outcome: 'retired_material_blocked' });
      toast.warning('This Reading material uses the retired editor. Open it from Reading V2.');
      return;
    }

    try {
      if (isIelts && skill === 'writing') {
        if (!teacherId) throw new Error('You must be signed in to edit this writing test.');
        const draft = await loadWritingDraft(test, teacherId);
        openWritingDraftEditor(draft, TEST_CARD);
        return;
      }

      trackAction('editTest', { source: TEST_CARD, skill: isThcs ? 'thcs' : skill, testId });
      const loaded = isThcs ? await loadThcsEditorTest(testId) : await loadIeltsEditorTest(testId, canonicalTest);
      setEditor({ kind: isThcs ? 'thcs' : 'ielts', test: loaded });
    } catch (error) {
      console.error('[TeacherLobby] Failed to open assessment editor:', error);
      toast.error(error instanceof Error ? error.message : 'Could not load this test for editing.');
    }
  }, [editListeningV2, navigateTo, openPublishedReadingMaster, openWritingDraftEditor, teacherId, trackAction]);

  useMaterialsEditIntents({ teacherId, role, navigateTo, editTest, openListeningMaster });

  const resumeDraft = (draft) => {
    switch (draft.draftKind) {
      case 'listening':
        trackAction('editTest', { source: DRAFT_CARD, draftId: draft.id, draftKind: 'listening', skill: 'Listening' });
        navigateTo('CREATE_TEST', {}, {
          search: new URLSearchParams({ skill: 'Listening', draft: draft.id }).toString(),
          reason: 'teacher_lobby_resume_listening_draft',
        });
        break;
      case 'writing':
        openWritingDraftEditor(draft, DRAFT_CARD);
        break;
      case 'listening-v2':
        resumeListeningV2Draft(draft);
        break;
      case 'reading-v2-composition':
        void resumeReadingDraft(draft);
        break;
      default:
        navigateTo('TEACHER_THCS_EDIT', { draftId: draft.id }, { reason: 'teacher_lobby_resume_thcs_draft' });
    }
  };

  const clonePublicThcsTest = async (test) => {
    try {
      const { cloneFromPublicTest } = await import('../../services/thcsDraftService');
      const result = await cloneFromPublicTest(test.id, teacherId);
      if (!result.success || !result.data) throw new Error(result.error || 'Unknown error');
      navigateTo('TEACHER_THCS_EDIT', { draftId: result.data.draftId }, { reason: 'teacher_lobby_clone_public_test' });
    } catch (error) {
      console.error('Clone failed:', error);
      toast.error(error instanceof Error ? `Failed to clone test: ${error.message}` : 'Failed to clone test. Please try again.');
    }
  };

  const openCreation = () => {
    trackAction('createTest', { source: 'teacher_lobby' });
    setCreationOpen(true);
  };

  return {
    editTest, previewTest, openMasterDraft, resumeDraft, clonePublicThcsTest, openCreation,
    editorOverlay: (
      <MaterialsAssessmentEditors
        editor={editor}
        creationOpen={creationOpen}
        onCloseEditor={() => setEditor(null)}
        onCloseCreation={() => setCreationOpen(false)}
        onCreationAction={trackAction}
        onCreateFromPassages={startFromPassageLibrary}
        readingV2AutoPipelineLane={readingV2AutoPipelineLane}
      />
    ),
    masterOverlay, writingOverlay, previewOverlay,
  };
}

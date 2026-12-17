// TeacherLobbyPage composition layer (PRD-0033 refactor)
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { endBefore, get, limitToLast, orderByChild, query as dbQuery, ref, remove, set, update as updateDb } from 'firebase/database';
import { useLocation, useParams } from 'react-router-dom';
import { useNavigation } from '../hooks/useNavigation';
import { useAuth } from '../hooks/useAuth';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
  getTeacherMaterialsCapabilities,
  isReadingV2Payload,
} from '../config/readingV2FeatureFlags';
import { logTeacherMaterialsDiagnostic } from '../utils/teacherMaterialsDiagnostics';
import { toast } from '../components/modern';
import { TeacherConfirmDialog, TeacherWorkspaceShell, readTeacherOriginState } from '../components/teacher-ui';
import { createMaterialBooksRepository } from '../services/materialCatalog/materialBooks.service';
import { database } from '../services/firebase';
import { shouldShowReadingV2TeacherLobbyItem } from '../services/reading-v2/readingV2TeacherLobbyIntegration.service';

// Extracted hooks
import { useTeacherTests } from '../hooks/test/useTeacherTests';
import { useTeacherDrafts } from '../hooks/thcs/useTeacherDrafts';
import { useTestFilters } from '../hooks/test/useTestFilters';
import { useTeacherBooks, useTeacherReadingPassages } from '../hooks/test/useTeacherMaterialLibraries';
import { getBookSelectionId, getDraftSelectionId, getReadingPassageId, getTestSelectionId, useMaterialSelection } from '../hooks/test/useMaterialSelection';

// Extracted components
import ContentTabs, { getMaterialsPanelId, getMaterialsTabId } from '../components/modern/ContentTabs';
import SearchFilterBar from '../components/modern/SearchFilterBar';
import TestTypeBlockModule from '../components/modern/TestTypeBlockModule';
import MaterialPagination from '../components/modern/MaterialPagination';
import MaterialSelectionToolbar from '../components/modern/MaterialSelectionToolbar';
import { buildTestMaterialListRow, isListeningV2Item, toReadingPassageRowModel } from '../components/modern/materialListAdapter';
import ListeningPartsPanel from '../components/listening-v2/materials/ListeningPartsPanel';
import { ListeningV2MasterArchiveModal } from '../components/listening-v2/materials/ListeningV2MasterArchiveModal';
import { useTeacherBookWorkflow } from '../components/books/useTeacherBookWorkflow';
import '../styles/teacher-workspace.css';
import { useMaterialsHomework } from './teacher-materials/useMaterialsHomework';
import {
  buildMaterialsBulkSelection, canEditAssessment, canSelectAssessment, canSelectBook, isAssessmentOwner,
} from './teacher-materials/materialsBulkSelection';
import { useMaterialsPassageLifecycle } from './teacher-materials/useMaterialsPassageLifecycle';
import MaterialsDraftsPanel from './teacher-materials/MaterialsDraftsPanel';
import {
  MaterialsAssessmentsPanel,
  MaterialsBooksPanel,
  MaterialsReadingPassagesPanel,
} from './teacher-materials/MaterialsCollectionPanels';
import { isPublishedReadingV2MasterMaterial, isReadingV2MasterMaterial } from './teacher-materials/readingMasterRecord';
import { readingMaterialsRepository } from './teacher-materials/readingMaterialsRepository';
import { useMaterialsReadingMasterAuthoring } from './teacher-materials/useMaterialsReadingMasterAuthoring';
import { useMaterialsReadingMasterRemoval } from './teacher-materials/useMaterialsReadingMasterRemoval';
import { useMaterialsAssessmentAuthoring } from './teacher-materials/useMaterialsAssessmentAuthoring';
import { useMaterialsSessions } from './teacher-materials/useMaterialsSessions';
import { matchesActiveTestType, useMaterialsTestTypes } from './teacher-materials/useMaterialsTestTypes';
import { useMaterialsBrowsing } from './teacher-materials/useMaterialsBrowsing';
import './TeacherLobbyPage.css';

const BOOK_EDITOR_DISABLED_NOTICE = 'book-editor-disabled';
const resolveRequestedMaterialsTab = (rawTab, capabilities) => {
  if (rawTab === 'my' || rawTab === 'public' || rawTab === 'drafts') {
    return rawTab;
  }
  if (rawTab === 'reading-passage' && capabilities?.canUseReadingPassageLibrary) {
    return rawTab;
  }
  if (rawTab === 'listening-part' && capabilities?.canUseListeningParts) {
    return rawTab;
  }
  if (rawTab === 'book' && capabilities?.canUseMaterialBooks) {
    return rawTab;
  }
  return null;
};
const READING_PASSAGE_SCOPES = [
  { value: 'private', label: 'Private' },
  { value: 'public', label: 'Public' },
  { value: 'archived', label: 'Archive' },
];

const normalizeSearchValue = (value) => String(value || '').trim().toLowerCase();

const draftMatchesSearchTerm = (draft, searchTerm) => {
  const query = normalizeSearchValue(searchTerm);

  if (!query) {
    return true;
  }

  const metadata = draft?.metadata || {};
  const searchableText = [
    metadata.title,
    metadata.description,
    metadata.gradeLevel,
    metadata.examType,
    metadata.format,
    metadata.duration,
    draft?.title,
    draft?.testType,
    draft?.skill,
    draft?.status,
    draft?.draftKind,
    draft?.draftKind === 'listening' || draft?.draftKind === 'listening-v2' ? 'ielts listening audio' : '',
    draft?.draftKind === 'reading-v2-composition' ? 'ielts reading passage master composition' : '',
    draft?.draftKind === 'listening' ? (draft?.isPublic ? 'public' : 'private') : '',
    draft?.draftKind === 'reading-v2-composition' ? (draft?.visibility || 'private') : '',
    draft?.displayMode,
  ]
    .filter(Boolean)
    .map(normalizeSearchValue)
    .join(' ');

  return searchableText.includes(query);
};

const TeacherLobbyPage = () => {
  const { navigateTo } = useNavigation('teacher');
  const { sessionCode } = useParams();
  const location = useLocation();
  const { user, profile, logout } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
  const teacherMaterialsCapabilities = useMemo(() => getTeacherMaterialsCapabilities(), []);
  const teacherMaterialsNotice = location.state?.teacherMaterialsNotice === BOOK_EDITOR_DISABLED_NOTICE
    ? 'Book editing is disabled for this rollout.'
    : null;
  const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);
  const classReturnOrigin = useMemo(() => {
    if (originState) return originState;
    if (typeof location.state?.originRoute === 'string') {
      return {
        originRoute: location.state.originRoute,
        originParams: location.state.originParams,
        originLabel: typeof location.state.originLabel === 'string' ? location.state.originLabel : 'class',
      };
    }
    return null;
  }, [location.state, originState]);
  const preselectedClassId = typeof location.state?.preselectedClassId === 'string' && location.state.preselectedClassId.trim()
    ? location.state.preselectedClassId.trim()
    : null;
  const preselectedClassName = typeof location.state?.preselectedClassName === 'string' && location.state.preselectedClassName.trim()
    ? location.state.preselectedClassName.trim()
    : null;
  const preselectedClassCode = typeof location.state?.preselectedClassCode === 'string' && location.state.preselectedClassCode.trim()
    ? location.state.preselectedClassCode.trim()
    : null;

  // ---------- Local UI State ----------
  const [contentFilter, setContentFilter] = useState(
    () => resolveRequestedMaterialsTab(location.state?.tab, teacherMaterialsCapabilities) || 'my',
  ); // 'my' | 'public' | 'drafts' | 'reading-passage' | 'listening-part' | 'book'
  const lastConsumedLocationKeyRef = useRef(location.key);
  useEffect(() => {
    if (lastConsumedLocationKeyRef.current === location.key) {
      return;
    }
    lastConsumedLocationKeyRef.current = location.key;
    const requestedTab = resolveRequestedMaterialsTab(location.state?.tab, teacherMaterialsCapabilities);
    if (requestedTab) {
      setContentFilter(requestedTab);
    }
  }, [location.key, location.state?.tab, teacherMaterialsCapabilities]);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTestTypeId, setActiveTestTypeId] = useState(null);
  const testTypeFilter = activeTestTypeId || 'all';
  const [listeningPartsExtended, setListeningPartsExtended] = useState({ hasLoadedMore: false, loadingMore: false });
  const collapseListeningPartsRef = useRef(() => {});
  const handleListeningPartsExtendedStateChange = useCallback(({ hasLoadedMore, loadingMore, collapseToFirstPage }) => {
    collapseListeningPartsRef.current = collapseToFirstPage;
    setListeningPartsExtended((current) => (
      current.hasLoadedMore === hasLoadedMore && current.loadingMore === loadingMore
        ? current
        : { hasLoadedMore, loadingMore }
    ));
  }, []);
  const [skillFilter, setSkillFilter] = useState('all');
  const [visibilityFilter, setVisibilityFilter] = useState('all');
  const testTypes = useMaterialsTestTypes({
    teacherId: user?.uid,
    role: profile?.role,
    liveConfigEnabled: teacherMaterialsCapabilities.canUseTestTypeBlocks,
    trackAction,
  });
  const { testTypeConfigs, pinnedTestTypeIds } = testTypes;
  const [listeningV2ArchiveTarget, setListeningV2ArchiveTarget] = useState(null);
  const [pendingConfirm, setPendingConfirm] = useState(null);
  const pendingConfirmResolveRef = useRef(null);
  const requestConfirmation = useCallback(({ title, message, confirmLabel = 'Confirm', tone = 'danger' }) => (
    new Promise((resolve) => {
      if (pendingConfirmResolveRef.current) {
        pendingConfirmResolveRef.current(false);
      }
      pendingConfirmResolveRef.current = resolve;
      setPendingConfirm({ title, message, confirmLabel, tone });
    })
  ), []);
  const resolveConfirmation = useCallback((accepted) => {
    const resolve = pendingConfirmResolveRef.current;
    pendingConfirmResolveRef.current = null;
    setPendingConfirm(null);
    if (resolve) resolve(accepted);
  }, []);
  useEffect(() => () => {
    if (pendingConfirmResolveRef.current) {
      pendingConfirmResolveRef.current(false);
      pendingConfirmResolveRef.current = null;
    }
  }, []);
  const [thcsGradeFilter, setThcsGradeFilter] = useState('all');
  const [thcsExamTypeFilter, setThcsExamTypeFilter] = useState('all');
  const [draftKindFilter, setDraftKindFilter] = useState('all');

  // ---------- Hooks ----------
  const shouldLoadTeacherTests = contentFilter === 'my' || contentFilter === 'public';
  const {
    tests,
    loading: contentLoading,
    error: contentError,
    loadedScope,
    hasMore: testsHasMore,
    hasLoadedMore: testsHasLoadedMore,
    loadingMore: testsLoadingMore,
    loadMore: loadMoreTests,
    collapseToFirstPage: collapseTestsToFirstPage,
    deleteTest,
    removeConfirmed: removeConfirmedTests,
    refresh: refreshTests,
  } = useTeacherTests({
    enabled: shouldLoadTeacherTests,
    ownerId: user?.uid,
    userRole: profile?.role,
    contentFilter,
    testTypeId: activeTestTypeId,
  });
  const {
    drafts,
    loading: draftsLoading,
    error: draftsError,
    partialError: draftsPartialError,
    deleteDraft,
    refreshDrafts,
    hasMore: draftsHasMore,
    hasLoadedMore: draftsHasLoadedMore,
    loadingMore: draftsLoadingMore,
    loadMore: loadMoreDrafts,
    collapseToFirstPage: collapseDraftsToFirstPage,
  } = useTeacherDrafts({
    userId: user?.uid || '',
    enabled: contentFilter === 'drafts',
  });

  const { filteredTests } = useTestFilters(tests, {
    userId: user?.uid || '',
    userRole: profile?.role || '',
    contentFilter,
    searchTerm,
    testTypeFilter,
    thcsGradeFilter,
    thcsExamTypeFilter,
    skillFilter,
    visibilityFilter: contentFilter === 'my' ? visibilityFilter : 'all',
  });
  const visibleTests = useMemo(() => (
    filteredTests
      .filter((test) => shouldShowReadingV2TeacherLobbyItem(test))
      .filter((test) => {
        if (!activeTestTypeId) {
          return true;
        }

        return matchesActiveTestType(test, activeTestTypeId, testTypeConfigs);
      })
  ), [activeTestTypeId, filteredTests, testTypeConfigs]);
  const visibleDrafts = useMemo(() => (
    drafts
      .filter((draft) => draft?.draftKind === 'reading-v2-composition' || !isReadingV2Payload(draft))
      .filter((draft) => (
        draftKindFilter === 'all'
        || draft?.draftKind === draftKindFilter
        || (draftKindFilter === 'listening' && draft?.draftKind === 'listening-v2')
      ))
      .filter((draft) => draftMatchesSearchTerm(draft, searchTerm))
  ), [draftKindFilter, drafts, searchTerm]);
  const visibleReadingV2Count = useMemo(() => (
    visibleTests.filter((test) => test?.deliveryEngine === 'reading-v2').length
  ), [visibleTests]);
  const testTypeSummariesByTestTypeId = useMemo(() => {
    const summaries = {};
    visibleTests.forEach((test) => {
      const rawIds = Array.isArray(test?.testTypeIds) && test.testTypeIds.length
        ? test.testTypeIds
        : [test?.primaryTestTypeId || test?.testTypeId || (test?.testType === 'THCS-THPT' ? 'thcs' : test?.testType)];
      const seen = new Set();
      rawIds.filter(Boolean).forEach((id) => {
        const key = String(id).trim().toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        summaries[key] = { materialCount: (summaries[key]?.materialCount || 0) + 1 };
      });
    });
    return summaries;
  }, [visibleTests]);
  const activeTestScope = contentFilter === 'public'
    ? 'public'
    : 'owned';
  const shouldLogTestGridRender = contentFilter === 'my' || contentFilter === 'public';
  const materialBooksRepository = useMemo(() => createMaterialBooksRepository({
    readPage: async (path, limit, cursor) => {
      const snapshot = await get(dbQuery(ref(database, path), orderByChild('updatedAt'),
        ...(cursor ? [endBefore(cursor.updatedAt, cursor.materialId)] : []), limitToLast(limit)));
      return snapshot.exists() ? snapshot.val() : null;
    },
    read: async (path) => {
      const snapshot = await get(ref(database, path));
      return snapshot.val();
    },
    write: async (path, value) => {
      await set(ref(database, path), value);
    },
    remove: async (path) => {
      await remove(ref(database, path));
    },
    update: async (payload) => {
      await updateDb(ref(database), payload);
    },
  }), []);
  const {
    readingPassageScope, readingPassageRows, readingPassageLoading, readingPassageError,
    readingHasMore, readingHasLoadedMore, readingLoadingMore, readingQueryKey,
    setReadingPassageScope, setReadingPassageRows,
    loadMoreReading, collapseReadingToFirstPage, refreshReadingPassages,
  } = useTeacherReadingPassages({
    ownerId: user?.uid, active: contentFilter === 'reading-passage',
    enabled: teacherMaterialsCapabilities.canUseReadingPassageLibrary, searchTerm, activeTestTypeId, testTypeConfigs,
  });
  const {
    bookScope, bookRows, bookLoading, bookError, bookHasMore, bookHasLoadedMore, bookLoadingMore, bookQueryKey,
    setBookScope, setBookRows, loadMoreBook, collapseBookToFirstPage, refreshBooks,
  } = useTeacherBooks({
    ownerId: user?.uid, active: contentFilter === 'book',
    enabled: teacherMaterialsCapabilities.canUseMaterialBooks, searchTerm, activeTestTypeId, testTypeConfigs,
    materialBooksRepository,
  });

  const activeHasLoadedMore = contentFilter === 'listening-part' ? listeningPartsExtended.hasLoadedMore
    : contentFilter === 'drafts' ? Boolean(draftsHasLoadedMore)
      : contentFilter === 'reading-passage' ? readingHasLoadedMore
        : contentFilter === 'book' ? bookHasLoadedMore : Boolean(testsHasLoadedMore);
  const activeLoadingMore = contentFilter === 'listening-part' ? listeningPartsExtended.loadingMore
    : contentFilter === 'drafts' ? Boolean(draftsLoadingMore)
      : contentFilter === 'reading-passage' ? readingLoadingMore
        : contentFilter === 'book' ? bookLoadingMore : Boolean(testsLoadingMore);
  const collapseActiveTabToFirstPage = useCallback(() => {
    if (contentFilter === 'listening-part') {
      collapseListeningPartsRef.current?.();
    } else if (contentFilter === 'drafts') {
      collapseDraftsToFirstPage?.();
    } else if (contentFilter === 'reading-passage') {
      collapseReadingToFirstPage();
    } else if (contentFilter === 'book') {
      collapseBookToFirstPage();
    } else {
      collapseTestsToFirstPage?.();
    }
  }, [
    collapseBookToFirstPage,
    collapseDraftsToFirstPage,
    collapseReadingToFirstPage,
    collapseTestsToFirstPage,
    contentFilter,
  ]);
  const { extendedBrowsing, workspaceViewport, resultsViewport, getMaterialsScrollRoot, enterExtendedBrowsing } =
    useMaterialsBrowsing({
      contentFilter,
      activeTestTypeId,
      hasLoadedMore: activeHasLoadedMore,
      loadingMore: activeLoadingMore,
      onCollapseToFirstPage: collapseActiveTabToFirstPage,
      trackAction,
    });

  useEffect(() => {
    if (contentFilter === 'reading-passage' && !teacherMaterialsCapabilities.canUseReadingPassageLibrary) {
      setContentFilter('my');
      return;
    }

    if (contentFilter === 'book' && !teacherMaterialsCapabilities.canUseMaterialBooks) {
      setContentFilter('my');
      return;
    }

    if (contentFilter === 'listening-part' && !teacherMaterialsCapabilities.canUseListeningParts) {
      setContentFilter('my');
    }
  }, [
    contentFilter,
    teacherMaterialsCapabilities.canUseListeningParts,
    teacherMaterialsCapabilities.canUseMaterialBooks,
    teacherMaterialsCapabilities.canUseReadingPassageLibrary,
  ]);

  const { selectedMaterialIdSet, selectedActiveMaterials, setSelectedMaterialIds, toggleMaterial: handleToggleMaterialSelection } = useMaterialSelection({
    ownerId: user?.uid, collection: contentFilter, tests: visibleTests, drafts: visibleDrafts,
    passages: readingPassageRows, books: bookRows,
  });

  const bookWorkflow = useTeacherBookWorkflow({
    user, role: profile?.role, canOpenEditor: teacherMaterialsCapabilities.canUseMaterialBookEditor,
    testTypes: testTypeConfigs, repository: materialBooksRepository, setScope: setBookScope, refreshBooks,
    removeArchivedBooks: (ids) => {
      setBookRows((rows) => rows.filter((book) => !ids.has(getBookSelectionId(book))));
      setSelectedMaterialIds((selected) => selected.filter((id) => !ids.has(id)));
    },
    getReturnFocusTarget: () => resultsViewport.current,
    trackAction,
  });

  const clearMaterialSelection = useCallback(() => setSelectedMaterialIds([]), [setSelectedMaterialIds]);
  const {
    assignAssessment: handleAssignHomework,
    assignReadingPassage: handleAssignReadingPassage,
    assignSelectedAssessments,
    assignSelectedPassages,
    assignUseAsIs,
    overlay: homeworkOverlay,
  } = useMaterialsHomework({
    clearSelection: clearMaterialSelection,
    trackAction,
  });

  const sessions = useMaterialsSessions({
    sessionCode,
    userId: user?.uid || '',
    userRole: profile?.role || '',
    tests,
    navigateTo,
    assignUseAsIs,
    defaultClassId: preselectedClassId,
    defaultClassName: preselectedClassName,
    defaultClassCode: preselectedClassCode,
    returnOrigin: classReturnOrigin,
  });

  const removeArchivedPassages = useCallback((ids) => {
    setReadingPassageRows((rows) => rows.filter((row) => !ids.has(getReadingPassageId(row))));
    setSelectedMaterialIds((selected) => selected.filter((id) => !ids.has(id)));
  }, [setReadingPassageRows, setSelectedMaterialIds]);
  const moveRestoredPassage = useCallback((materialId, visibility) => {
    setReadingPassageRows((rows) => rows.filter((row) => getReadingPassageId(row) !== materialId));
    setReadingPassageScope(visibility);
  }, [setReadingPassageRows, setReadingPassageScope]);
  const {
    archivePassage: handleArchiveReadingPassage,
    restorePassage: handleRestoreReadingPassage,
    restoreLinkedPassage,
    archiveSelectedPassages,
    archiveOverlay: passageArchiveOverlay,
    restoreOverlay: passageRestoreOverlay,
  } = useMaterialsPassageLifecycle({
    teacherId: user?.uid,
    repository: readingMaterialsRepository,
    onArchived: removeArchivedPassages,
    onRestored: moveRestoredPassage,
    trackAction,
  });

  const showPassageLibrary = useCallback(() => setContentFilter('reading-passage'), []);
  const showMyContent = useCallback(() => setContentFilter('my'), []);
  const {
    openPublishedMaster,
    resumeDraft: resumeReadingMasterDraft,
    startFromPassageLibrary,
    createFromPassages,
    cloneLibraryPassage,
    createStatus: readingMasterCreation,
    overlay: readingMasterEditorOverlay,
  } = useMaterialsReadingMasterAuthoring({
    teacherId: user?.uid, role: profile?.role, navigateTo, trackAction, refreshDrafts, refreshTests,
    passageLibraryActive: contentFilter === 'reading-passage',
    showPassageLibrary, showMyContent, clearSelection: clearMaterialSelection,
    readingPassageRows, setReadingPassageRows, restoreLinkedPassage,
  });
  const { reviewRemoval: reviewReadingMasterRemoval, overlay: readingMasterRemovalOverlay } = useMaterialsReadingMasterRemoval({
    teacherId: user?.uid, role: profile?.role, refreshTests, trackAction,
  });

  const assessmentAuthoring = useMaterialsAssessmentAuthoring({
    teacherId: user?.uid, role: profile?.role, isPublicLibrary: contentFilter === 'public',
    navigateTo, trackAction, refreshDrafts, refreshTests, showMyContent,
    openPublishedReadingMaster: openPublishedMaster, resumeReadingDraft: resumeReadingMasterDraft,
    startFromPassageLibrary,
  });

  const handleContentFilterChange = useCallback((nextTab) => {
    if (contentFilter === nextTab) return;
    trackAction('teacher_materials_tab_changed', { from: contentFilter, to: nextTab });
    setContentFilter(nextTab);
  }, [contentFilter, trackAction]);

  const handleActiveTestTypeChange = useCallback((nextTestTypeId) => {
    setActiveTestTypeId(nextTestTypeId);
    setSkillFilter('all');
    setThcsGradeFilter('all');
    setThcsExamTypeFilter('all');
    trackAction(
      nextTestTypeId
        ? 'teacher_materials_test_type_filter_selected'
        : 'teacher_materials_test_type_filter_cleared',
      {
        source: 'teacher_materials_test_type_block',
        testTypeId: nextTestTypeId,
      },
    );
  }, [trackAction]);

  useEffect(() => {
    if (!shouldLogTestGridRender || contentLoading || loadedScope !== activeTestScope) {
      return;
    }

    logTeacherMaterialsDiagnostic('grid_rendered', {
      tab: contentFilter,
      dataScope: loadedScope,
      viewMode: 'list',
      loadedCount: tests.length,
      filteredCount: filteredTests.length,
      visibleCount: visibleTests.length,
      visibleReadingV2Count,
      searchActive: searchTerm.trim().length > 0,
      testTypeFilter,
      thcsGradeFilter,
      thcsExamTypeFilter,
      activeTestTypeId,
    });
  }, [
    activeTestScope,
    activeTestTypeId,
    contentFilter,
    contentLoading,
    filteredTests.length,
    loadedScope,
    searchTerm,
    tests.length,
    testTypeFilter,
    thcsExamTypeFilter,
    thcsGradeFilter,
    visibleReadingV2Count,
    visibleTests.length,
    shouldLogTestGridRender,
  ]);

  // ---------- Handlers ----------
  const handleLogout = async () => {
    try {
      await logout();
      navigateTo('LOGIN', {}, { reason: 'teacher_logout', replace: true, userInitiated: true });
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const handleDeleteTest = useCallback(async (test, options = {}) => {
    const source = options.source || 'teacher_materials_test_card';
    const archive = isListeningV2Item(test);
    const verb = archive ? 'archive' : 'delete';
    const isThcs = test.testType === 'THCS-THPT';
    const isWritingTest = test?.testType === 'IELTS' && String(test?.skill || '').toLowerCase() === 'writing';
    const testTitle = isThcs || isWritingTest ? test.metadata?.title : test.title;
    try {
      if (isReadingV2MasterMaterial(test)) {
        await reviewReadingMasterRemoval(test, source);
        return 'reviewing-reading-v2-master';
      }

      if (archive) {
        const masterId = test?.testId || test?.id;
        trackAction('listening_v2_master_archive_opened', {
          materialId: masterId,
          source,
        });
        setListeningV2ArchiveTarget({
          masterId,
          masterTitle: testTitle || 'Untitled Listening Test',
        });
        return 'reviewing-listening-v2-master';
      }

      const confirmed = await requestConfirmation({
        title: archive ? 'Archive test' : 'Delete test',
        message: `Are you sure you want to ${verb} "${testTitle || 'this test'}"?`,
        confirmLabel: archive ? 'Archive' : 'Delete',
        tone: 'danger',
      });
      if (!confirmed) {
        return 'cancelled';
      }
      await deleteTest(test);
      toast.success(`Deleted "${testTitle || 'test'}".`);
      return 'deleted';
    } catch (error) {
      console.error(`Failed to ${verb} material:`, error);
      const message = error instanceof Error ? error.message : `Failed to ${verb} material.`;
      toast.error(message);
      return 'failed';
    }
  }, [deleteTest, requestConfirmation, reviewReadingMasterRemoval, trackAction]);

  const handleDeleteDraft = useCallback(async (draft) => {
    const draftTitle = draft.metadata?.title || draft?.title || 'Untitled Draft';
    const isListeningDraft = draft?.draftKind === 'listening';
    const confirmMessage = isListeningDraft
      ? `Discard Listening draft "${draftTitle}"?`
      : `Delete draft "${draftTitle}"? This cannot be undone.`;
    const confirmed = await requestConfirmation({
      title: isListeningDraft ? 'Discard Listening draft' : 'Delete draft',
      message: confirmMessage,
      confirmLabel: isListeningDraft ? 'Discard' : 'Delete',
      tone: 'danger',
    });
    if (!confirmed) return;
    trackAction(isListeningDraft ? 'discardListeningDraft' : 'deleteDraft', {
      draftId: draft.id,
      draftKind: draft.draftKind,
      source: 'teacher_lobby_draft_card',
    });
    if (await deleteDraft(draft)) {
      toast.success(
        isListeningDraft
          ? `Discarded Listening draft "${draftTitle}".`
          : `Deleted draft "${draftTitle}".`,
      );
    } else {
      toast.error(
        isListeningDraft
          ? 'Could not discard Listening draft. Refresh Drafts and try again.'
          : 'Could not delete draft. Refresh Drafts and try again.',
      );
    }
  }, [deleteDraft, requestConfirmation, trackAction]);

  const handleToggleTestSelection = useCallback((test) => {
    handleToggleMaterialSelection(getTestSelectionId(test));
  }, [handleToggleMaterialSelection]);

  const handleToggleDraftSelection = useCallback((draft) => {
    handleToggleMaterialSelection(getDraftSelectionId(draft));
  }, [handleToggleMaterialSelection]);

  const handleToggleBookSelection = useCallback((book) => {
    handleToggleMaterialSelection(getBookSelectionId(book));
  }, [handleToggleMaterialSelection]);

  const handleToggleReadingPassageSelection = useCallback((passage) => {
    handleToggleMaterialSelection(getReadingPassageId(passage));
  }, [getReadingPassageId, handleToggleMaterialSelection]);

  const handleOpenReadingPassage = useCallback((passage) => {
    const materialId = getReadingPassageId(passage);
    trackAction('openReadingPassage', { materialId, source: 'teacher_materials_reading_passage_row' });
    navigateTo(
      'TEACHER_READING_V2_REVISE',
      { materialId },
      { reason: 'teacher_materials_open_reading_passage' },
    );
  }, [getReadingPassageId, navigateTo, trackAction]);

  const handleEditReadingPassage = useCallback((passage) => {
    const materialId = getReadingPassageId(passage);
    trackAction('editReadingPassage', { materialId, source: 'teacher_materials_reading_passage_row' });
    navigateTo(
      'TEACHER_READING_V2_REVISE',
      { materialId },
      { reason: 'teacher_materials_edit_reading_passage' },
    );
  }, [getReadingPassageId, navigateTo, trackAction]);

  const handleReadingPassageScopeChange = useCallback((scope) => {
    setReadingPassageScope(scope);
    trackAction('changeReadingPassageScope', {
      scope,
      source: 'teacher_materials_reading_passage_tab',
    });
  }, [trackAction]);

  const { itemLabel: selectedItemLabel, actions: bulkSelectionActions } = buildMaterialsBulkSelection({
    collection: contentFilter, selected: selectedActiveMaterials, ownerId: user?.uid, role: profile?.role,
  }, {
    assessments: {
      assign: assignSelectedAssessments, deleteOne: handleDeleteTest, deleteConfirmed: deleteTest,
      removeConfirmed: removeConfirmedTests, refresh: refreshTests,
    },
    drafts: { delete: deleteDraft, refresh: refreshDrafts },
    passages: {
      assign: assignSelectedPassages, archive: archiveSelectedPassages,
      compose: createFromPassages, composition: readingMasterCreation,
    },
    books: { archive: bookWorkflow.archiveBooks },
    setSelectedIds: setSelectedMaterialIds, trackAction, confirmAction: requestConfirmation,
  });

  const handleMaterialListActionError = useCallback((error) => {
    console.error('Material list action failed:', error);
    toast.error(error instanceof Error ? error.message : 'Material action failed.');
  }, []);

  const materialListRows = visibleTests.map((test, index) => buildTestMaterialListRow(test, {
    index,
    canEdit: canEditAssessment(test, user?.uid, profile?.role),
    isOwner: isAssessmentOwner(test, user?.uid),
    isPublicLibrary: contentFilter === 'public',
    selectable: canSelectAssessment(test, contentFilter, user?.uid, profile?.role),
    selected: selectedMaterialIdSet.has(getTestSelectionId(test)),
    handlers: {
      onEdit: assessmentAuthoring.editTest,
      onPreview: assessmentAuthoring.previewTest,
      onDelete: handleDeleteTest,
      onStartTest: sessions.startTest,
      onUseAsIs: sessions.openUseAsIs,
      onClone: assessmentAuthoring.clonePublicThcsTest,
      onAssignHw: handleAssignHomework,
      onToggleSelection: handleToggleTestSelection,
      onActionError: handleMaterialListActionError,
    },
  }));
  const readingPassageListRows = readingPassageRows.map((passage) => toReadingPassageRowModel(passage, {
    selected: selectedMaterialIdSet.has(getReadingPassageId(passage)),
    handlers: {
      onOpenReadingPassage: handleOpenReadingPassage,
      onEditReadingPassage: handleEditReadingPassage,
      onAssignReadingPassage: handleAssignReadingPassage,
      onCloneReadingPassage: cloneLibraryPassage,
      onArchiveReadingPassage: handleArchiveReadingPassage,
      onRestoreReadingPassage: handleRestoreReadingPassage,
      onToggleReadingPassageSelection: handleToggleReadingPassageSelection,
    },
  }));
  const currentHasMore = contentFilter === 'drafts' ? draftsHasMore
    : contentFilter === 'reading-passage' ? readingHasMore
      : contentFilter === 'book' ? bookHasMore : testsHasMore;
  const hasMaterialSearch = Boolean(searchTerm.trim() || activeTestTypeId);
  const hasAssessmentFilters = hasMaterialSearch || skillFilter !== 'all' || visibilityFilter !== 'all'
    || thcsGradeFilter !== 'all' || thcsExamTypeFilter !== 'all';
  const currentLoadingMore = contentFilter === 'drafts' ? draftsLoadingMore
    : contentFilter === 'reading-passage' ? readingLoadingMore
      : contentFilter === 'book' ? bookLoadingMore : testsLoadingMore;
  const currentCount = contentFilter === 'drafts' ? visibleDrafts.length
    : contentFilter === 'reading-passage' ? readingPassageRows.length
      : contentFilter === 'book' ? bookRows.length : materialListRows.length;
  const currentUnavailable = contentFilter === 'drafts' ? draftsLoading || draftsError
    : contentFilter === 'reading-passage' ? readingPassageLoading || readingPassageError
      : contentFilter === 'book' ? bookLoading || bookError : contentLoading || contentError;
  const paginationScopeKey = JSON.stringify([contentFilter, readingQueryKey, bookQueryKey,
    activeTestTypeId, searchTerm, skillFilter, visibilityFilter, thcsGradeFilter, thcsExamTypeFilter, draftKindFilter]);
  const handleLoadMore = (source) => {
    enterExtendedBrowsing(source);
    if (contentFilter === 'drafts') return loadMoreDrafts();
    if (contentFilter === 'reading-passage') return loadMoreReading();
    if (contentFilter === 'book') return loadMoreBook();
    return loadMoreTests();
  };

  const handleClearDraftFilters = () => {
    setDraftKindFilter('all');
    setSearchTerm('');
    trackAction('teacher_materials_context_filter_changed', { filter: 'draftKind', value: 'all' });
  };

  const isBook = contentFilter === 'book';
  const isPassage = contentFilter === 'reading-passage';
  const changeContextFilter = (filter, update) => (value) => {
    update(value);
    trackAction('teacher_materials_context_filter_changed', { filter, value });
  };
  const catalogControls = contentFilter !== 'listening-part' && (
    <div className="teacher-materials-controls" aria-label="Materials controls">
      <SearchFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        contentFilter={contentFilter}
        activeTestTypeId={activeTestTypeId}
        skillFilter={skillFilter}
        onSkillFilterChange={changeContextFilter('skill', setSkillFilter)}
        visibilityFilter={visibilityFilter}
        onVisibilityFilterChange={changeContextFilter('visibility', setVisibilityFilter)}
        draftKindFilter={draftKindFilter}
        onDraftKindFilterChange={changeContextFilter('draftKind', setDraftKindFilter)}
        thcsGradeFilter={thcsGradeFilter}
        onThcsGradeFilterChange={changeContextFilter('grade', setThcsGradeFilter)}
        thcsExamTypeFilter={thcsExamTypeFilter}
        onThcsExamTypeFilterChange={changeContextFilter('exam', setThcsExamTypeFilter)}
        onCreateNew={isBook ? bookWorkflow.openCreate : assessmentAuthoring.openCreation}
        createLabel={isBook ? 'Create New Book' : 'Create New Test'}
        showCreateButton={!isPassage && (!isBook || teacherMaterialsCapabilities.canUseMaterialBookEditor)}
        visibilityScope={isPassage ? readingPassageScope : isBook ? bookScope : undefined}
        onVisibilityScopeChange={isPassage ? handleReadingPassageScopeChange : isBook ? bookWorkflow.changeScope : undefined}
        visibilityLabel={isPassage ? 'Reading Passage visibility' : isBook ? 'Book visibility' : undefined}
        visibilityScopeOptions={isPassage ? READING_PASSAGE_SCOPES : undefined}
      />
    </div>
  );

  const clearSelectionFromToolbar = () => {
    const focusTarget = resultsViewport.current?.querySelector(
      '.material-list-row.is-selected button[aria-pressed="true"]',
    ) ?? resultsViewport.current;
    trackAction('teacher_materials_selection_cleared', { tab: contentFilter });
    clearMaterialSelection();
    focusTarget?.focus({ preventScroll: true });
  };

  const handleWorkspaceAction = useCallback(
    (action, data) => trackAction('teacher_materials_workspace_action', { action, ...data }),
    [trackAction],
  );

  return (
    <TeacherWorkspaceShell
      route="LOBBY"
      pageTitle="Materials"
      viewportClassName="teacher-materials-viewport"
      layoutClassName="teacher-materials-layout"
      viewportRef={workspaceViewport}
      onWorkspaceAction={handleWorkspaceAction}
      onLogout={handleLogout}
    >
        <main>
          {sessions.status}
          {sessions.canShowCatalog && (
            <div className="teacher-materials-stage" data-browse={extendedBrowsing}>
              <TestTypeBlockModule
                testTypes={testTypeConfigs}
                pinnedTestTypeIds={pinnedTestTypeIds}
                activeTestTypeId={activeTestTypeId}
                summariesByTestTypeId={testTypeSummariesByTestTypeId}
                onActiveTestTypeChange={handleActiveTestTypeChange}
              />
              <section className="teacher-materials-catalog" aria-label="Materials catalog">
                <ContentTabs activeTab={contentFilter} onTabChange={handleContentFilterChange}
                  capabilities={teacherMaterialsCapabilities} />
                <div className="sheet-stack">
                  <div className="teacher-materials-sheet" data-first-active={contentFilter === 'my'}
                    role="tabpanel" id={getMaterialsPanelId(contentFilter)}
                    aria-labelledby={getMaterialsTabId(contentFilter)}>
                    {catalogControls}
                    <div className="teacher-materials-results" ref={resultsViewport} tabIndex={0} role="region" aria-label="Materials results">
                      {sessions.banner}

                      {teacherMaterialsNotice && (
                        <div className="teacher-materials-route-notice" role="status">{teacherMaterialsNotice}</div>
                      )}

                      {contentFilter === 'listening-part' ? (
                        <ListeningPartsPanel
                          ownerId={user?.uid}
                          testTypeId={activeTestTypeId}
                          getScrollRoot={getMaterialsScrollRoot}
                          onLoadMore={enterExtendedBrowsing}
                          onExtendedStateChange={handleListeningPartsExtendedStateChange}
                          onOpenMasterDraftModal={assessmentAuthoring.openMasterDraft}
                        />
                      ) : contentFilter === 'drafts' ? (
                        <MaterialsDraftsPanel
                          drafts={visibleDrafts}
                          hasFilters={draftKindFilter !== 'all' || Boolean(searchTerm.trim())}
                          loading={draftsLoading}
                          error={draftsError}
                          partialError={draftsPartialError}
                          selectedMaterialIdSet={selectedMaterialIdSet}
                          onRetry={refreshDrafts}
                          onClearFilters={handleClearDraftFilters}
                          onCreate={assessmentAuthoring.openCreation}
                          onToggleSelection={handleToggleDraftSelection}
                          onResume={assessmentAuthoring.resumeDraft}
                          onDelete={handleDeleteDraft}
                        />
                      ) : contentFilter === 'reading-passage' ? (
                        <MaterialsReadingPassagesPanel
                          loading={readingPassageLoading}
                          error={readingPassageError}
                          rows={readingPassageListRows}
                          hasMore={readingHasMore}
                          hasFilters={hasMaterialSearch}
                          onRetry={refreshReadingPassages}
                        />
                      ) : contentFilter === 'book' ? (
                        <MaterialsBooksPanel
                          loading={bookLoading}
                          error={bookError}
                          books={bookRows}
                          hasMore={bookHasMore}
                          hasFilters={hasMaterialSearch}
                          scope={bookScope}
                          canOpenEditor={teacherMaterialsCapabilities.canUseMaterialBookEditor}
                          selectedIds={selectedMaterialIdSet}
                          isSelectable={canSelectBook}
                          onToggleSelection={handleToggleBookSelection}
                          onOpen={bookWorkflow.openBook}
                          onCreateSuccessor={bookWorkflow.openSuccessor}
                          onArchive={(book) => void bookWorkflow.archiveBooks([book])}
                          onRetry={refreshBooks}
                        />
                      ) : (
                        <MaterialsAssessmentsPanel
                          loading={contentLoading}
                          error={contentError}
                          tests={visibleTests}
                          rows={materialListRows}
                          hasMore={testsHasMore}
                          hasFilters={hasAssessmentFilters}
                          isPublic={contentFilter === 'public'}
                          onRetry={refreshTests}
                        />
                      )}
                    </div>
                    {contentFilter !== 'listening-part' && (
                      <MaterialSelectionToolbar selectedCount={selectedActiveMaterials.length}
                        itemLabel={selectedItemLabel} actions={bulkSelectionActions}
                        error={contentFilter === 'reading-passage' ? readingMasterCreation.error : null}
                        onClear={clearSelectionFromToolbar} />
                    )}
                    {contentFilter !== 'listening-part' && !currentUnavailable && (currentCount > 0 || currentHasMore) && (
                      <MaterialPagination count={currentCount} hasMore={currentHasMore}
                        loading={currentLoadingMore} scopeKey={paginationScopeKey} onLoadMore={handleLoadMore}
                        getScrollRoot={getMaterialsScrollRoot} />
                    )}
                  </div>
                </div>
              </section>
            </div>
          )}
        </main>

      {/* ===== Modals ===== */}

      {sessions.classChooser}
      {assessmentAuthoring.editorOverlay}
      {readingMasterEditorOverlay}
      {assessmentAuthoring.masterOverlay}

      {passageArchiveOverlay}

      {readingMasterRemovalOverlay}

      {passageRestoreOverlay}

      {homeworkOverlay}

      {bookWorkflow.overlays}

      {assessmentAuthoring.writingOverlay}
      {sessions.useAsIsDialog}
      {assessmentAuthoring.previewOverlay}
      <ListeningV2MasterArchiveModal
        open={Boolean(listeningV2ArchiveTarget)}
        masterId={listeningV2ArchiveTarget?.masterId ?? ''}
        masterTitle={listeningV2ArchiveTarget?.masterTitle ?? ''}
        ownerId={user?.uid ?? ''}
        onArchived={({ masterId, archivedDerivedPartIds }) => {
          trackAction('archiveListeningV2Test', {
            materialId: masterId,
            archivedDerivedPartCount: archivedDerivedPartIds.length,
          });
          setListeningV2ArchiveTarget(null);
          setSelectedMaterialIds((ids) => ids.filter((id) => id !== masterId));
          void refreshTests();
        }}
        onClose={() => setListeningV2ArchiveTarget(null)}
      />
      <TeacherConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? 'Confirm action'}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone={pendingConfirm?.tone ?? 'danger'}
        onConfirm={() => resolveConfirmation(true)}
        onCancel={() => resolveConfirmation(false)}
      />
    </TeacherWorkspaceShell>
  );
};

export default TeacherLobbyPage;

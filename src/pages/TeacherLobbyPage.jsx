// TeacherLobbyPage composition layer (PRD-0033 refactor)
import React, { Suspense, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { endBefore, get, limitToLast, orderByChild, query as dbQuery, ref, remove, set, update as updateDb } from 'firebase/database';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useNavigation } from '../hooks/useNavigation';
import { useAuth } from '../hooks/useAuth';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
  BOOK_ACTIVITY_ROLLOUT_GATES,
  isBookActivityRolloutGateEnabled,
} from '../config/bookActivityRolloutGates';
import { buildRoute } from '../constants/routes';
import {
  getTeacherMaterialsCapabilities,
  isReadingV2Payload,
} from '../config/readingV2FeatureFlags';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import {
  getTeacherMaterialsDiagnosticTime,
  getTeacherMaterialsElapsedMs,
  logTeacherMaterialsDiagnostic,
} from '../utils/teacherMaterialsDiagnostics';
import { Button, Card, CardBody, toast } from '../components/modern';
import { AlertTriangleIcon, FileIcon } from '../components/modern/icons.jsx';
import { TeacherHeader } from '../components/navigation';
import {
  createMaterialTestTypeConfigRepository,
  DEFAULT_MATERIAL_TEST_TYPES,
  listTeacherSelectableTestTypes,
} from '../services/materialCatalog/testTypeConfig.service';
import {
  createTeacherTestTypePreferenceRepository,
  getPinnedTestTypesForTeacher,
} from '../services/materialCatalog/teacherTestTypePreferences.service';
import {
  createBookDraft,
  createMaterialBooksRepository,
  listTeacherBooksPage,
  updateBookMetadata,
} from '../services/materialCatalog/materialBooks.service';
import { createBookSuccessorClient } from '../services/materialCatalog/bookSuccessor.service';
import { database } from '../services/firebase';
import { getThcsTestFromFirebase } from '../services/thcsTestStorage';
import { getTestFromFirebase } from '../services/testStorage';
import { loadListeningTestForEditing } from '../features/assessment/listening/authoring/listeningTestEditing';
import {
  archiveReadingV2PassageMaterial,
  listTeacherReadingPassagesPage,
} from '../services/reading-v2/readingV2PassageLibrary.service';
import { restoreReadingV2PassageMaterial } from '../services/reading-v2/readingV2PassageArchive.service';
import { writeReadingV2AuditEvent } from '../services/reading-v2/readingV2AuditTrail.service';
import { cloneReadingV2PublicPassageToTeacherLibrary } from '../services/reading-v2/readingV2PassageClone.service';
import { shouldShowReadingV2TeacherLobbyItem } from '../services/reading-v2/readingV2TeacherLobbyIntegration.service';
import {
  createReadingV2TeacherSelectedPassageDraft,
  publishReadingV2TeacherSelectedPassageCompositionEdit,
  removeReadingV2MasterComposition,
  saveReadingV2TeacherSelectedPassageDraft,
} from '../services/reading-v2/readingV2TeacherComposition.service';
import { mapMasterPassageRefsToCompositionInputs } from '../services/reading-v2/readingV2CompositionDrafts.service';
import { buildReadingV2ExtractedFullTestCompositionId } from '../services/reading-v2/readingV2PassageExtraction.service';
import { readingV2StoragePaths } from '../services/reading-v2/readingV2StoragePaths.service';
import { createHomeworkAssignmentViaWorker } from '../services/homeworkAssignmentClient';
import { notifyCommittedEvent } from '../services/notificationProducerClient';
import {
  homeworkAssignmentReasonMessage,
  resolveTeacherLobbyAssignability,
} from '../services/teacherLobbyAssignability';
import { ReadingV2MasterEditModal } from '../components/reading-v2/master/ReadingV2MasterEditModal';
import {
  isTeacherMaterialsVisualFixturesEnabled,
  listTeacherMaterialsFixtureBooks,
  listTeacherMaterialsFixtureReadingPassages,
} from './teacherMaterialsVisualFixtures';

// Extracted hooks
import { useModalManager } from '../hooks/useModalManager';
import { useTeacherTests } from '../hooks/test/useTeacherTests';
import { useTeacherDrafts } from '../hooks/thcs/useTeacherDrafts';
import { useSessionManager } from '../hooks/session/useSessionManager';
import { useTestFilters } from '../hooks/test/useTestFilters';

// Extracted components
import DraftCard from '../components/modern/DraftCard';
import ContentTabs from '../components/modern/ContentTabs';
import SearchFilterBar from '../components/modern/SearchFilterBar';
import TestTypeBlockModule from '../components/modern/TestTypeBlockModule';
import TestTypePreferenceModal from '../components/modern/TestTypePreferenceModal';
import MaterialListView from '../components/modern/MaterialListView';
import MaterialPagination from '../components/modern/MaterialPagination';
import BookCardGrid from '../components/modern/BookCardGrid';
import MaterialSelectionToolbar from '../components/modern/MaterialSelectionToolbar';
import { buildTestMaterialListRow, isListeningV2Item, toReadingPassageRowModel } from '../components/modern/materialListAdapter';
import { prefetchListeningV2Studio } from '../utils/prefetchListeningV2Studio';
import { prefetchReadingV2Studio } from '../utils/prefetchReadingV2Studio';
import SessionBanner from '../components/SessionBanner';
import ClassSelectionModal from '../components/ClassSelectionModal';
import UseAsIsModal from '../components/UseAsIsModal';
import { HomeworkAssignmentFlow } from '../components/homework/HomeworkAssignmentFlow';
import ListeningPartsPanel from '../components/listening-v2/materials/ListeningPartsPanel';
import { ListeningV2MasterArchiveModal } from '../components/listening-v2/materials/ListeningV2MasterArchiveModal';
import { ListeningV2MasterEditModal } from '../components/listening-v2/master/ListeningV2MasterEditModal';
import { useListeningV2MasterModal } from '../components/listening-v2/master/useListeningV2MasterModal';
import { ListeningV2PreviewOverlay } from '../components/listening-v2/studio/ListeningV2PreviewOverlay';
import CreateBookModal from '../components/books/CreateBookModal';
import CreateBookSuccessorModal from '../components/books/CreateBookSuccessorModal';
import BookEditorModal from '../components/books/BookEditorModal';
import './TeacherLobbyPage.css';

// Modals kept as direct imports (heavy components)
// NOTE: Legacy quiz editor removed — no legacy quiz items remain (PRD-0033 Task 2)
const TestEditor = lazyWithRetry(() => import('../components/TestEditor.tsx'));
const TestCreationModal = lazyWithRetry(() => import('../components/test-creation/TestCreationModal'));
const THCSTestEditorModal = lazyWithRetry(() => import('../components/thcs-editor/THCSTestEditorModal'));
const WritingTestEditModal = lazyWithRetry(() => import('../components/writing/WritingTestEditModal'));

const BOOK_EDITOR_DISABLED_NOTICE = 'book-editor-disabled';

const readingV2AutoPipelineLaneFromParam = (value) => {
  if (value === 'v4-full-doc') {
    return value;
  }

  return undefined;
};

const normalizeTestTypeToken = (value) => String(value ?? '').trim().toLowerCase();

const appendTestTypeTokens = (tokens, value) => {
  if (Array.isArray(value)) {
    value.forEach((item) => appendTestTypeTokens(tokens, item));
    return;
  }

  const normalized = normalizeTestTypeToken(value);
  if (!normalized) {
    return;
  }

  tokens.add(normalized);
  normalized
    .split(/[^a-z0-9]+/i)
    .filter(Boolean)
    .forEach((part) => tokens.add(part));
};

const collectMaterialTestTypeTokens = (material) => {
  const tokens = new Set();
  appendTestTypeTokens(tokens, material?.primaryTestTypeId);
  appendTestTypeTokens(tokens, material?.testTypeIds);
  appendTestTypeTokens(tokens, material?.testType);
  appendTestTypeTokens(tokens, material?.metadata?.primaryTestTypeId);
  appendTestTypeTokens(tokens, material?.metadata?.testTypeIds);
  appendTestTypeTokens(tokens, material?.metadata?.testType);
  return tokens;
};

const homeworkSkillForContentKind = (contentKind) => {
  if (contentKind === 'ielts_listening') {
    return 'listening';
  }
  if (contentKind === 'ielts_writing') {
    return 'writing';
  }
  return 'reading';
};

const getTeacherLobbyHomeworkQuestionCount = (item) => {
  if (Array.isArray(item?.questions)) {
    return item.questions.length;
  }
  if (Array.isArray(item?.sections)) {
    return item.sections.reduce((sum, section) => sum + (section?.questions?.length || 0), 0);
  }
  return Number(item?.questionCount || item?.metadata?.questionCount || 0) || undefined;
};

const toTeacherLobbyHomeworkMaterial = (item, contentRef) => ({
  id: contentRef.contentId,
  title: contentRef.title || item?.metadata?.title || item?.title || 'Untitled material',
  type: contentRef.contentKind === 'thcs_test' ? 'thcs-test' : 'test',
  skill: homeworkSkillForContentKind(contentRef.contentKind),
  questionCount: getTeacherLobbyHomeworkQuestionCount(item),
  duration: item?.duration || item?.metadata?.duration || item?.durationMinutes,
  timerMode: item?.metadata?.timerMode,
  versionKey: item?._changelog ? Object.keys(item._changelog).pop() : undefined,
  soloConfig: item?.soloConfig,
  testType: item?.testType,
  gradeLevel: item?.metadata?.gradeLevel,
  isPublicLibrary: item?.isPublic === true || item?.isPublicLibrary === true,
});

const getTestSelectionId = (item) => String(item?.id || item?.materialId || '');
const getDraftSelectionId = (draft) => (draft?.id ? `${draft?.draftKind || 'thcs'}:${draft.id}` : '');
const getBookSelectionId = (book) => String(book?.bookId || book?.id || '');
const getReadingPassageSelectionId = (passage) => String(passage?.materialId || passage?.id || '');

const sameIdList = (left, right) => (
  left.length === right.length && left.every((value, index) => value === right[index])
);

const isReadingV2MasterMaterial = (material) => {
  if (!isReadingV2Payload(material)) {
    return false;
  }

  const materialKind = String(material?.materialKind || material?.metadata?.materialKind || '').toLowerCase();
  const hasCompositionIdentity = Boolean(material?.compositionId || material?.fullTestCompositionId);
  const isPassageKind = materialKind.includes('passage') && !materialKind.includes('full-test');

  return !isPassageKind && (hasCompositionIdentity || materialKind.includes('full-test'));
};

const isPublishedReadingV2MasterMaterial = (material) => (
  isReadingV2MasterMaterial(material)
  && (
    material?.state === 'published'
    || material?.status === 'published'
    || Boolean(material?.publishedVersionId || material?.publishedSnapshotVersionId)
  )
);

const isPublishedListeningV2MasterMaterial = (material) => (
  isListeningV2Item(material)
  && material?.materialKind !== 'listening-v2-part'
  && (
    material?.state === 'published'
    || material?.status === 'published'
    || material?.isPublished === true
    || Boolean(
      material?.listeningV2VersionId
      || material?.sourceSnapshotVersionId
      || material?.latestVersionId,
    )
  )
);

const deriveReadingV2SelectedPassageCompositionId = (materialId) => {
  if (typeof materialId !== 'string' || !materialId.startsWith('composition-')) {
    return undefined;
  }

  return materialId.slice('composition-'.length) || undefined;
};

const toReadingV2MasterModalRecord = (material) => {
  const materialId = material?.materialId || material?.id || material?.testMaterialId;
  const publishedVersionId =
    material?.publishedVersionId ||
    material?.publishedSnapshotVersionId ||
    material?.metadata?.publishedVersionId ||
    material?.metadata?.publishedSnapshotVersionId;
  const compositionId =
    material?.compositionId ||
    material?.fullTestCompositionId ||
    material?.metadata?.compositionId ||
    deriveReadingV2SelectedPassageCompositionId(materialId) ||
    (
      materialId && publishedVersionId
        ? buildReadingV2ExtractedFullTestCompositionId(materialId)
        : undefined
    );

  return {
    ...material,
    materialId,
    testMaterialId: material?.testMaterialId || materialId,
    compositionId,
    publishedVersionId,
  };
};

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const resolveReadingV2MasterModalRecord = async (material, repository) => {
  const base = toReadingV2MasterModalRecord(material);
  const existingRefs = Array.isArray(base.passageRefs) ? base.passageRefs : base.passages;

  if ((Array.isArray(existingRefs) && existingRefs.length > 0) || !repository?.read) {
    return {
      ...base,
      compositionLoadState: Array.isArray(existingRefs) && existingRefs.length > 0 ? 'ready' : 'not-required',
    };
  }

  const explicitCompositionId =
    material?.compositionId ||
    material?.fullTestCompositionId ||
    material?.metadata?.compositionId;
  let compositionId = explicitCompositionId;

  if (!compositionId && base.materialId) {
    try {
      const metadata = await repository.read(readingV2StoragePaths.materialMetadata(base.materialId));
      if (isRecord(metadata) && typeof metadata.compositionId === 'string' && metadata.compositionId.trim()) {
        compositionId = metadata.compositionId.trim();
      }
    } catch {
      // Metadata enrichment is a compatibility lookup. Fall through to the
      // deterministic legacy/selected-master identity already derived on base.
    }
  }

  compositionId = compositionId || base.compositionId;
  if (!compositionId) {
    return {
      ...base,
      compositionLoadState: 'not-required',
    };
  }

  try {
    const composition = await repository.read(readingV2StoragePaths.fullTestCompositions(compositionId));
    if (!isRecord(composition) || !Array.isArray(composition.passageRefs)) {
      return {
        ...base,
        compositionId,
        compositionLoadState: 'missing-composition',
      };
    }

    return {
      ...base,
      ...composition,
      materialId: base.materialId,
      testMaterialId: composition.testMaterialId || base.testMaterialId,
      compositionId,
      publishedVersionId: composition.publishedVersionId || base.publishedVersionId,
      passageRefs: composition.passageRefs,
      compositionLoadState: 'ready',
    };
  } catch (error) {
    return {
      ...base,
      compositionId,
      compositionLoadState: 'load-failed',
      compositionLoadError: error instanceof Error ? error.message : String(error),
    };
  }
};

const getReadingV2MasterTitle = (master) =>
  master?.title || master?.metadata?.title || 'Untitled Reading V2 master';

const getReadingV2MasterRemovalNotice = ({ master, includeLinkedPassages, passageCount }) => {
  const title = getReadingV2MasterTitle(master);
  if (!passageCount) {
    return `Removed "${title}".`;
  }

  if (!includeLinkedPassages) {
    return `Removed "${title}". Linked Reading Passages were kept.`;
  }

  const passageLabel = passageCount === 1 ? 'Reading Passage was archived' : 'Reading Passages were archived';
  return `Removed "${title}". ${passageCount} linked ${passageLabel}.`;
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

const getConfigTokensForTestType = (activeTestTypeId, testTypeConfigs = DEFAULT_MATERIAL_TEST_TYPES) => {
  const activeId = normalizeTestTypeToken(activeTestTypeId);
  const tokens = new Set();
  appendTestTypeTokens(tokens, activeId);

  const config = testTypeConfigs.find(
    (testType) => normalizeTestTypeToken(testType.testTypeId) === activeId,
  );

  if (config) {
    appendTestTypeTokens(tokens, config.canonicalKey);
    appendTestTypeTokens(tokens, config.label);
    appendTestTypeTokens(tokens, config.shortLabel);
    appendTestTypeTokens(tokens, config.aliases);
  }

  return tokens;
};

const matchesActiveTestType = (material, activeTestTypeId, testTypeConfigs) => {
  if (!activeTestTypeId) {
    return true;
  }

  const materialTokens = collectMaterialTestTypeTokens(material);
  const activeTokens = getConfigTokensForTestType(activeTestTypeId, testTypeConfigs);

  return [...materialTokens].some((token) => activeTokens.has(token));
};

const overlayFallbackStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 2200,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1.5rem',
  background: 'rgba(15, 23, 42, 0.55)',
  backdropFilter: 'blur(8px)',
};

const overlayCardStyle = {
  width: 'min(420px, 100%)',
  padding: '1.5rem',
  borderRadius: '1.25rem',
  background: 'rgba(255, 255, 255, 0.98)',
  border: '1px solid rgba(226, 232, 240, 0.9)',
  boxShadow: '0 24px 70px rgba(15,23,42,0.28)',
  textAlign: 'center',
  color: '#334155',
  fontWeight: 600,
};

function OverlayLoader({ label }) {
  return (
    <div style={overlayFallbackStyle}>
      <div style={overlayCardStyle}>
        {label}
      </div>
    </div>
  );
}

const safeListDiagnostic = ({ scope, rows, durationMs, searchTerm, activeTestTypeId }) => ({
  scope,
  count: rows.length,
  durationMs,
  searchActive: String(searchTerm || '').trim().length > 0,
  testTypeFilterActive: Boolean(activeTestTypeId),
});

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
  const [searchParams] = useSearchParams();
  const { user, profile, logout } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
  const readingV2AutoPipelineLane = import.meta.env.DEV || import.meta.env.MODE === 'test'
    ? readingV2AutoPipelineLaneFromParam(searchParams.get('readingV2AutoPipeline'))
    : undefined;
  const teacherMaterialsCapabilities = useMemo(() => getTeacherMaterialsCapabilities(), []);
  const teacherMaterialsNotice = location.state?.teacherMaterialsNotice === BOOK_EDITOR_DISABLED_NOTICE
    ? 'Book editing is disabled for this rollout.'
    : null;

  // ---------- Local UI State ----------
  const [contentFilter, setContentFilter] = useState('my'); // 'my' | 'public' | 'drafts' | 'reading-passage' | 'book'
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTestTypeId, setActiveTestTypeId] = useState(null);
  const testTypeFilter = activeTestTypeId || 'all';
  const [skillFilter, setSkillFilter] = useState('all');
  const [visibilityFilter, setVisibilityFilter] = useState('all');
  const [testTypeConfigs, setTestTypeConfigs] = useState(DEFAULT_MATERIAL_TEST_TYPES);
  const [pinnedTestTypeIds, setPinnedTestTypeIds] = useState(null);
  const [testTypePreferencesOpen, setTestTypePreferencesOpen] = useState(false);
  const [readingPassageScope, setReadingPassageScope] = useState('private');
  const [readingPassageRows, setReadingPassageRows] = useState([]);
  const [readingPassageLoading, setReadingPassageLoading] = useState(false);
  const [readingPassageError, setReadingPassageError] = useState(null);
  const [readingCursor, setReadingCursor] = useState(null);
  const [readingHasMore, setReadingHasMore] = useState(false);
  const [readingLoadingMore, setReadingLoadingMore] = useState(false);
  const [selectedMaterialIds, setSelectedMaterialIds] = useState([]);
  const [readingV2MasterModalState, setReadingV2MasterModalState] = useState({
    open: false,
    mode: 'published',
    master: null,
  });
  const [readingV2MasterRemoveRequest, setReadingV2MasterRemoveRequest] = useState(null);
  const [listeningV2PreviewTarget, setListeningV2PreviewTarget] = useState(null);
  const [listeningV2ArchiveTarget, setListeningV2ArchiveTarget] = useState(null);
  const [readingV2MasterRemoveAcknowledged, setReadingV2MasterRemoveAcknowledged] = useState(false);
  const [readingV2MasterRemoveError, setReadingV2MasterRemoveError] = useState(null);
  const [readingV2MasterRemoveStatus, setReadingV2MasterRemoveStatus] = useState('idle');
  const [readingV2ExistingPassageDraftMetadata, setReadingV2ExistingPassageDraftMetadata] = useState(null);
  const [readingPassageFullTestCreateState, setReadingPassageFullTestCreateState] = useState({
    status: 'idle',
    message: null,
  });
  const [readingPassageHomeworkRequest, setReadingPassageHomeworkRequest] = useState(null);
  const [standardHomeworkRequest, setStandardHomeworkRequest] = useState(null);
  const [bulkHomeworkItems, setBulkHomeworkItems] = useState(null);
  const bulkNoticeStateRef = useRef({ items: null, noticeWarningShown: false });
  const bulkHomeworkNoticeChain = useRef(Promise.resolve());
  const [readingPassageArchiveRequest, setReadingPassageArchiveRequest] = useState(null);
  const [readingPassageArchiveAcknowledged, setReadingPassageArchiveAcknowledged] = useState(false);
  const [readingPassageRestoreRequest, setReadingPassageRestoreRequest] = useState(null);
  const [bookScope, setBookScope] = useState('private');
  const [bookRows, setBookRows] = useState([]);
  const [bookLoading, setBookLoading] = useState(false);
  const [bookError, setBookError] = useState(null);
  const [bookCursor, setBookCursor] = useState(null);
  const [bookHasMore, setBookHasMore] = useState(false);
  const [bookLoadingMore, setBookLoadingMore] = useState(false);
  const [readingPageRequest, setReadingPageRequest] = useState(null);
  const [bookPageRequest, setBookPageRequest] = useState(null);
  const [bookListVersion, setBookListVersion] = useState(0);
  const [createBookModalOpen, setCreateBookModalOpen] = useState(false);
  const [bookSuccessorPredecessor, setBookSuccessorPredecessor] = useState(null);
  const [bookEditorOpen, setBookEditorOpen] = useState(false);
  const [bookEditorBookId, setBookEditorBookId] = useState(null);
  const [bookEditorIntent, setBookEditorIntent] = useState('edit');
  const [, setBookEditorDirty] = useState(false);
  const [thcsGradeFilter, setThcsGradeFilter] = useState('all');
  const [thcsExamTypeFilter, setThcsExamTypeFilter] = useState('all');
  const [draftKindFilter, setDraftKindFilter] = useState('all');
  const [editingWritingDraft, setEditingWritingDraft] = useState(null);
  const testTypeConfigsRef = useRef(DEFAULT_MATERIAL_TEST_TYPES);
  const bookEditorLauncherRef = useRef(null);
  const readingQueryKey = JSON.stringify([user?.uid, readingPassageScope, activeTestTypeId, searchTerm]);
  const bookQueryKey = JSON.stringify([user?.uid, bookScope, activeTestTypeId, searchTerm, bookListVersion]);
  const requestedReadingCursor = readingPageRequest?.key === readingQueryKey ? readingPageRequest.cursor : null;
  const requestedBookCursor = bookPageRequest?.key === bookQueryKey ? bookPageRequest.cursor : null;

  // ---------- Hooks ----------
  const modals = useModalManager();
  const shouldLoadTeacherTests = contentFilter === 'my' || contentFilter === 'public';
  const {
    tests,
    loading: contentLoading,
    error: contentError,
    loadedScope,
    hasMore: testsHasMore,
    loadingMore: testsLoadingMore,
    loadMore: loadMoreTests,
    deleteTest,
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
    loadingMore: draftsLoadingMore,
    loadMore: loadMoreDrafts,
  } = useTeacherDrafts({
    userId: user?.uid || '',
    enabled: contentFilter === 'drafts',
  });

  const session = useSessionManager({
    sessionCode,
    userId: user?.uid || '',
    userRole: profile?.role || '',
    tests,
    navigateTo,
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
  const listeningV2MasterModal = useListeningV2MasterModal({
    ownerId: user?.uid || '',
    refreshTests,
    onPublishedDraft: () => setContentFilter('my'),
    trackAction,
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
  const activeTestScope = contentFilter === 'public'
    ? 'public'
    : 'owned';
  const shouldLogTestGridRender = contentFilter === 'my' || contentFilter === 'public';
  const teacherTestTypePreferenceRepository = useMemo(() => createTeacherTestTypePreferenceRepository({
    read: async (path) => {
      const snapshot = await get(ref(database, path));
      return snapshot.val();
    },
    write: async (path, value) => {
      await set(ref(database, path), value);
    },
  }), []);
  const materialTestTypeConfigRepository = useMemo(() => createMaterialTestTypeConfigRepository({
    read: async (path) => {
      const snapshot = await get(ref(database, path));
      return snapshot.val();
    },
    write: async (path, value) => {
      await set(ref(database, path), value);
    },
  }), []);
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
  const bookSuccessorClient = useMemo(() => createBookSuccessorClient({
    baseUrl: import.meta.env.VITE_BOOK_SUCCESSOR_WORKER_URL
      || import.meta.env.VITE_R2_UPLOAD_WORKER_URL
      || '',
    getIdToken: async () => {
      if (typeof user?.getIdToken !== 'function') {
        throw new Error('Book successor authorization is unavailable.');
      }
      return user.getIdToken();
    },
  }), [user]);
  const activeBookEditorBook = useMemo(
    () => bookRows.find((book) => (book.bookId || book.id) === bookEditorBookId) ?? null,
    [bookEditorBookId, bookRows],
  );
  const readingV2CompositionRepository = useMemo(() => ({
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
    update: async (updates) => {
      await updateDb(ref(database), updates);
    },
  }), []);
  const readingV2PassageArchiveRepository = useMemo(() => ({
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
    update: async (updates) => {
      await updateDb(ref(database), updates);
    },
  }), []);
  const writeReadingV2MasterRepairAudit = useCallback((sourceFeatureId, brokenRef, after) => {
    const master = readingV2MasterModalState.master;
    if (!master || !user?.uid) {
      return;
    }

    const createdAt = new Date().toISOString();
    const compositionId = master.compositionId || master.id || master.materialId || master.testMaterialId || 'unknown-master';
    const eventId = `${compositionId}:reading_master_broken_ref_repaired:${brokenRef.refId || brokenRef.passageMaterialId || brokenRef.materialId || 'ref'}:${Date.now()}`;

    void writeReadingV2AuditEvent({
      eventId,
      createdAt,
      actorUserId: user.uid,
      actorRole: profile?.role === 'super_admin' ? 'super_admin' : 'teacher',
      action: 'reading_master_broken_ref_repaired',
      entityType: 'reading-master',
      entityId: compositionId,
      ownerId: master.ownerId || user.uid,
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
  }, [profile?.role, readingV2MasterModalState.master, user?.uid]);

  useEffect(() => {
    testTypeConfigsRef.current = testTypeConfigs;
  }, [testTypeConfigs]);

  useEffect(() => {
    if (!teacherMaterialsCapabilities.canUseTestTypeBlocks) {
      if (testTypeConfigsRef.current !== DEFAULT_MATERIAL_TEST_TYPES) {
        setTestTypeConfigs(DEFAULT_MATERIAL_TEST_TYPES);
      }
      return undefined;
    }

    let cancelled = false;
    const startedAt = getTeacherMaterialsDiagnosticTime();

    listTeacherSelectableTestTypes(materialTestTypeConfigRepository)
      .then((configs) => {
        if (cancelled) {
          return;
        }

        if (configs.length > 0) {
          setTestTypeConfigs(configs);
          testTypeConfigsRef.current = configs;
          logTeacherMaterialsDiagnostic('test_type_config_resolved', {
            source: 'live-admin-config',
            count: configs.length,
            fallbackUsed: false,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
          });
          return;
        }

        if (testTypeConfigsRef.current !== DEFAULT_MATERIAL_TEST_TYPES) {
          setTestTypeConfigs(DEFAULT_MATERIAL_TEST_TYPES);
          testTypeConfigsRef.current = DEFAULT_MATERIAL_TEST_TYPES;
        }
        logTeacherMaterialsDiagnostic('test_type_config_resolved', {
          source: 'fallback-default-empty',
          count: DEFAULT_MATERIAL_TEST_TYPES.length,
          fallbackUsed: true,
          caveat: 'material_catalog/test_types empty',
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
        });
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }

        if (testTypeConfigsRef.current !== DEFAULT_MATERIAL_TEST_TYPES) {
          setTestTypeConfigs(DEFAULT_MATERIAL_TEST_TYPES);
          testTypeConfigsRef.current = DEFAULT_MATERIAL_TEST_TYPES;
        }
        logTeacherMaterialsDiagnostic('test_type_config_load_failed', {
          message: error instanceof Error ? error.message : String(error),
          fallbackUsed: true,
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
        });
        console.warn('Failed to load Test Type config:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [materialTestTypeConfigRepository, teacherMaterialsCapabilities.canUseTestTypeBlocks]);

  useEffect(() => {
    if (!user?.uid) {
      setPinnedTestTypeIds(null);
      return undefined;
    }

    let cancelled = false;
    const startedAt = getTeacherMaterialsDiagnosticTime();

    getPinnedTestTypesForTeacher(user.uid, {
      activeTestTypes: testTypeConfigs,
      preferenceRepository: teacherTestTypePreferenceRepository,
    })
      .then((result) => {
        if (!cancelled) {
          logTeacherMaterialsDiagnostic('test_type_preference_resolved', {
            source: result.source,
            warning: result.warning,
            pinnedCount: result.testTypes.length,
            fallbackUsed: result.source !== 'teacher-preference',
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
          });
          if (result.source === 'teacher-preference' || result.source === 'teacher-preference-repaired') {
            setPinnedTestTypeIds(result.testTypes.map((testType) => testType.testTypeId));
          }
        }
      })
      .catch((error) => {
        logTeacherMaterialsDiagnostic('test_type_preference_load_failed', {
          message: error instanceof Error ? error.message : String(error),
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
        });
        console.warn('Failed to load Test Type preferences:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [teacherTestTypePreferenceRepository, testTypeConfigs, user?.uid]);

  useEffect(() => {
    if (contentFilter === 'reading-passage' && !teacherMaterialsCapabilities.canUseReadingPassageLibrary) {
      setContentFilter('my');
      setReadingPassageRows([]);
      setSelectedMaterialIds([]);
      return;
    }

    if (contentFilter === 'book' && !teacherMaterialsCapabilities.canUseMaterialBooks) {
      setContentFilter('my');
      setBookRows([]);
    }
  }, [
    contentFilter,
    teacherMaterialsCapabilities.canUseMaterialBooks,
    teacherMaterialsCapabilities.canUseReadingPassageLibrary,
  ]);

  useEffect(() => {
    if (contentFilter !== 'reading-passage') {
      return undefined;
    }

    if (!teacherMaterialsCapabilities.canUseReadingPassageLibrary) {
      setReadingPassageRows([]);
      setSelectedMaterialIds([]);
      return undefined;
    }

    if (!user?.uid) {
      setReadingPassageRows([]);
      return undefined;
    }

    let cancelled = false;
    const startedAt = getTeacherMaterialsDiagnosticTime();
    setReadingPassageLoading(!requestedReadingCursor);
    setReadingLoadingMore(Boolean(requestedReadingCursor));
    if (!requestedReadingCursor) {
      setReadingPassageRows([]);
      setReadingCursor(null);
      setReadingHasMore(false);
    }
    setReadingPassageError(null);
    logTeacherMaterialsDiagnostic('reading_passage_list_requested', {
      scope: readingPassageScope,
      searchActive: searchTerm.trim().length > 0,
      testTypeFilterActive: Boolean(activeTestTypeId),
    });

    if (isTeacherMaterialsVisualFixturesEnabled()) {
      const rows = listTeacherMaterialsFixtureReadingPassages({
        teacherId: user.uid,
        scope: readingPassageScope,
        searchTerm,
        testTypeId: activeTestTypeId,
      });
      setReadingPassageRows(rows);
      setReadingPassageLoading(false);
      logTeacherMaterialsDiagnostic('reading_passage_list_succeeded', {
        ...safeListDiagnostic({
          scope: readingPassageScope,
          rows,
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
          searchTerm,
          activeTestTypeId,
        }),
        source: 'visual-fixture',
      });
      return undefined;
    }

    listTeacherReadingPassagesPage({
      teacherId: user.uid,
      scope: readingPassageScope,
      searchTerm,
      testTypeId: activeTestTypeId,
      testTypeConfigs,
    }, requestedReadingCursor || undefined)
      .then(({ rows, cursor, hasMore }) => {
        if (!cancelled) {
          setReadingPassageRows((current) => requestedReadingCursor
            ? [...current, ...rows.filter((row) => !current.some((item) => item.id === row.id))] : rows);
          setReadingCursor(cursor);
          setReadingHasMore(hasMore);
          logTeacherMaterialsDiagnostic('reading_passage_list_succeeded', safeListDiagnostic({
            scope: readingPassageScope,
            rows,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            searchTerm,
            activeTestTypeId,
          }));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('Failed to load Reading Passages:', error);
          setReadingPassageRows([]);
          setReadingCursor(null);
          setReadingHasMore(false);
          setReadingPassageError('Failed to load Reading Passages.');
          logTeacherMaterialsDiagnostic('reading_passage_list_failed', {
            scope: readingPassageScope,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setReadingPassageLoading(false);
          setReadingLoadingMore(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTestTypeId,
    contentFilter,
    readingPassageScope,
    searchTerm,
    teacherMaterialsCapabilities.canUseReadingPassageLibrary,
    testTypeConfigs,
    user?.uid,
    requestedReadingCursor,
    readingQueryKey,
  ]);

  useEffect(() => {
    if (contentFilter !== 'book') {
      return undefined;
    }

    if (!teacherMaterialsCapabilities.canUseMaterialBooks) {
      setBookRows([]);
      return undefined;
    }

    if (!user?.uid) {
      setBookRows([]);
      return undefined;
    }

    let cancelled = false;
    const startedAt = getTeacherMaterialsDiagnosticTime();
    setBookLoading(!requestedBookCursor);
    setBookLoadingMore(Boolean(requestedBookCursor));
    if (!requestedBookCursor) {
      setBookRows([]);
      setBookCursor(null);
      setBookHasMore(false);
    }
    setBookError(null);
    logTeacherMaterialsDiagnostic('book_list_requested', {
      scope: bookScope,
      searchActive: searchTerm.trim().length > 0,
      testTypeFilterActive: Boolean(activeTestTypeId),
    });

    if (isTeacherMaterialsVisualFixturesEnabled()) {
      const rows = listTeacherMaterialsFixtureBooks({
        teacherId: user.uid,
        scope: bookScope,
        searchTerm,
        testTypeId: activeTestTypeId,
      });
      setBookRows(rows);
      setBookLoading(false);
      logTeacherMaterialsDiagnostic('book_list_succeeded', {
        ...safeListDiagnostic({
          scope: bookScope,
          rows,
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
          searchTerm,
          activeTestTypeId,
        }),
        source: 'visual-fixture',
      });
      return undefined;
    }

    listTeacherBooksPage({
      teacherId: user.uid,
      scope: bookScope,
      searchTerm,
      testTypeId: activeTestTypeId,
      repository: materialBooksRepository,
      testTypeConfigs,
    }, requestedBookCursor || undefined)
      .then(({ rows, cursor, hasMore }) => {
        if (!cancelled) {
          setBookRows((current) => requestedBookCursor
            ? [...current, ...rows.filter((row) => !current.some((item) => item.id === row.id))] : rows);
          setBookCursor(cursor);
          setBookHasMore(hasMore);
          logTeacherMaterialsDiagnostic('book_list_succeeded', safeListDiagnostic({
            scope: bookScope,
            rows,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            searchTerm,
            activeTestTypeId,
          }));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('Failed to load Books:', error);
          setBookRows([]);
          setBookCursor(null);
          setBookHasMore(false);
          setBookError('Failed to load Books.');
          logTeacherMaterialsDiagnostic('book_list_failed', {
            scope: bookScope,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBookLoading(false);
          setBookLoadingMore(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTestTypeId,
    bookListVersion,
    bookScope,
    contentFilter,
    materialBooksRepository,
    searchTerm,
    teacherMaterialsCapabilities.canUseMaterialBooks,
    testTypeConfigs,
    user?.uid,
    requestedBookCursor,
    bookQueryKey,
  ]);

  const handleContentFilterChange = useCallback((nextTab) => {
    setReadingPageRequest(null);
    setBookPageRequest(null);
    setContentFilter((currentTab) => {
      if (currentTab !== nextTab) {
        trackAction('teacher_materials_tab_changed', {
          from: currentTab,
          to: nextTab,
        });
      }

      return nextTab;
    });
  }, [trackAction]);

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
    if (contentFilter !== 'reading-passage') {
      setReadingPassageFullTestCreateState((current) => (
        current.status === 'idle' && current.message === null
          ? current
          : { status: 'idle', message: null }
      ));
    }

    const visibleIds = new Set();

    if (contentFilter === 'my' || contentFilter === 'public') {
      visibleTests.forEach((test) => {
        const id = getTestSelectionId(test);
        if (id) visibleIds.add(id);
      });
    } else if (contentFilter === 'drafts') {
      visibleDrafts.forEach((draft) => {
        const id = getDraftSelectionId(draft);
        if (id) visibleIds.add(id);
      });
    } else if (contentFilter === 'reading-passage') {
      readingPassageRows.forEach((row) => {
        const id = getReadingPassageSelectionId(row);
        if (id) visibleIds.add(id);
      });
    } else if (contentFilter === 'book') {
      bookRows.forEach((book) => {
        const id = getBookSelectionId(book);
        if (id) visibleIds.add(id);
      });
    }

    setSelectedMaterialIds((currentIds) => {
      const nextIds = currentIds.filter((id) => visibleIds.has(id));
      return sameIdList(currentIds, nextIds) ? currentIds : nextIds;
    });
  }, [bookRows, contentFilter, readingPassageRows, visibleDrafts, visibleTests]);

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

  const handleOpenTestCreation = useCallback(() => {
    trackAction('createTest', { source: 'teacher_lobby' });
    modals.openTestCreation();
  }, [modals.openTestCreation, trackAction]);

  const handleOpenCreateBookModal = useCallback(() => {
    trackAction('openCreateBookModal', { source: 'teacher_lobby_book_tab' });
    trackAction('teacher_materials_book_create_opened', { source: 'teacher_lobby_book_tab' });
    setCreateBookModalOpen(true);
  }, [trackAction]);

  const handleOpenCreateAction = useCallback(() => {
    if (contentFilter === 'book') {
      handleOpenCreateBookModal();
      return;
    }

    handleOpenTestCreation();
  }, [contentFilter, handleOpenCreateBookModal, handleOpenTestCreation]);

  const handleCloseTestCreation = useCallback(() => {
    modals.closeTestCreation();
  }, [modals.closeTestCreation]);

  const handleStartReadingV2ExistingPassages = useCallback((metadata) => {
    setReadingV2ExistingPassageDraftMetadata(metadata);
    setContentFilter('reading-passage');
  }, []);

  const handleCloseReadingV2MasterModal = useCallback(() => {
    setReadingV2MasterModalState({
      open: false,
      mode: 'published',
      master: null,
    });
  }, []);

  const handleOpenReadingV2PassageStudio = useCallback((request) => {
    const routePath = buildRoute(request.routeName, request.params);
    if (request.target === 'new-tab' && typeof window !== 'undefined' && window.open) {
      window.open(routePath, '_blank', 'noopener,noreferrer');
      return;
    }

    navigateTo(request.routeName, request.params, { reason: 'reading_v2_master_open_passage_studio' });
  }, [navigateTo]);

  const handleCloseCreateBookModal = useCallback(() => {
    setCreateBookModalOpen(false);
  }, []);

  const bookValidationContext = useMemo(() => ({
    actorId: user?.uid || '',
    actorRole: profile?.role || 'teacher',
    testTypeConfigs,
  }), [profile?.role, testTypeConfigs, user?.uid]);

  const handleOpenTestTypePreferences = useCallback(({ testTypeId }) => {
    trackAction('openTestTypePreferences', {
      source: 'teacher_materials_test_type_block',
      testTypeId,
    });
    trackAction('teacher_materials_test_type_preferences_opened', {
      source: 'teacher_materials_test_type_block',
      testTypeId,
    });
    setTestTypePreferencesOpen(true);
  }, [trackAction]);

  const openWritingDraftEditor = useCallback((draft, source) => {
    trackAction('editTest', {
      source,
      skill: 'writing',
      draftId: draft?.id || null,
      publishedTestId: draft?.publishedTestId || null,
      status: draft?.status || null,
    });
    setEditingWritingDraft(draft);
  }, [trackAction]);

  const closeWritingDraftEditor = useCallback(() => {
    setEditingWritingDraft(null);
  }, []);

  // ---------- Handlers ----------
  const handleLogout = async () => {
    try {
      await logout();
      navigateTo('LOGIN', {}, { reason: 'teacher_logout', replace: true });
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const handlePreviewListeningV2Test = useCallback((test) => {
    const testId = test?.testId || test?.id;
    const versionId = test?.listeningV2VersionId || test?.sourceSnapshotVersionId || test?.latestVersionId;
    if (!testId || !versionId) {
      toast.error('Preview is unavailable for this Listening V2 test.');
      return;
    }
    trackAction('teacher_lobby_listening_v2_preview', {
      testId,
      versionId,
      source: contentFilter === 'public' ? 'public_library' : 'my_content',
    });
    setListeningV2PreviewTarget({
      testId,
      versionId,
      title: test?.title || test?.metadata?.title || 'Listening V2 Test',
    });
  }, [contentFilter, trackAction]);

  const handleEditTest = useCallback((test) => {
    if (isListeningV2Item(test)) {
      const listeningV2TestId = test?.testId || test?.id;
      const ownedByCurrent = Boolean(user?.uid && test?.ownerId === user.uid);
      if (!ownedByCurrent || contentFilter === 'public') {
        handlePreviewListeningV2Test(test);
        return;
      }
      if (listeningV2TestId) {
        if (isPublishedListeningV2MasterMaterial(test)) {
          listeningV2MasterModal.openListeningV2MasterModal(listeningV2TestId, 'published', {
            title: test?.title || test?.metadata?.title,
            durationMinutes: test?.duration ?? test?.durationMinutes,
            visibility: test?.visibility === 'public' || test?.isPublic ? 'public' : 'private',
          });
          return;
        }
        trackAction('editTest', {
          source: 'teacher_lobby_test_card',
          skill: 'listening-v2',
          testId: listeningV2TestId,
        });
        navigateTo('TEACHER_LISTENING_V2_REVISE', { testId: listeningV2TestId });
        return;
      }
    }

    const isWritingTest = test?.testType === 'IELTS' && String(test?.skill || '').toLowerCase() === 'writing';
    const readingV2MaterialId = isReadingV2Payload(test) ? test?.materialId || test?.id : null;

    if (readingV2MaterialId) {
      if (isPublishedReadingV2MasterMaterial(test)) {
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
        void resolveReadingV2MasterModalRecord(test, readingV2CompositionRepository)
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
        return;
      }

      trackAction('editTest', {
        source: 'teacher_lobby_test_card',
        skill: 'reading-v2',
        testId: readingV2MaterialId,
      });
      navigateTo(
        'TEACHER_READING_V2_REVISE',
        { materialId: readingV2MaterialId },
        { reason: 'teacher_lobby_edit_reading_v2_material' }
      );
      return;
    }

    if (test.testType === 'THCS-THPT') {
      trackAction('editTest', {
        source: 'teacher_lobby_test_card',
        skill: 'thcs',
        testId: test.id,
      });
      void getThcsTestFromFirebase(test.id)
        .then((result) => {
          if (!result.success || !result.data) {
            throw new Error(result.error || 'Could not load the test.');
          }
          if (!Array.isArray(result.data.sections) || result.data.sections.length === 0) {
            throw new Error('This test has no editable sections in its stored record.');
          }
          modals.openEditThcsTest(result.data);
        })
        .catch((error) => {
          console.error('Failed to load THCS test for editing:', error);
          toast.error(error instanceof Error ? error.message : 'Could not load the test.');
        });
      return;
    }

    if (isWritingTest) {
      if (!user?.uid) {
        alert('You must be signed in to edit this writing test.');
        return;
      }

      import('../services/writingTestService')
        .then(async ({ ensureWritingEditableDraft, getWritingDraft }) => {
          const result = await ensureWritingEditableDraft(test, user.uid);
          if (!result.success || !result.draftId) {
            throw new Error(result.error || 'Failed to prepare writing draft');
          }

          const draftResult = await getWritingDraft(result.draftId);
          if (!draftResult.success || !draftResult.data) {
            throw new Error(draftResult.error || 'Failed to load writing draft');
          }

          openWritingDraftEditor(draftResult.data, 'teacher_lobby_test_card');
        })
        .catch((error) => {
          console.error('Failed to open writing editor:', error);
          alert(error instanceof Error ? error.message : 'Failed to open writing editor.');
        });
      return;
    }

    if (test?.testType !== 'IELTS' || String(test?.skill || '').toLowerCase() !== 'listening') {
      trackAction('editTest', {
        source: 'teacher_lobby_test_card',
        skill: String(test?.skill || '').toLowerCase() || null,
        testId: test?.id || null,
        outcome: 'retired_material_blocked',
      });
      toast.warning('This Reading material uses the retired editor. Open it from Reading V2.');
      return;
    }

    trackAction('editTest', {
      source: 'teacher_lobby_test_card',
      skill: String(test?.skill || '').toLowerCase() || null,
      testId: test.id,
    });
    // Material-list cards contain summaries, not the questions required by TestEditor.
    void getTestFromFirebase(test.id)
      .then(async (result) => {
        if (!result.success || !result.data) {
          throw new Error('The stored test could not be loaded. Restore or republish the test before editing.');
        }
        if (!Array.isArray(result.data.questions)
          || result.data.questions.some((question) => !question || typeof question !== 'object' || Array.isArray(question))) {
          throw new Error('The stored test has no editable questions. Restore or republish the test before editing.');
        }
        modals.openEditTest(await loadListeningTestForEditing(result.data));
      })
      .catch((error) => {
        console.error('[TeacherLobby] Failed to open IELTS editor:', error);
        toast.error(error instanceof Error ? error.message : 'Could not load this test for editing.');
      });
  }, [contentFilter, handlePreviewListeningV2Test, listeningV2MasterModal.openListeningV2MasterModal, modals.openEditThcsTest, modals.openEditTest, navigateTo, openWritingDraftEditor, readingV2CompositionRepository, trackAction, user?.uid]);

  const handedOffEditMaterialId = location.state?.editMaterialId;
  const handledEditMaterialRef = useRef(null);
  useEffect(() => {
    if (!handedOffEditMaterialId || handledEditMaterialRef.current === handedOffEditMaterialId) return;
    handledEditMaterialRef.current = handedOffEditMaterialId;
    void getTestFromFirebase(handedOffEditMaterialId)
      .then((result) => {
        if (!result.success || !result.data) throw new Error(result.error || 'The material could not be loaded for editing.');
        // Material Profile reads the canonical test record, whose IELTS family field is `type`.
        handleEditTest({ ...result.data, testType: result.data.testType || result.data.type });
      })
      .catch((error) => {
        console.error('[TeacherLobby] Failed to open handed-off material:', error);
        toast.error(error instanceof Error ? error.message : 'Could not open this material for editing.');
      })
      .finally(() => {
        navigateTo('LOBBY', {}, { force: true, replace: true, reason: 'teacher_material_profile_edit_handoff_consumed' });
      });
  }, [handleEditTest, handedOffEditMaterialId, navigateTo]);

  const handedOffListeningV2MasterId = location.state?.editListeningV2MasterId;
  const handedOffListeningV2MasterMode = location.state?.editListeningV2MasterMode === 'draft' ? 'draft' : 'published';
  const handledListeningMasterRef = useRef(null);
  useEffect(() => {
    if (!handedOffListeningV2MasterId) {
      handledListeningMasterRef.current = null;
      return;
    }
    if (handledListeningMasterRef.current === handedOffListeningV2MasterId) return;
    if (!user?.uid) return;
    handledListeningMasterRef.current = handedOffListeningV2MasterId;
    listeningV2MasterModal.openListeningV2MasterModal(handedOffListeningV2MasterId, handedOffListeningV2MasterMode);
    navigateTo('LOBBY', {}, { force: true, replace: true, reason: 'listening_v2_master_edit_handoff_consumed' });
  }, [handedOffListeningV2MasterId, handedOffListeningV2MasterMode, listeningV2MasterModal.openListeningV2MasterModal, navigateTo, user?.uid]);

  const handleDeleteTest = useCallback(async (test, options = {}) => {
    const source = options.source || 'teacher_materials_test_card';
    const archive = isListeningV2Item(test);
    const verb = archive ? 'archive' : 'delete';
    const isThcs = test.testType === 'THCS-THPT';
    const isWritingTest = test?.testType === 'IELTS' && String(test?.skill || '').toLowerCase() === 'writing';
    const testTitle = isThcs || isWritingTest ? test.metadata?.title : test.title;
    try {
      if (isReadingV2MasterMaterial(test)) {
        const master = await resolveReadingV2MasterModalRecord(test, readingV2CompositionRepository);
        setReadingV2MasterRemoveRequest(master);
        setReadingV2MasterRemoveAcknowledged(false);
        setReadingV2MasterRemoveError(null);
        setReadingV2MasterRemoveStatus('idle');
        trackAction('master_delete_requested', {
          materialId: master?.testMaterialId || master?.materialId || master?.id,
          compositionId: master?.compositionId,
          source,
        });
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

      if (!window.confirm(`Are you sure you want to ${verb} "${testTitle || 'this test'}"?`)) {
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
  }, [deleteTest, readingV2CompositionRepository, refreshTests, trackAction]);

  const handleCancelReadingV2MasterRemove = useCallback(() => {
    setReadingV2MasterRemoveRequest(null);
    setReadingV2MasterRemoveAcknowledged(false);
    setReadingV2MasterRemoveError(null);
    setReadingV2MasterRemoveStatus('idle');
  }, []);

  const handleConfirmReadingV2MasterRemove = useCallback(async ({ includeLinkedPassages }) => {
    const master = readingV2MasterRemoveRequest;
    if (!master || !user?.uid || readingV2MasterRemoveStatus === 'removing') {
      return;
    }

    const passageRefs = getReadingV2MasterPassageRefs(master);
    const nonOwnedRefs = passageRefs.filter((passageRef) => {
      const ownerId = passageRef?.ownerId || master.ownerId;
      return ownerId && ownerId !== user.uid;
    });
    if (includeLinkedPassages && (nonOwnedRefs.length > 0 || !readingV2MasterRemoveAcknowledged)) {
      return;
    }

    setReadingV2MasterRemoveStatus('removing');
    setReadingV2MasterRemoveError(null);

    try {
      if (includeLinkedPassages) {
        trackAction('master_linked_passages_remove_requested', {
          materialId: master.testMaterialId || master.materialId || master.id,
          compositionId: master.compositionId,
          passageCount: passageRefs.length,
          source: 'teacher_materials_master_delete_modal',
        });

        for (const [index, passageRef] of passageRefs.entries()) {
          const archivePassage = toReadingV2MasterArchivePassage(passageRef, master, index);
          if (!archivePassage.materialId || !archivePassage.ownerId) {
            throw new Error('Linked Reading Passage is missing archive identity.');
          }
          await archiveReadingV2PassageMaterial({
            actorUserId: user.uid,
            actorRole: profile?.role === 'super_admin' ? 'super_admin' : 'teacher',
            teacherId: user.uid,
            passage: archivePassage,
            repository: readingV2PassageArchiveRepository,
            usageSummary: {
              usedElsewhere: true,
              usageCategories: ['master'],
            },
            correlationId: `${user.uid}:${master.compositionId || master.testMaterialId}:linked:${archivePassage.materialId}`,
            sourceFeatureId: 'teacher_materials_reading_master_and_linked_passages_removed',
            sourceRoute: '/lobby',
          });
        }
      }

      await removeReadingV2MasterComposition({
        actorUserId: user.uid,
        actorRole: profile?.role === 'super_admin' ? 'super_admin' : 'teacher',
        composition: {
          ...master,
          ownerId: master.ownerId || user.uid,
          testMaterialId: master.testMaterialId || master.materialId || master.id,
          title: getReadingV2MasterTitle(master),
          visibility: master.visibility || 'private',
          testTypeIds: master.testTypeIds || [],
          updatedAt: master.updatedAt || new Date().toISOString(),
          passageRefs,
        },
        repository: readingV2CompositionRepository,
        correlationId: `${user.uid}:${master.compositionId || master.testMaterialId}:remove`,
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
      }));
      setReadingV2MasterRemoveRequest(null);
      setReadingV2MasterRemoveAcknowledged(false);
      setReadingV2MasterRemoveStatus('idle');
      await refreshTests();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to remove Reading V2 master.';
      console.error('Failed to remove Reading V2 master:', error);
      setReadingV2MasterRemoveError(message);
      setReadingV2MasterRemoveStatus('failed');
      logTeacherMaterialsDiagnostic('reading_v2_master_remove_failed', {
        materialId: master.testMaterialId || master.materialId || master.id,
        compositionId: master.compositionId,
        linkedPassagesRequested: includeLinkedPassages,
        message,
      });
    }
  }, [
    profile?.role,
    readingV2CompositionRepository,
    readingV2MasterRemoveAcknowledged,
    readingV2MasterRemoveRequest,
    readingV2MasterRemoveStatus,
    readingV2PassageArchiveRepository,
    refreshTests,
    trackAction,
    user?.uid,
  ]);

  const handleDeleteDraft = useCallback(async (draft) => {
    const draftTitle = draft.metadata?.title || draft?.title || 'Untitled Draft';
    const isListeningDraft = draft?.draftKind === 'listening';
    const confirmMessage = isListeningDraft
      ? `Discard Listening draft "${draftTitle}"?`
      : `Delete draft "${draftTitle}"? This cannot be undone.`;
    if (!window.confirm(confirmMessage)) return;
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
  }, [deleteDraft, trackAction]);

  const handleStartTest = useCallback((testId) => {
    session.startSession(testId, 'test');
  }, [session.startSession]);

  const handleCloneTest = useCallback(async (test) => {
    try {
      const { cloneFromPublicTest } = await import('../services/thcsDraftService');
      const result = await cloneFromPublicTest(test.id, user.uid);
      if (result.success && result.data) {
        navigateTo('TEACHER_THCS_EDIT', { draftId: result.data.draftId }, { reason: 'teacher_lobby_clone_public_test' });
      } else {
        alert('Failed to clone test: ' + (result.error || 'Unknown error'));
      }
    } catch (err) {
      console.error('Clone failed:', err);
      alert('Failed to clone test. Please try again.');
    }
  }, [navigateTo, user?.uid]);

  const handleUseAsIsStartLive = useCallback((test) => {
    modals.closeUseAsIs();
    session.startSession(test.id, 'test');
  }, [modals.closeUseAsIs, session.startSession]);

  const handleUseAsIsAssignHW = useCallback((test) => {
    modals.closeUseAsIs();
    const assignability = resolveTeacherLobbyAssignability(test, { family: 'test' });
    if (!assignability.assignable || !assignability.contentRef) {
      toast.error(homeworkAssignmentReasonMessage(assignability.reasonCode));
      return;
    }
    modals.openHwDialog({
      ...test,
      _assignmentContentRef: assignability.contentRef,
    });
  }, [modals.closeUseAsIs, modals.openHwDialog]);

  const getReadingPassageId = useCallback((passage) => (
    String(passage?.materialId || passage?.id || '')
  ), []);

  const handleToggleMaterialSelection = useCallback((materialId) => {
    if (!materialId) {
      return;
    }

    setSelectedMaterialIds((currentIds) => (
      currentIds.includes(materialId)
        ? currentIds.filter((id) => id !== materialId)
        : [...currentIds, materialId]
    ));
  }, []);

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

  const handleAssignReadingPassage = useCallback((passage, providedAssignability) => {
    const materialId = getReadingPassageId(passage);
    const assignability = providedAssignability || resolveTeacherLobbyAssignability(passage, { family: 'reading_passage' });
    if (!assignability.assignable || !assignability.contentRef) {
      toast.error(homeworkAssignmentReasonMessage(assignability.reasonCode));
      return;
    }

    trackAction('assignReadingPassageHomework', { materialId, source: 'teacher_materials_reading_passage_row' });
    trackAction('teacher_materials_reading_passage_assigned', {
      materialId,
      source: 'teacher_materials_reading_passage_row',
    });
    setReadingPassageHomeworkRequest({
      mode: 'single',
      passages: [passage],
      contentRef: assignability.contentRef,
    });
  }, [getReadingPassageId, trackAction]);

  const handleArchiveReadingPassage = useCallback(async (passage) => {
    const materialId = getReadingPassageId(passage);
    if (!materialId || !user?.uid) {
      return;
    }

    setReadingPassageArchiveRequest(passage);
    setReadingPassageArchiveAcknowledged(false);
    trackAction('reading_passage_removed_from_library_requested', {
      materialId,
      source: 'teacher_materials_reading_passage_row',
    });
  }, [getReadingPassageId, trackAction, user?.uid]);

  const handleCancelArchiveReadingPassage = useCallback(() => {
    setReadingPassageArchiveRequest(null);
    setReadingPassageArchiveAcknowledged(false);
  }, []);

  const getReadingPassageUsageCounts = useCallback((passage) => ({
    masterRefCount: Number(passage?.masterRefCount ?? passage?.usageSummary?.masterRefCount ?? 0),
    bookRefCount: Number(passage?.bookRefCount ?? passage?.usageSummary?.bookRefCount ?? 0),
    activeHomeworkCount: Number(passage?.activeHomeworkCount ?? passage?.usageSummary?.activeHomeworkCount ?? 0),
  }), []);

  const handleConfirmArchiveReadingPassage = useCallback(async () => {
    const passage = readingPassageArchiveRequest;
    const materialId = getReadingPassageId(passage);
    if (!materialId || !user?.uid) {
      return;
    }

    const usageCounts = getReadingPassageUsageCounts(passage);
    const usedElsewhere = usageCounts.masterRefCount > 0 || usageCounts.bookRefCount > 0 || usageCounts.activeHomeworkCount > 0;
    if (usedElsewhere && !readingPassageArchiveAcknowledged) {
      return;
    }

    trackAction('reading_passage_removed_from_library', { materialId, source: 'teacher_materials_reading_passage_row' });
    try {
      await archiveReadingV2PassageMaterial({
        teacherId: user.uid,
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
        repository: readingV2PassageArchiveRepository,
        usageSummary: {
          usedElsewhere,
          usageCategories: [
            usageCounts.masterRefCount ? 'master' : null,
            usageCounts.bookRefCount ? 'book' : null,
            usageCounts.activeHomeworkCount ? 'homework' : null,
          ].filter(Boolean),
        },
      });
      setReadingPassageRows((currentRows) => currentRows.filter((row) => getReadingPassageId(row) !== materialId));
      setSelectedMaterialIds((currentIds) => currentIds.filter((id) => id !== materialId));
      setReadingPassageArchiveRequest(null);
      setReadingPassageArchiveAcknowledged(false);
      trackAction('teacher_materials_reading_passage_archived', {
        materialId,
        source: 'teacher_materials_reading_passage_row',
      });
      logTeacherMaterialsDiagnostic('reading_passage_archived', {
        materialId,
        source: 'teacher_materials_reading_passage_row',
      });
    } catch (error) {
      console.error('Failed to archive Reading Passage:', error);
      setReadingPassageError('Failed to archive Reading Passage.');
      logTeacherMaterialsDiagnostic('reading_passage_archive_failed', {
        materialId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [
    getReadingPassageId,
    getReadingPassageUsageCounts,
    readingPassageArchiveAcknowledged,
    readingPassageArchiveRequest,
    readingV2PassageArchiveRepository,
    trackAction,
    user?.uid,
  ]);

  const handleRestoreReadingPassage = useCallback((passage) => {
    const materialId = getReadingPassageId(passage);
    if (!materialId || !user?.uid) {
      return;
    }
    setReadingPassageRestoreRequest(passage);
    trackAction('reading_passage_restore_requested', {
      materialId,
      source: 'teacher_materials_reading_passage_archive_row',
    });
  }, [getReadingPassageId, trackAction, user?.uid]);

  const handleCancelRestoreReadingPassage = useCallback(() => {
    setReadingPassageRestoreRequest(null);
  }, []);

  const handleConfirmRestoreReadingPassage = useCallback(async (restoreVisibility) => {
    const passage = readingPassageRestoreRequest;
    const materialId = getReadingPassageId(passage);
    if (!materialId || !user?.uid) {
      return;
    }

    try {
      await restoreReadingV2PassageMaterial({
        actorUserId: user.uid,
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
        repository: readingV2PassageArchiveRepository,
        restoreVisibility,
        correlationId: `${user.uid}:${materialId}:${restoreVisibility}:restore`,
        sourceFeatureId: 'teacher_materials_reading_passage_restore',
        sourceRoute: '/lobby',
      });
      setReadingPassageRows((currentRows) => currentRows.filter((row) => getReadingPassageId(row) !== materialId));
      setReadingPassageRestoreRequest(null);
      setReadingPassageScope(restoreVisibility);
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
      setReadingPassageError('Failed to restore Reading Passage.');
      logTeacherMaterialsDiagnostic('reading_passage_restore_failed', {
        materialId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [getReadingPassageId, readingPassageRestoreRequest, readingV2PassageArchiveRepository, trackAction, user?.uid]);

  const addClonedReadingPassageRow = useCallback((result) => {
    setReadingPassageRows((currentRows) => {
      const clonedRow = {
        id: result.material.passageMaterialId,
        materialId: result.material.passageMaterialId,
        ownerId: user?.uid,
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
  }, [getReadingPassageId, user?.uid]);

  const handleCloneReadingV2MasterPassage = useCallback(async ({ master, passageRef }) => {
    if (!user?.uid) {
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
      actorTeacherId: user.uid,
      repository: readingV2CompositionRepository,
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
    getReadingPassageId,
    readingV2CompositionRepository,
    trackAction,
    user?.uid,
  ]);

  const handleCloneReadingV2LibraryPassage = useCallback(async (passage) => {
    if (!user?.uid) {
      return;
    }

    const sourceMaterialId = getReadingPassageId(passage);
    const sourceSnapshotVersionId = passage?.publishedSnapshotVersionId || passage?.currentVersionId;
    if (!sourceMaterialId || !sourceSnapshotVersionId) {
      setReadingPassageError('This Reading Passage is missing a pinned version and cannot be cloned.');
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
        actorTeacherId: user.uid,
        repository: readingV2CompositionRepository,
      });
      addClonedReadingPassageRow(result);
      trackAction('reading_v2_library_passage_cloned', {
        source: 'teacher_materials_reading_passage_row',
        sourceMaterialId,
        clonedMaterialId: result.material.passageMaterialId,
      });
    } catch (error) {
      console.error('Failed to clone Reading Passage:', error);
      setReadingPassageError(error instanceof Error ? error.message : 'Failed to clone Reading Passage.');
    }
  }, [
    addClonedReadingPassageRow,
    getReadingPassageId,
    readingV2CompositionRepository,
    trackAction,
    user?.uid,
  ]);

  const handleSaveReadingV2MasterDraft = useCallback(async (payload) => {
    if (!user?.uid || !payload?.master || payload.mode !== 'draft') {
      return false;
    }

    try {
      const result = await saveReadingV2TeacherSelectedPassageDraft({
        teacherId: user.uid,
        composition: payload.master,
        passages: mapMasterPassageRefsToCompositionInputs(payload.passageRefs),
        repository: readingV2CompositionRepository,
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
    readingV2CompositionRepository,
    refreshDrafts,
    trackAction,
    user?.uid,
  ]);

  const handleResumeReadingV2CompositionDraft = useCallback(async (draftToResume) => {
    const compositionId = draftToResume?.compositionId || draftToResume?.id;
    if (!compositionId) {
      toast.error('Could not open Reading V2 draft.');
      return;
    }

    try {
      const composition = readingV2CompositionRepository?.read
        ? await readingV2CompositionRepository.read(readingV2StoragePaths.fullTestCompositions(compositionId))
        : draftToResume?.composition;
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
    readingV2CompositionRepository,
    refreshDrafts,
    trackAction,
  ]);

  const handlePublishReadingV2MasterEdit = useCallback(async (payload) => {
    if (!user?.uid || !payload?.master) {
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
        teacherId: user.uid,
        composition: payload.master,
        passages: mapMasterPassageRefsToCompositionInputs(payload.passageRefs),
        repository: readingV2CompositionRepository,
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
        setContentFilter('my');
        setSelectedMaterialIds([]);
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
      setReadingPassageError(message);
      toast.error(message);
      trackAction('reading_v2_master_publish_failed', {
        source: 'teacher_lobby_master_modal',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [
    readingV2CompositionRepository,
    refreshDrafts,
    refreshTests,
    trackAction,
    user?.uid,
  ]);

  const handleReadingPassageScopeChange = useCallback((scope) => {
    setReadingPassageScope(scope);
    trackAction('changeReadingPassageScope', {
      scope,
      source: 'teacher_materials_reading_passage_tab',
    });
  }, [trackAction]);

  const handleBookScopeChange = useCallback((scope) => {
    setBookScope(scope);
    trackAction('changeBookScope', { scope, source: 'teacher_materials_book_tab' });
  }, [trackAction]);

  const handleSaveBook = useCallback(async (value) => {
    if (!user?.uid) {
      throw new Error('You must be signed in to create a Book.');
    }

    if (
      value.bookMode === 'pdf' &&
      !isBookActivityRolloutGateEnabled(BOOK_ACTIVITY_ROLLOUT_GATES.create)
    ) {
      throw new Error('PDF Book creation is safely unavailable right now.');
    }

    const createdBook = await createBookDraft(
      {
        ...value,
        bookMode: value.bookMode,
        ownerId: user.uid,
      },
      materialBooksRepository,
      bookValidationContext,
    );
    trackAction('createBook', {
      source: 'teacher_materials_book_modal',
      bookMode: value.bookMode,
      testTypeIds: value.testTypeIds,
      visibility: value.visibility,
    });
    trackAction('teacher_materials_book_created', {
      bookId: createdBook.bookId,
      source: 'teacher_materials_book_modal',
      bookMode: value.bookMode,
      testTypeCount: value.testTypeIds.length,
      visibility: value.visibility,
    });
    toast.success(`Created "${createdBook.title}".`);

    setCreateBookModalOpen(false);
    setContentFilter('book');
    setBookScope(value.visibility === 'private' ? 'private' : 'public');
    setBookListVersion((version) => version + 1);
    setBookEditorBookId(createdBook.bookId);
    setBookEditorIntent(createdBook.bookMode === 'pdf' ? 'create' : 'edit');
    bookEditorLauncherRef.current = null;
    setBookEditorOpen(true);
    trackAction('teacher_materials_book_editor_opened', {
      bookId: createdBook.bookId,
      bookMode: createdBook.bookMode,
      source: 'teacher_materials_book_created',
    });
  }, [bookValidationContext, materialBooksRepository, trackAction, user?.uid]);

  const handleOpenBook = useCallback((book, launcher) => {
    const bookId = book?.bookId || book?.id;
    if (!bookId) {
      return;
    }

    if (!teacherMaterialsCapabilities.canUseMaterialBookEditor) {
      return;
    }

    trackAction('openBook', { bookId, source: 'teacher_materials_book_card' });
    trackAction('teacher_materials_book_editor_opened', { bookId, source: 'teacher_materials_book_card' });
    setContentFilter('book');
    setBookEditorBookId(bookId);
    setBookEditorIntent('edit');
    bookEditorLauncherRef.current = launcher || null;
    setBookEditorOpen(true);
  }, [teacherMaterialsCapabilities.canUseMaterialBookEditor, trackAction]);

  const handleCloseBookEditor = useCallback(() => {
    setBookEditorDirty(false);
    setBookEditorOpen(false);
    setBookEditorIntent('edit');
  }, []);

  const handleOpenBookSuccessor = useCallback((book) => {
    if (!book?.isOwner) {
      return;
    }
    setBookSuccessorPredecessor(book);
    trackAction('teacher_materials_book_successor_opened', {
      bookId: book.bookId || book.id,
      fromMode: book.bookMode || 'materials',
      source: 'teacher_materials_book_card',
    });
  }, [trackAction]);

  const handleCloseBookSuccessor = useCallback(() => {
    if (bookSuccessorPredecessor) {
      trackAction('teacher_materials_book_successor_canceled', {
        bookId: bookSuccessorPredecessor.bookId || bookSuccessorPredecessor.id,
        source: 'teacher_materials_book_successor_modal',
      });
    }
    setBookSuccessorPredecessor(null);
  }, [bookSuccessorPredecessor, trackAction]);

  const handleCreateBookSuccessor = useCallback(async ({ reason, targetMode }) => {
    const predecessor = bookSuccessorPredecessor;
    const predecessorBookId = predecessor?.bookId || predecessor?.id;
    if (!predecessorBookId || !predecessor?.updatedAt) {
      throw new Error('The original Book must be reloaded before changing mode.');
    }

    try {
      const result = await bookSuccessorClient.create({
        predecessorBookId,
        expectedUpdatedAt: predecessor.updatedAt,
        targetMode,
        reason,
        operationId: crypto.randomUUID(),
      });
      trackAction('teacher_materials_book_successor_created', {
        predecessorBookId,
        successorBookId: result.successor.bookId,
        fromMode: predecessor.bookMode || 'materials',
        toMode: targetMode,
        replayed: result.status === 'replayed',
        source: 'teacher_materials_book_successor_modal',
      });
      toast.success(`Created "${result.successor.title}" as a ${targetMode === 'pdf' ? 'PDF source' : 'Materials'} successor.`);
      setBookSuccessorPredecessor(null);
      setContentFilter('book');
      setBookScope('private');
      setBookListVersion((version) => version + 1);
      setBookEditorBookId(result.successor.bookId);
      setBookEditorIntent(targetMode === 'pdf' ? 'create' : 'edit');
      bookEditorLauncherRef.current = null;
      setBookEditorOpen(true);
    } catch (error) {
      trackAction('teacher_materials_book_successor_failed', {
        predecessorBookId,
        fromMode: predecessor.bookMode || 'materials',
        toMode: targetMode,
        source: 'teacher_materials_book_successor_modal',
      });
      toast.error(error instanceof Error ? error.message : 'Could not create the successor Book.');
      throw error;
    }
  }, [bookSuccessorClient, bookSuccessorPredecessor, trackAction]);

  const handleArchiveBook = useCallback(async (book) => {
    const bookId = book?.bookId || book?.id;
    if (!bookId) {
      return;
    }

    if (!window.confirm(`Archive "${book.title || 'this Book'}"?`)) {
      return;
    }

    await updateBookMetadata(
      bookId,
      { status: 'archived' },
      materialBooksRepository,
      bookValidationContext,
    );
    trackAction('archiveBook', { bookId, source: 'teacher_materials_book_card' });
    setBookListVersion((version) => version + 1);
  }, [bookValidationContext, materialBooksRepository, trackAction]);

  const canBulkEditTest = useCallback((item) => {
    if (!user) return false;
    const ownsItem = item.ownerId === user.uid || item.createdBy === user.uid || (!item.ownerId && !item.createdBy);
    return ownsItem || profile?.role === 'super_admin';
  }, [profile?.role, user]);

  const canBulkSelectTest = useCallback((test) => {
    const assignability = resolveTeacherLobbyAssignability(test, { family: 'test' });
    if (contentFilter === 'public') {
      return true;
    }
    const canDeleteFromCurrentScope = contentFilter !== 'public' && canBulkEditTest(test);
    return assignability.assignable || canDeleteFromCurrentScope;
  }, [canBulkEditTest, contentFilter]);

  const canBulkSelectBook = useCallback((book) => Boolean(book?.isOwner), []);

  const selectedMaterialIdSet = useMemo(() => new Set(selectedMaterialIds), [selectedMaterialIds]);

  const selectedTests = useMemo(() => (
    visibleTests.filter((test) => selectedMaterialIdSet.has(getTestSelectionId(test)))
  ), [selectedMaterialIdSet, visibleTests]);

  const selectedDrafts = useMemo(() => (
    visibleDrafts.filter((draft) => selectedMaterialIdSet.has(getDraftSelectionId(draft)))
  ), [selectedMaterialIdSet, visibleDrafts]);

  const selectedReadingPassages = useMemo(() => {
    return readingPassageRows.filter((row) => selectedMaterialIdSet.has(getReadingPassageId(row)));
  }, [getReadingPassageId, readingPassageRows, selectedMaterialIdSet]);

  const selectedBooks = useMemo(() => (
    bookRows.filter((book) => selectedMaterialIdSet.has(getBookSelectionId(book)))
  ), [bookRows, selectedMaterialIdSet]);

  const selectedActiveMaterials = useMemo(() => {
    if (contentFilter === 'my' || contentFilter === 'public') {
      return selectedTests;
    }
    if (contentFilter === 'drafts') {
      return selectedDrafts;
    }
    if (contentFilter === 'reading-passage') {
      return selectedReadingPassages;
    }
    if (contentFilter === 'book') {
      return selectedBooks;
    }
    return [];
  }, [contentFilter, selectedBooks, selectedDrafts, selectedReadingPassages, selectedTests]);

  const selectedTestAssignments = useMemo(() => (
    selectedTests.map((test) => ({
      item: test,
      assignability: resolveTeacherLobbyAssignability(test, { family: 'test' }),
    }))
  ), [selectedTests]);

  const assignableSelectedTests = useMemo(() => (
    selectedTestAssignments.filter(({ assignability }) => assignability.assignable && assignability.contentRef)
  ), [selectedTestAssignments]);

  const selectedDeletableTests = useMemo(() => (
    selectedTests.filter((test) => canBulkEditTest(test))
  ), [canBulkEditTest, selectedTests]);

  const selectedNonDeletableTests = useMemo(() => (
    selectedTests.filter((test) => !canBulkEditTest(test))
  ), [canBulkEditTest, selectedTests]);

  const selectedReadingV2MasterTests = useMemo(() => (
    selectedDeletableTests.filter(isReadingV2MasterMaterial)
  ), [selectedDeletableTests]);

  const selectedSimpleDeletableTests = useMemo(() => (
    selectedDeletableTests.filter((test) => !isReadingV2MasterMaterial(test) && !isListeningV2Item(test))
  ), [selectedDeletableTests]);

  const selectedListeningV2Tests = useMemo(() => (
    selectedDeletableTests.filter(isListeningV2Item)
  ), [selectedDeletableTests]);

  const selectedReadingPassageAssignments = useMemo(() => (
    selectedReadingPassages.map((passage) => ({
      item: passage,
      assignability: resolveTeacherLobbyAssignability(passage, { family: 'reading_passage' }),
    }))
  ), [selectedReadingPassages]);

  const assignableSelectedReadingPassages = useMemo(() => (
    selectedReadingPassageAssignments.filter(({ assignability }) => assignability.assignable && assignability.contentRef)
  ), [selectedReadingPassageAssignments]);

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

  const createTeacherLobbyHomeworkAssignment = useCallback(async (input) => {
    try {
      const assignmentId = await createHomeworkAssignmentViaWorker(input);
      toast.success('Homework assignment created.');
      return assignmentId;
    } catch (error) {
      const reasonCode = error?.reasonCode;
      toast.error(homeworkAssignmentReasonMessage(reasonCode));
      throw error;
    }
  }, []);

  const handleAssignHomework = useCallback((item, providedAssignability) => {
    const assignability = providedAssignability || resolveTeacherLobbyAssignability(item, { family: 'test' });

    if (!assignability.assignable || !assignability.contentRef) {
      toast.error(homeworkAssignmentReasonMessage(assignability.reasonCode));
      return;
    }

    trackAction('assignHomework', {
      materialId: assignability.contentRef.contentId,
      contentKind: assignability.contentRef.contentKind,
      source: 'teacher_lobby_test_row',
    });

    if (assignability.flow === 'thcs') {
      modals.openHwDialog({
        ...item,
        _assignmentContentRef: assignability.contentRef,
      });
      return;
    }

    setStandardHomeworkRequest({
      material: item,
      contentRef: assignability.contentRef,
    });
  }, [modals, trackAction]);

  const handleAssignSelectedTests = useCallback(() => {
    if (selectedTests.length === 0 || assignableSelectedTests.length !== selectedTests.length) {
      toast.error('Only assignable materials can be selected for homework.');
      return;
    }

    trackAction('assignSelectedMaterials', {
      count: selectedTests.length,
      materialKind: 'test',
      source: 'teacher_materials_selection_toolbar',
    });

    if (selectedTests.length > 1) {
      const items = assignableSelectedTests.map(({ item, assignability }) => ({
        kind: 'test',
        item,
        contentRef: assignability.contentRef,
      }));
      bulkNoticeStateRef.current = { items, noticeWarningShown: false };
      setBulkHomeworkItems(items);
      return;
    }

    const { item, assignability } = assignableSelectedTests[0];
    handleAssignHomework(item, assignability);
  }, [assignableSelectedTests, handleAssignHomework, selectedTests.length, trackAction]);

  const handleDeleteSelectedTests = useCallback(async () => {
    if (selectedSimpleDeletableTests.length === 0) {
      return;
    }

    if (selectedSimpleDeletableTests.length === 1) {
      trackAction('deleteSelectedMaterials', {
        count: 1,
        materialKind: 'test',
        source: 'teacher_materials_selection_toolbar',
      });
      const deleteResult = await handleDeleteTest(selectedSimpleDeletableTests[0], {
        source: 'teacher_materials_selection_toolbar',
      });
      if (deleteResult === 'deleted') {
        const deletedId = getTestSelectionId(selectedSimpleDeletableTests[0]);
        setSelectedMaterialIds((currentIds) => currentIds.filter((id) => id !== deletedId));
        await refreshTests();
      }
      return;
    }

    if (!window.confirm(`Delete ${selectedSimpleDeletableTests.length} selected tests? This cannot be undone.`)) {
      return;
    }

    trackAction('deleteSelectedMaterials', {
      count: selectedSimpleDeletableTests.length,
      materialKind: 'test',
      source: 'teacher_materials_selection_toolbar',
    });

    try {
      await Promise.all(selectedSimpleDeletableTests.map((test) => deleteTest(test)));
      const deletedIds = new Set(selectedSimpleDeletableTests.map(getTestSelectionId));
      setSelectedMaterialIds((currentIds) => currentIds.filter((id) => !deletedIds.has(id)));
      await refreshTests();
      toast.success(`Deleted ${selectedSimpleDeletableTests.length} tests.`);
    } catch (error) {
      console.error('Failed to delete selected tests:', error);
      toast.error('Failed to delete selected tests.');
    }
  }, [deleteTest, handleDeleteTest, refreshTests, selectedSimpleDeletableTests, trackAction]);

  const handleReviewSelectedReadingV2MasterRemoval = useCallback(async () => {
    if (selectedReadingV2MasterTests.length === 0) {
      return;
    }

    trackAction('deleteSelectedMaterials', {
      count: selectedReadingV2MasterTests.length,
      materialKind: 'reading-v2-master',
      source: 'teacher_materials_selection_toolbar',
    });
    await handleDeleteTest(selectedReadingV2MasterTests[0], {
      source: 'teacher_materials_selection_toolbar',
    });
  }, [handleDeleteTest, selectedReadingV2MasterTests, trackAction]);

  const handleArchiveSelectedListeningV2Tests = useCallback(async () => {
    if (selectedListeningV2Tests.length === 0) return;
    trackAction('archiveSelectedMaterials', {
      count: selectedListeningV2Tests.length,
      materialKind: 'listening-v2',
      source: 'teacher_materials_selection_toolbar',
    });
    await handleDeleteTest(selectedListeningV2Tests[0], {
      source: 'teacher_materials_selection_toolbar',
    });
  }, [handleDeleteTest, selectedListeningV2Tests, trackAction]);

  const handleDeleteSelectedDrafts = useCallback(async () => {
    if (selectedDrafts.length === 0) {
      return;
    }

    const listeningSelectedCount = selectedDrafts.filter((draft) => draft?.draftKind === 'listening').length;
    const otherSelectedCount = selectedDrafts.length - listeningSelectedCount;
    const confirmPrompt = listeningSelectedCount === selectedDrafts.length
      ? `Discard ${selectedDrafts.length} selected Listening draft${selectedDrafts.length === 1 ? '' : 's'}?`
      : listeningSelectedCount > 0
        ? `Discard ${listeningSelectedCount} Listening draft${listeningSelectedCount === 1 ? '' : 's'} and delete ${otherSelectedCount} other draft${otherSelectedCount === 1 ? '' : 's'}?`
        : `Delete ${selectedDrafts.length} selected draft${selectedDrafts.length === 1 ? '' : 's'}? This cannot be undone.`;

    if (!window.confirm(confirmPrompt)) {
      return;
    }

    trackAction('deleteSelectedMaterials', {
      count: selectedDrafts.length,
      materialKind: 'draft',
      source: 'teacher_materials_selection_toolbar',
    });

    try {
      const outcomes = await Promise.all(selectedDrafts.map(async (draft) => ({
        kind: draft?.draftKind,
        ok: await deleteDraft(draft),
      })));
      const succeeded = outcomes.filter((item) => item.ok);
      const discardedCount = succeeded.filter((item) => item.kind === 'listening').length;
      const deletedCount = succeeded.length - discardedCount;
      setSelectedMaterialIds([]);
      await refreshDrafts();
      if (succeeded.length === selectedDrafts.length) {
        if (discardedCount > 0 && deletedCount > 0) {
          toast.success(`Discarded ${discardedCount} Listening draft${discardedCount === 1 ? '' : 's'} and deleted ${deletedCount} draft${deletedCount === 1 ? '' : 's'}.`);
        } else if (discardedCount > 0) {
          toast.success(`Discarded ${discardedCount} Listening draft${discardedCount === 1 ? '' : 's'}.`);
        } else {
          toast.success(`Deleted ${deletedCount} draft${deletedCount === 1 ? '' : 's'}.`);
        }
      } else if (succeeded.length === 0) {
        const failVerb = listeningSelectedCount === selectedDrafts.length
          ? 'discard selected Listening drafts'
          : listeningSelectedCount > 0
            ? 'remove selected drafts'
            : 'delete selected drafts';
        toast.error(`Could not ${failVerb}. Refresh Drafts and try again.`);
      } else {
        toast.warning(`Removed ${succeeded.length} of ${selectedDrafts.length} selected drafts. Refresh Drafts before retrying.`);
      }
    } catch (error) {
      console.error('Failed to remove selected drafts:', error);
      toast.error('Failed to remove selected drafts.');
    }
  }, [deleteDraft, refreshDrafts, selectedDrafts, trackAction]);

  const handleAssignSelectedReadingPassages = useCallback(() => {
    if (selectedReadingPassages.length === 0) {
      return;
    }

    if (assignableSelectedReadingPassages.length !== selectedReadingPassages.length) {
      toast.error('Only published, student-safe Reading Passages can be assigned.');
      return;
    }

    trackAction('assignSelectedReadingPassages', {
      passageIds: selectedReadingPassages.map((passage) => getReadingPassageId(passage)),
      source: 'teacher_materials_reading_passage_selection_toolbar',
    });
    trackAction('assignSelectedMaterials', {
      count: selectedReadingPassages.length,
      materialKind: 'reading-passage',
      source: 'teacher_materials_selection_toolbar',
    });
    trackAction(
      selectedReadingPassages.length === 1
        ? 'teacher_materials_reading_passage_assigned'
        : 'teacher_materials_reading_passage_set_assigned',
      {
        passageCount: selectedReadingPassages.length,
        source: 'teacher_materials_reading_passage_selection_toolbar',
      },
    );
    if (selectedReadingPassages.length === 1) {
      setReadingPassageHomeworkRequest({
        passages: selectedReadingPassages,
        contentRef: assignableSelectedReadingPassages[0]?.assignability.contentRef,
      });
      return;
    }

    const items = assignableSelectedReadingPassages.map(({ item, assignability }) => ({
      kind: 'reading-passage',
      item,
      contentRef: assignability.contentRef,
    }));
    bulkNoticeStateRef.current = { items, noticeWarningShown: false };
    setBulkHomeworkItems(items);
  }, [assignableSelectedReadingPassages, getReadingPassageId, selectedReadingPassages, trackAction]);

  const handleArchiveSelectedReadingPassages = useCallback(async () => {
    const ownedPassages = selectedReadingPassages.filter((passage) => passage?.isOwner);
    if (ownedPassages.length === 0 || !user?.uid) {
      return;
    }

    if (ownedPassages.length === 1) {
      handleArchiveReadingPassage(ownedPassages[0]);
      return;
    }

    if (!window.confirm(`Remove ${ownedPassages.length} selected Reading Passages from your library? Existing assignments and results stay available from frozen snapshots.`)) {
      return;
    }

    trackAction('archiveSelectedMaterials', {
      count: ownedPassages.length,
      materialKind: 'reading-passage',
      source: 'teacher_materials_selection_toolbar',
    });

    try {
      for (const passage of ownedPassages) {
        const materialId = getReadingPassageId(passage);
        const usageCounts = getReadingPassageUsageCounts(passage);
        const usedElsewhere = usageCounts.masterRefCount > 0 || usageCounts.bookRefCount > 0 || usageCounts.activeHomeworkCount > 0;
        await archiveReadingV2PassageMaterial({
          teacherId: user.uid,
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
          repository: readingV2PassageArchiveRepository,
          usageSummary: {
            usedElsewhere,
            usageCategories: [
              usageCounts.masterRefCount ? 'master' : null,
              usageCounts.bookRefCount ? 'book' : null,
              usageCounts.activeHomeworkCount ? 'homework' : null,
            ].filter(Boolean),
          },
        });
        trackAction('teacher_materials_reading_passage_archived', {
          materialId,
          source: 'teacher_materials_selection_toolbar',
        });
      }

      const archivedIds = new Set(ownedPassages.map(getReadingPassageId));
      setReadingPassageRows((currentRows) => currentRows.filter((row) => !archivedIds.has(getReadingPassageId(row))));
      setSelectedMaterialIds([]);
      toast.success(`Removed ${ownedPassages.length} Reading Passages from library.`);
    } catch (error) {
      console.error('Failed to archive selected Reading Passages:', error);
      toast.error('Failed to remove selected Reading Passages.');
    }
  }, [
    getReadingPassageId,
    getReadingPassageUsageCounts,
    handleArchiveReadingPassage,
    readingV2PassageArchiveRepository,
    selectedReadingPassages,
    trackAction,
    user?.uid,
  ]);

  const handleArchiveSelectedBooks = useCallback(async () => {
    const ownedBooks = selectedBooks.filter((book) => book?.isOwner);
    if (ownedBooks.length === 0) {
      return;
    }

    if (!window.confirm(`Archive ${ownedBooks.length} selected Books?`)) {
      return;
    }

    trackAction('archiveSelectedMaterials', {
      count: ownedBooks.length,
      materialKind: 'book',
      source: 'teacher_materials_selection_toolbar',
    });

    try {
      await Promise.all(ownedBooks.map((book) => (
        updateBookMetadata(
          getBookSelectionId(book),
          { status: 'archived' },
          materialBooksRepository,
          bookValidationContext,
        )
      )));
      ownedBooks.forEach((book) => {
        trackAction('archiveBook', {
          bookId: getBookSelectionId(book),
          source: 'teacher_materials_selection_toolbar',
        });
      });
      setSelectedMaterialIds([]);
      setBookListVersion((version) => version + 1);
      toast.success(`Archived ${ownedBooks.length} Books.`);
    } catch (error) {
      console.error('Failed to archive selected Books:', error);
      toast.error('Failed to archive selected Books.');
    }
  }, [bookValidationContext, materialBooksRepository, selectedBooks, trackAction]);

  const handleCreateFullTestFromSelectedReadingPassages = useCallback(async () => {
    if (isCreatingReadingPassageFullTest || !user?.uid || selectedReadingPassages.length === 0) {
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
        teacherId: user.uid,
        passages: selectedReadingPassages,
        repository: readingV2CompositionRepository,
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
      setSelectedMaterialIds([]);
      setReadingV2ExistingPassageDraftMetadata(null);
      setReadingV2MasterModalState({
        open: true,
        mode: 'draft',
        master: result.draft,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to create Reading full test.';
      console.error('Failed to create Reading full-test composition:', error);
      setReadingPassageFullTestCreateState({
        status: 'failed',
        message,
      });
      logTeacherMaterialsDiagnostic('reading_passage_full_test_composition_failed', {
        passageCount: selectedReadingPassages.length,
        message,
      });
    }
  }, [
    getReadingPassageId,
    isCreatingReadingPassageFullTest,
    readingV2CompositionRepository,
    readingV2ExistingPassageDraftMetadata,
    selectedReadingPassages,
    trackAction,
    user?.uid,
  ]);

  const selectedItemLabel = useMemo(() => {
    if (contentFilter === 'reading-passage') return 'Reading Passages';
    if (contentFilter === 'book') return 'Books';
    if (contentFilter === 'drafts') return 'Drafts';
    if (contentFilter === 'public') return 'public tests';
    return 'tests';
  }, [contentFilter]);

  const bulkSelectionActions = useMemo(() => {
    if (selectedActiveMaterials.length === 0) {
      return [];
    }

    if (contentFilter === 'drafts') {
      const allListening = selectedDrafts.length > 0 && selectedDrafts.every((draft) => draft?.draftKind === 'listening');
      const hasListening = selectedDrafts.some((draft) => draft?.draftKind === 'listening');
      return [
        {
          key: 'delete-selected-drafts',
          label: allListening ? 'Discard selected' : hasListening ? 'Remove selected' : 'Delete selected',
          variant: 'danger',
          iconKind: 'delete',
          onClick: handleDeleteSelectedDrafts,
        },
      ];
    }

    if (contentFilter === 'book') {
      const hasOnlyOwnedBooks = selectedBooks.length > 0 && selectedBooks.every((book) => book?.isOwner);
      return [
        {
          key: 'archive-selected-books',
          label: 'Archive selected',
          variant: 'danger',
          iconKind: 'archive',
          disabled: !hasOnlyOwnedBooks,
          disabledReason: 'Only owned Books can be archived.',
          onClick: handleArchiveSelectedBooks,
        },
      ];
    }

    if (contentFilter === 'reading-passage') {
      const allSelectedAssignable = selectedReadingPassages.length > 0
        && assignableSelectedReadingPassages.length === selectedReadingPassages.length;
      const hasOnlyOwnedPassages = selectedReadingPassages.length > 0
        && selectedReadingPassages.every((passage) => passage?.isOwner);

      return [
        {
          key: 'assign-selected-reading-passages',
          label: 'Assign selected',
          variant: 'primary',
          iconKind: 'assign',
          disabled: !allSelectedAssignable,
          disabledReason: 'Only published, student-safe Reading Passages can be assigned.',
          onClick: handleAssignSelectedReadingPassages,
        },
        {
          key: 'create-full-test-from-selected',
          label: readingPassageFullTestCreateLabel,
          variant: 'secondary',
          iconKind: 'create',
          disabled: isCreatingReadingPassageFullTest,
          disabledReason: 'Creating full test...',
          onClick: handleCreateFullTestFromSelectedReadingPassages,
        },
        {
          key: 'archive-selected-reading-passages',
          label: 'Archive selected',
          variant: 'danger',
          iconKind: 'archive',
          disabled: !hasOnlyOwnedPassages,
          disabledReason: 'Only owned Reading Passages can be archived.',
          onClick: handleArchiveSelectedReadingPassages,
        },
      ];
    }

    const canAssignSelectedTests = selectedTests.length > 0
      && assignableSelectedTests.length === selectedTests.length;
    const selectedSingleTestAssignment = selectedTestAssignments.length === 1
      ? selectedTestAssignments[0]
      : null;
    const assignSelectedTestsDisabledReason = selectedSingleTestAssignment && !selectedSingleTestAssignment.assignability.assignable
        ? homeworkAssignmentReasonMessage(selectedSingleTestAssignment.assignability.reasonCode)
        : 'Select one or more assignable materials to assign homework.';
    const hasReadingV2MasterTests = selectedReadingV2MasterTests.length > 0;
    const hasSimpleDeletableTests = selectedSimpleDeletableTests.length > 0;
    const hasNonDeletableTests = selectedNonDeletableTests.length > 0;

    return [
      {
        key: 'assign-selected-tests',
        label: 'Assign homework',
        variant: 'primary',
        iconKind: 'assign',
        disabled: !canAssignSelectedTests,
        disabledReason: assignSelectedTestsDisabledReason,
        onClick: handleAssignSelectedTests,
      },
      ...(contentFilter === 'my' && hasReadingV2MasterTests ? [
        {
          key: 'review-selected-reading-v2-masters',
          label: 'Review Reading V2 removal',
          variant: 'danger',
          iconKind: 'delete',
          disabled: selectedReadingV2MasterTests.length > 1,
          disabledReason: 'Select one Reading V2 master at a time so linked-passage choices stay explicit.',
          onClick: handleReviewSelectedReadingV2MasterRemoval,
        },
      ] : []),
      ...(contentFilter === 'my' && hasSimpleDeletableTests ? [
        {
          key: 'delete-selected-tests',
          label: hasReadingV2MasterTests ? 'Delete simple selected' : 'Delete selected',
          variant: 'danger',
          iconKind: 'delete',
          onClick: handleDeleteSelectedTests,
        },
      ] : []),
      ...(contentFilter === 'my' && selectedListeningV2Tests.length ? [
        {
          key: 'archive-selected-listening-v2-tests',
          label: 'Review Listening V2 archive',
          variant: 'danger',
          iconKind: 'archive',
          disabled: selectedListeningV2Tests.length > 1,
          disabledReason: 'Select one Listening V2 test at a time so linked derived Part choices stay explicit.',
          onClick: handleArchiveSelectedListeningV2Tests,
        },
      ] : []),
      ...(contentFilter === 'my' && hasNonDeletableTests ? [
        {
          key: 'delete-unavailable-tests',
          label: `${selectedNonDeletableTests.length} cannot be deleted`,
          variant: 'secondary',
          iconKind: 'delete',
          disabled: true,
          disabledReason: 'Only owned materials can be deleted.',
        },
      ] : []),
    ];
  }, [
    assignableSelectedReadingPassages.length,
    assignableSelectedTests.length,
    contentFilter,
    handleArchiveSelectedBooks,
    handleArchiveSelectedListeningV2Tests,
    handleArchiveSelectedReadingPassages,
    handleAssignSelectedReadingPassages,
    handleAssignSelectedTests,
    handleCreateFullTestFromSelectedReadingPassages,
    handleDeleteSelectedDrafts,
    handleDeleteSelectedTests,
    handleReviewSelectedReadingV2MasterRemoval,
    isCreatingReadingPassageFullTest,
    readingPassageFullTestCreateLabel,
    selectedActiveMaterials.length,
    selectedBooks,
    selectedListeningV2Tests.length,
    selectedNonDeletableTests.length,
    selectedReadingPassages,
    selectedReadingV2MasterTests,
    selectedSimpleDeletableTests.length,
    selectedTestAssignments,
    selectedTests,
  ]);

  const toReadingPassageHomeworkCandidate = useCallback((passage) => ({
    materialId: getReadingPassageId(passage),
    title: passage?.title || 'Untitled Reading Passage',
    questionCount: passage?.questionCount ?? 0,
    testTypeIds: passage?.testTypeIds ?? passage?.testTypes?.map((testType) => testType.testTypeId) ?? [],
    sourceOrderDisplay: passage?.sourceOrderDisplay,
    sourceFullTestTitle: passage?.sourceFullTestTitle,
    publishedSnapshotVersionId: passage?.publishedSnapshotVersionId ?? passage?.metadata?.publishedSnapshotVersionId,
    hasStudentSafeProjection: passage?.hasStudentSafeProjection === true,
    accessible: passage?.accessible === true &&
      Boolean(passage?.publishedSnapshotVersionId ?? passage?.metadata?.publishedSnapshotVersionId) &&
      passage?.hasStudentSafeProjection === true &&
      passage?.archived !== true,
    archived: passage?.archived === true,
  }), [getReadingPassageId]);

  const enqueueBulkHomeworkNotice = useCallback((homeworkId, noticeState) => {
    bulkHomeworkNoticeChain.current = bulkHomeworkNoticeChain.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const result = await notifyCommittedEvent({ eventKind: 'thcs-homework-assigned', homeworkId });
          const incomplete = result?.status === 'failed' || result?.status === 'unknown'
            || Number(result?.failed) > 0 || Number(result?.unknown) > 0 || Number(result?.unattempted) > 0;
          if (incomplete && !noticeState.noticeWarningShown) {
            noticeState.noticeWarningShown = true;
            toast.warning('Some student homework notices could not be delivered.');
          }
        } catch (error) {
          if (!noticeState.noticeWarningShown) {
            noticeState.noticeWarningShown = true;
            toast.warning('Some student homework notices could not be delivered.');
          }
          console.warn('[Homework] Assignment notification failed:', error);
        }
      });
  }, []);

  const mapBulkHomeworkItemToModalProps = useCallback((currentItem) => {
    if (currentItem.kind === 'reading-passage') {
      return {
        preselectedReadingPassage: toReadingPassageHomeworkCandidate(currentItem.item),
        preselectedContentRef: currentItem.contentRef,
        preselectedMaterialFilter: 'reading-passage',
      };
    }

    return {
      preselectedMaterialId: currentItem.contentRef.contentId,
      preselectedMaterial: toTeacherLobbyHomeworkMaterial(currentItem.item, currentItem.contentRef),
      preselectedMaterialFilter: currentItem.contentRef.contentKind === 'thcs_test'
        ? 'thcs-test'
        : 'test',
      preselectedContentRef: currentItem.contentRef,
    };
  }, [toReadingPassageHomeworkCandidate]);

  const homeworkFlowIntent = useMemo(() => {
    if (readingPassageHomeworkRequest) {
      return {
        kind: 'material',
        readingPassage: toReadingPassageHomeworkCandidate(
          readingPassageHomeworkRequest.passages[0],
        ),
        contentRef: readingPassageHomeworkRequest.contentRef,
        createHomeworkAssignment: readingPassageHomeworkRequest.contentRef
          ? createTeacherLobbyHomeworkAssignment
          : undefined,
      };
    }

    if (standardHomeworkRequest?.contentRef) {
      return {
        kind: 'material',
        materialId: standardHomeworkRequest.contentRef.contentId,
        material: toTeacherLobbyHomeworkMaterial(
          standardHomeworkRequest.material,
          standardHomeworkRequest.contentRef,
        ),
        materialFilter: standardHomeworkRequest.contentRef.contentKind === 'thcs_test'
          ? 'thcs-test'
          : 'test',
        contentRef: standardHomeworkRequest.contentRef,
        createHomeworkAssignment: createTeacherLobbyHomeworkAssignment,
      };
    }

    if (bulkHomeworkItems && bulkHomeworkItems.length > 0) {
      const noticeState = bulkNoticeStateRef.current.items === bulkHomeworkItems
        ? bulkNoticeStateRef.current
        : { items: bulkHomeworkItems, noticeWarningShown: false };
      bulkNoticeStateRef.current = noticeState;

      return {
        kind: 'batch',
        items: bulkHomeworkItems,
        mapItemToModalProps: mapBulkHomeworkItemToModalProps,
        submitItem: (input) => createTeacherLobbyHomeworkAssignment(input),
        onItemCommitted: (homeworkId, input) => {
          if (input.materialType === 'thcs-test') {
            enqueueBulkHomeworkNotice(homeworkId, noticeState);
          }
        },
      };
    }

    if (modals.state.hwDialog.show && modals.state.hwDialog.test) {
      const thcsItem = modals.state.hwDialog.test;
      const thcsContentRef = thcsItem._assignmentContentRef || {
        contentKind: 'thcs_test',
        contentId: thcsItem.id,
        title: thcsItem.metadata?.title || thcsItem.title || 'Untitled THCS Test',
      };
      return {
        kind: 'material',
        materialId: thcsContentRef.contentId,
        material: toTeacherLobbyHomeworkMaterial(thcsItem, thcsContentRef),
        materialFilter: 'thcs-test',
        contentRef: thcsContentRef,
        createHomeworkAssignment: createTeacherLobbyHomeworkAssignment,
      };
    }

    return null;
  }, [
    bulkHomeworkItems,
    createTeacherLobbyHomeworkAssignment,
    enqueueBulkHomeworkNotice,
    mapBulkHomeworkItemToModalProps,
    modals.state.hwDialog.show,
    modals.state.hwDialog.test,
    readingPassageHomeworkRequest,
    standardHomeworkRequest,
    toReadingPassageHomeworkCandidate,
  ]);

  const handleHomeworkFlowFinish = useCallback((result) => {
    if (readingPassageHomeworkRequest) {
      setReadingPassageHomeworkRequest(null);
      if (result.status === 'committed') {
        setSelectedMaterialIds([]);
      }
      return;
    }

    if (standardHomeworkRequest) {
      setStandardHomeworkRequest(null);
      return;
    }

    if (bulkHomeworkItems) {
      if (result.status === 'committed') {
        toast.success(`Created ${bulkHomeworkItems.length} homework assignments.`);
        setSelectedMaterialIds([]);
      }
      setBulkHomeworkItems(null);
      return;
    }

    if (modals.state.hwDialog.show) {
      modals.closeHwDialog();
    }
  }, [
    bulkHomeworkItems,
    modals,
    readingPassageHomeworkRequest,
    standardHomeworkRequest,
  ]);

  // ---------- Helpers ----------
  const isOwner = useCallback((item) => {
    if (!user) return false;
    return item.ownerId === user.uid || item.createdBy === user.uid || (!item.ownerId && !item.createdBy);
  }, [user]);

  const canEdit = useCallback((item) => {
    return isOwner(item) || profile?.role === 'super_admin';
  }, [isOwner, profile]);

  const handleMaterialListActionError = useCallback((error) => {
    console.error('Material list action failed:', error);
    toast.error(error instanceof Error ? error.message : 'Material action failed.');
  }, []);

  const materialListRows = visibleTests.map((test, index) => buildTestMaterialListRow(test, {
    index,
    canEdit: canEdit(test),
    isOwner: isOwner(test),
    isPublicLibrary: contentFilter === 'public',
    selectable: canBulkSelectTest(test),
    selected: selectedMaterialIdSet.has(getTestSelectionId(test)),
    handlers: {
      onEdit: handleEditTest,
      onPreview: handlePreviewListeningV2Test,
      onDelete: handleDeleteTest,
      onStartTest: handleStartTest,
      onUseAsIs: modals.openUseAsIs,
      onClone: handleCloneTest,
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
      onCloneReadingPassage: handleCloneReadingV2LibraryPassage,
      onArchiveReadingPassage: handleArchiveReadingPassage,
      onRestoreReadingPassage: handleRestoreReadingPassage,
      onToggleReadingPassageSelection: handleToggleReadingPassageSelection,
    },
  }));
  const createLabel = contentFilter === 'book' ? 'Create New Book' : 'Create New Test';
  const showCreateButton = contentFilter !== 'reading-passage';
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
    trackAction('teacher_materials_load_more', { tab: contentFilter, testTypeId: activeTestTypeId, source });
    if (contentFilter === 'drafts') void loadMoreDrafts();
    else if (contentFilter === 'reading-passage') setReadingPageRequest({ key: readingQueryKey, cursor: readingCursor });
    else if (contentFilter === 'book') setBookPageRequest({ key: bookQueryKey, cursor: bookCursor });
    else void loadMoreTests();
  };

  // ---------- Render ----------
  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #faf5ff 0%, #f0f9ff 25%, #f0fdfa 50%, #fff7ed 75%, #faf5ff 100%)',
      backgroundAttachment: 'fixed',
    }}>
      <TeacherHeader
        pageTitle="Materials"
        userId={user?.uid}
        userRole={profile?.role}
        userDisplayName={profile?.displayName || user?.displayName || user?.email}
        userEmail={profile?.email || user?.email}
        userAvatarUrl={profile?.avatarUrl || profile?.photoURL || user?.photoURL}
        onLogout={handleLogout}
      />

      <main>
          {/* Session Loading State */}
          {sessionCode && session.sessionLoading && (
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              justifyContent: 'center', minHeight: '50vh', gap: '1rem',
            }}>
              <div style={{
                width: '48px', height: '48px',
                border: '4px solid rgba(139, 92, 246, 0.2)',
                borderTop: '4px solid #8b5cf6',
                borderRadius: '50%',
                animation: 'spin 1s linear infinite',
              }} />
              <p style={{ color: '#64748b', fontSize: '1rem' }}>Loading session {sessionCode}...</p>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
            </div>
          )}

          {/* Session Error State */}
          {sessionCode && session.sessionError && !session.sessionLoading && (
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              justifyContent: 'center', minHeight: '50vh', gap: '1rem',
            }}>
              <div style={{ fontSize: '3rem' }}>⚠️</div>
              <h2 style={{ color: '#ef4444', fontSize: '1.25rem', fontWeight: 600 }}>{session.sessionError}</h2>
              <p style={{ color: '#64748b' }}>Redirecting to session management...</p>
            </div>
          )}

          {/* Main Content */}
          {(!sessionCode || (!session.sessionLoading && !session.sessionError)) && (
            <div style={{ maxWidth: '1400px', margin: '0 auto', padding: '2rem 1rem' }}>
              {/* Page Header */}
              <div
                className="teacher-lobby-page-header"
                style={{ animation: 'slideDown 0.5s ease-out' }}
              >
                <div className="teacher-lobby-page-subhead">
                  <div className="teacher-lobby-title-block">
                    <h1 style={{ fontSize: '2.5rem', fontWeight: '800', marginBottom: '0.5rem', color: '#1e293b' }}>
                      Test Dashboard
                    </h1>
                    <p className="teacher-lobby-page-subtitle">
                      Manage your tests and start formal assessment sessions
                    </p>
                  </div>
                  <div className="teacher-lobby-header-controls" aria-label="Teacher Materials controls">
                    <div className="teacher-lobby-test-type-dock">
                      <TestTypeBlockModule
                        testTypes={testTypeConfigs}
                        pinnedTestTypeIds={pinnedTestTypeIds}
                        activeTestTypeId={activeTestTypeId}
                        onActiveTestTypeChange={handleActiveTestTypeChange}
                        onOpenPreferences={handleOpenTestTypePreferences}
                      />
                    </div>
                    <div className="teacher-lobby-content-tab-dock">
                      <ContentTabs
                        activeTab={contentFilter}
                        onTabChange={handleContentFilterChange}
                        capabilities={teacherMaterialsCapabilities}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Session Banner */}
              <SessionBanner
                sessionCode={sessionCode}
                sessionData={session.sessionData}
                onBackToSessions={() => navigateTo('SESSIONS', {}, { reason: 'lobby_back_to_sessions' })}
                onReturnToMonitor={(code) => navigateTo('TEACHER_TEST_MONITOR', { sessionCode: code }, { reason: 'lobby_return_monitor' })}
              />

              {[teacherMaterialsNotice].filter(Boolean).map((notice) => (
                <div className="teacher-materials-route-notice" role="status" key={notice}>
                  {notice}
                </div>
              ))}

              {/* Drafts Tab */}
              {contentFilter === 'listening-part' ? (
                <ListeningPartsPanel
                  ownerId={user?.uid}
                  testTypeId={activeTestTypeId}
                  onOpenMasterDraftModal={(testId) => listeningV2MasterModal.openListeningV2MasterModal(testId, 'draft')}
                />
              ) : contentFilter === 'drafts' ? (
                <div>
                  <Card
                    variant="glass"
                    hover={false}
                    className="teacher-materials-search-card"
                  >
                    <CardBody className="teacher-materials-search-card__body">
                      <SearchFilterBar
                        searchTerm={searchTerm}
                        onSearchChange={setSearchTerm}
                        contentFilter={contentFilter}
                        testTypeFilter={testTypeFilter}
                        draftKindFilter={draftKindFilter}
                        onDraftKindFilterChange={(value) => {
                          setDraftKindFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'draftKind', value });
                        }}
                        thcsGradeFilter={thcsGradeFilter}
                        onThcsGradeFilterChange={(value) => {
                          setThcsGradeFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'grade', value });
                        }}
                        thcsExamTypeFilter={thcsExamTypeFilter}
                        onThcsExamTypeFilterChange={(value) => {
                          setThcsExamTypeFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'exam', value });
                        }}
                        onCreateNew={handleOpenCreateAction}
                        showCreateButton
                      />
                    </CardBody>
                  </Card>

                  {!draftsLoading && !draftsError && (drafts.length > 0 || draftKindFilter !== 'all' || searchTerm.trim()) && (
                    <div className="teacher-drafts-summary-bar">
                      <span className="teacher-drafts-summary-bar__count">
                        {draftKindFilter !== 'all' || searchTerm.trim()
                          ? `Showing ${visibleDrafts.length} of ${drafts.length} loaded draft${drafts.length === 1 ? '' : 's'}`
                          : `${visibleDrafts.length} draft${visibleDrafts.length === 1 ? '' : 's'} loaded`}
                      </span>
                      {(draftKindFilter !== 'all' || searchTerm.trim()) && (
                        <button
                          type="button"
                          className="teacher-drafts-summary-bar__clear"
                          onClick={() => {
                            setDraftKindFilter('all');
                            setSearchTerm('');
                            trackAction('teacher_materials_context_filter_changed', { filter: 'draftKind', value: 'all' });
                          }}
                        >
                          Clear filters
                        </button>
                      )}
                    </div>
                  )}

                  {draftsPartialError && !draftsLoading && !draftsError && (
                    <div className="teacher-drafts-partial-warning" role="status">
                      <AlertTriangleIcon size={16} aria-hidden="true" />
                      <span>Some draft sources could not load: {draftsPartialError}</span>
                      <Button variant="secondary" size="sm" onClick={() => void refreshDrafts()}>
                        Retry
                      </Button>
                    </div>
                  )}

                  <MaterialSelectionToolbar
                    selectedCount={selectedActiveMaterials.length}
                    itemLabel={selectedItemLabel}
                    actions={bulkSelectionActions}
                  />

                  {draftsLoading ? (
                    <div style={{ display: 'flex', justifyContent: 'center', padding: '3rem' }}>
                      <div style={{
                        width: '40px', height: '40px',
                        border: '4px solid rgba(79, 70, 229, 0.16)',
                        borderTop: '4px solid #4f46e5',
                        borderRadius: '50%',
                        animation: 'spin 1s linear infinite',
                      }} />
                    </div>
                  ) : draftsError ? (
                    <Card variant="default" hover={false} className="teacher-drafts-state-card">
                      <div className="teacher-drafts-state-card__icon teacher-drafts-state-card__icon--error">
                        <AlertTriangleIcon size={24} aria-hidden="true" />
                      </div>
                      <h3 className="teacher-drafts-state-card__title">Could not load drafts</h3>
                      <p className="teacher-drafts-state-card__message">{draftsError}</p>
                      <Button variant="primary" size="sm" onClick={() => void refreshDrafts()}>
                        Retry
                      </Button>
                    </Card>
                  ) : visibleDrafts.length === 0 ? (
                    <Card variant="default" hover={false} className="teacher-drafts-state-card">
                      <div className="teacher-drafts-state-card__icon">
                        <FileIcon size={24} aria-hidden="true" />
                      </div>
                      <h3 className="teacher-drafts-state-card__title">
                        {draftKindFilter !== 'all' || searchTerm.trim() ? 'No matching drafts' : 'No drafts yet'}
                      </h3>
                      <p className="teacher-drafts-state-card__message">
                        {draftKindFilter !== 'all' || searchTerm.trim()
                          ? 'Try adjusting your search or draft type filter.'
                          : 'Drafts you save while creating IELTS Reading, IELTS Listening, IELTS Writing, or THCS-THPT tests will appear here.'}
                      </p>
                      {draftKindFilter !== 'all' || searchTerm.trim() ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setDraftKindFilter('all');
                            setSearchTerm('');
                            trackAction('teacher_materials_context_filter_changed', { filter: 'draftKind', value: 'all' });
                          }}
                        >
                          Clear filters
                        </Button>
                      ) : (
                        <Button variant="primary" size="sm" onClick={handleOpenCreateAction}>
                          Create New Test
                        </Button>
                      )}
                    </Card>
                  ) : (
                    <div
                      className="teacher-drafts-grid"
                      onMouseEnter={() => {
                        if (visibleDrafts.some((draft) => draft?.draftKind === 'listening-v2')) {
                          prefetchListeningV2Studio();
                        }
                      }}
                      onFocus={() => {
                        if (visibleDrafts.some((draft) => draft?.draftKind === 'listening-v2')) {
                          prefetchListeningV2Studio();
                        }
                      }}
                    >
                      {visibleDrafts.map((draft, index) => (
                        <DraftCard
                          key={`${draft.draftKind || 'thcs'}:${draft.id}`}
                          draft={draft}
                          index={index}
                          selection={{
                            checked: selectedMaterialIdSet.has(getDraftSelectionId(draft)),
                            label: `Select ${draft.metadata?.title || draft?.title || 'Untitled Draft'}`,
                            onChange: () => handleToggleDraftSelection(draft),
                          }}
                          onResume={(draftToResume) => {
                            if (draftToResume?.draftKind === 'listening') {
                              trackAction('editTest', {
                                source: 'teacher_lobby_draft_card',
                                draftId: draftToResume.id,
                                draftKind: 'listening',
                                skill: 'Listening',
                              });
                              navigateTo('CREATE_TEST', {}, {
                                search: new URLSearchParams({ skill: 'Listening', draft: draftToResume.id }).toString(),
                                reason: 'teacher_lobby_resume_listening_draft',
                              });
                              return;
                            }
                            if (draftToResume?.draftKind === 'writing') {
                              openWritingDraftEditor(draftToResume, 'teacher_lobby_draft_card');
                              return;
                            }
                            if (draftToResume?.draftKind === 'listening-v2') {
                              trackAction('resumeListeningV2Draft', { materialId: draftToResume.id });
                              if (draftToResume.listeningV2Collection) {
                                listeningV2MasterModal.openListeningV2MasterModal(draftToResume.id, 'draft');
                                return;
                              }
                              navigateTo('TEACHER_LISTENING_V2_DRAFT', { testId: draftToResume.id }, {
                                reason: 'teacher_lobby_resume_listening_v2_draft', state: { listeningV2StudioKind: 'scratch' },
                              });
                              return;
                            }
                            if (draftToResume?.draftKind === 'reading-v2-composition') {
                              void handleResumeReadingV2CompositionDraft(draftToResume);
                              return;
                            }
                            navigateTo('TEACHER_THCS_EDIT', { draftId: draftToResume.id }, { reason: 'teacher_lobby_resume_thcs_draft' });
                          }}
                          onDelete={handleDeleteDraft}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                /* Tests Tab (My Content / Public Library) */
                <>
                  <Card
                    variant="glass"
                    hover={false}
                    className="teacher-materials-search-card"
                    style={{ animation: 'slideUp 0.5s ease-out 0.1s backwards' }}
                  >
                    <CardBody className="teacher-materials-search-card__body">
                      <SearchFilterBar
                        searchTerm={searchTerm}
                        onSearchChange={setSearchTerm}
                        contentFilter={contentFilter}
                        testTypeFilter={testTypeFilter}
                        activeTestTypeId={activeTestTypeId}
                        skillFilter={skillFilter}
                        onSkillFilterChange={(value) => {
                          setSkillFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'skill', value });
                        }}
                        visibilityFilter={visibilityFilter}
                        onVisibilityFilterChange={(value) => {
                          setVisibilityFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'visibility', value });
                        }}
                        thcsGradeFilter={thcsGradeFilter}
                        onThcsGradeFilterChange={(value) => {
                          setThcsGradeFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'grade', value });
                        }}
                        thcsExamTypeFilter={thcsExamTypeFilter}
                        onThcsExamTypeFilterChange={(value) => {
                          setThcsExamTypeFilter(value);
                          trackAction('teacher_materials_context_filter_changed', { filter: 'exam', value });
                        }}
                        onCreateNew={handleOpenCreateAction}
                        createLabel={createLabel}
                        showCreateButton={showCreateButton}
                        visibilityScope={
                          contentFilter === 'reading-passage'
                            ? readingPassageScope
                            : contentFilter === 'book'
                              ? bookScope
                              : undefined
                        }
                        onVisibilityScopeChange={
                          contentFilter === 'reading-passage'
                            ? handleReadingPassageScopeChange
                            : contentFilter === 'book'
                              ? handleBookScopeChange
                              : undefined
                        }
                        visibilityLabel={
                          contentFilter === 'reading-passage'
                            ? 'Reading Passage visibility'
                            : contentFilter === 'book'
                              ? 'Book visibility'
                              : undefined
                        }
                        visibilityScopeOptions={
                          contentFilter === 'reading-passage'
                            ? [
                                { value: 'private', label: 'Private' },
                                { value: 'public', label: 'Public' },
                                { value: 'archived', label: 'Archive' },
                              ]
                            : undefined
                        }
                      />
                    </CardBody>
                  </Card>

                  <MaterialSelectionToolbar
                    selectedCount={selectedActiveMaterials.length}
                    itemLabel={selectedItemLabel}
                    actions={bulkSelectionActions}
                    error={contentFilter === 'reading-passage' ? readingPassageFullTestCreateError : null}
                  />

                  {/* Content Loading */}
                  {contentFilter === 'reading-passage' ? (
                    readingPassageLoading ? (
                      <div style={{
                        display: 'flex', justifyContent: 'center', alignItems: 'center',
                        padding: '4rem', flexDirection: 'column', gap: '1rem',
                      }}>
                        <div style={{
                          width: '48px', height: '48px',
                          border: '4px solid rgba(139, 92, 246, 0.2)',
                          borderTop: '4px solid #8b5cf6',
                          borderRadius: '50%',
                          animation: 'spin 1s linear infinite',
                        }} />
                        <p style={{ color: '#64748b' }}>Loading Reading Passages...</p>
                      </div>
                    ) : readingPassageError ? (
                      <Card variant="glass" style={{ padding: '3rem', textAlign: 'center', marginTop: '1.5rem' }}>
                        <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#991b1b', marginBottom: '0.5rem' }}>
                          Reading Passages unavailable
                        </h3>
                        <p style={{ color: '#64748b' }}>{readingPassageError}</p>
                      </Card>
                    ) : readingPassageRows.length === 0 ? (
                      <Card variant="glass" style={{ padding: '3rem', textAlign: 'center', marginTop: '1.5rem' }}>
                        <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', marginBottom: '0.5rem' }}>
                          {readingHasMore ? 'No matches in loaded Reading Passages' : 'No Reading Passages found'}
                        </h3>
                        <p style={{ color: '#64748b' }}>
                            {hasMaterialSearch ? 'Try another search or Test Type.' : 'Passages will appear after Reading V2 full tests are published or imported.'}
                        </p>
                      </Card>
                    ) : (
                      <div
                        onMouseEnter={prefetchReadingV2Studio}
                        onFocus={prefetchReadingV2Studio}
                      >
                        <MaterialListView
                          showLoadedCount={false}
                          rows={readingPassageListRows}
                          itemLabel="Reading Passages"
                        />
                      </div>
                    )
                  ) : contentFilter === 'book' ? (
                    bookLoading ? (
                      <div style={{
                        display: 'flex', justifyContent: 'center', alignItems: 'center',
                        padding: '4rem', flexDirection: 'column', gap: '1rem',
                      }}>
                        <div style={{
                          width: '48px', height: '48px',
                          border: '4px solid rgba(139, 92, 246, 0.2)',
                          borderTop: '4px solid #8b5cf6',
                          borderRadius: '50%',
                          animation: 'spin 1s linear infinite',
                        }} />
                        <p style={{ color: '#64748b' }}>Loading Books...</p>
                      </div>
                    ) : bookError ? (
                      <Card variant="glass" style={{ padding: '3rem', textAlign: 'center', marginTop: '1.5rem' }}>
                        <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#991b1b', marginBottom: '0.5rem' }}>
                          Books unavailable
                        </h3>
                        <p style={{ color: '#64748b' }}>{bookError}</p>
                      </Card>
                    ) : (
                      <BookCardGrid
                        books={bookRows}
                        emptyTitle={bookHasMore ? 'No matches in loaded Books' : hasMaterialSearch ? 'No matching Books' : bookScope === 'public' ? 'No public Books found' : 'No Books yet'}
                        emptyDescription={hasMaterialSearch ? 'Try another search or Test Type.' : bookScope === 'public' ? 'No public Books match this view.' : 'Create a Book draft to start organizing materials.'}
                        canOpenBookEditor={teacherMaterialsCapabilities.canUseMaterialBookEditor}
                        selectedBookIds={selectedMaterialIds}
                        isBookSelectable={canBulkSelectBook}
                        onToggleBookSelection={handleToggleBookSelection}
                        onOpenBook={handleOpenBook}
                        onCreateSuccessor={handleOpenBookSuccessor}
                        onArchiveBook={handleArchiveBook}
                      />
                    )
                  ) : contentLoading ? (
                    <div style={{
                      display: 'flex', justifyContent: 'center', alignItems: 'center',
                      padding: '4rem', flexDirection: 'column', gap: '1rem',
                    }}>
                      <div style={{
                        width: '48px', height: '48px',
                        border: '4px solid rgba(139, 92, 246, 0.2)',
                        borderTop: '4px solid #8b5cf6',
                        borderRadius: '50%',
                        animation: 'spin 1s linear infinite',
                      }} />
                      <p style={{ color: '#64748b' }}>Loading materials...</p>
                    </div>
                  ) : contentError ? (
                    <Card variant="glass" style={{ padding: '3rem', textAlign: 'center', marginTop: '1.5rem' }}>
                      <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#991b1b', marginBottom: '0.5rem' }}>
                        Materials unavailable
                      </h3>
                      <p style={{ color: '#64748b' }}>{contentError}</p>
                    </Card>
                  ) : visibleTests.length === 0 ? (
                    <Card variant="glass" style={{ padding: '3rem', textAlign: 'center', marginTop: '1.5rem' }}>
                      <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>
                        {contentFilter === 'public' ? '🌐' : '📝'}
                      </div>
                      <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', marginBottom: '0.5rem' }}>
                        {testsHasMore ? 'No matches in loaded materials' : hasAssessmentFilters ? 'No matching materials' : contentFilter === 'public' ? 'No public materials found' : 'No materials yet'}
                      </h3>
                      <p style={{ color: '#64748b' }}>
                        {hasAssessmentFilters ? 'Try another search or filter.' : contentFilter === 'public'
                          ? 'No public materials match this view.'
                          : 'Create your first material to get started.'}
                      </p>
                    </Card>
                  ) : (
                    <div
                      onMouseEnter={() => {
                        if (visibleTests.some(isListeningV2Item)) {
                          prefetchListeningV2Studio();
                        }
                        if (visibleTests.some((item) => item?.deliveryEngine === 'reading-v2')) {
                          prefetchReadingV2Studio();
                        }
                      }}
                      onFocus={() => {
                        if (visibleTests.some(isListeningV2Item)) {
                          prefetchListeningV2Studio();
                        }
                        if (visibleTests.some((item) => item?.deliveryEngine === 'reading-v2')) {
                          prefetchReadingV2Studio();
                        }
                      }}
                    >
                      <MaterialListView
                        showLoadedCount={false}
                        rows={materialListRows}
                        itemLabel={contentFilter === 'public' ? 'public materials' : 'materials'}
                      />
                    </div>
                  )}
                </>
              )}
              {contentFilter !== 'listening-part' && !currentUnavailable && (currentCount > 0 || currentHasMore) && (
                <MaterialPagination count={currentCount} hasMore={currentHasMore}
                  loading={currentLoadingMore} scopeKey={paginationScopeKey} onLoadMore={handleLoadMore} />
              )}
            </div>
          )}
      </main>

        {/* ===== Modals ===== */}

        {/* Class Selection Modal */}
        <ClassSelectionModal
          opened={session.showClassModal}
          onClose={session.cancelSession}
          onConfirm={session.confirmSession}
          classes={session.classes}
          selectedClassId={session.selectedClassId}
          onClassChange={session.setSelectedClassId}
          isListening={session.pendingSession?.isListening}
          selectedAudioMode={session.selectedAudioMode}
          onAudioModeChange={(mode) => {
            session.setSelectedAudioMode(mode);
            session.setShowAudioModeError(false);
          }}
          lastUsedAudioMode={session.lastUsedAudioMode}
          showAudioModeError={session.showAudioModeError}
          examMode={session.examMode}
          onExamModeChange={session.setExamMode}
        />

        {/* IELTS Test Editor — legacy quiz editor removed (no legacy quiz items, PRD-0033) */}
        {modals.state.editTest.show && modals.state.editTest.test && (
          <Suspense fallback={<OverlayLoader label="Loading IELTS editor..." />}>
            <TestEditor
              show={modals.state.editTest.show}
              handleClose={modals.closeEditTest}
              test={modals.state.editTest.test}
            />
          </Suspense>
        )}

        {/* THCS Test Editor */}
        {modals.state.editThcsTest.show && modals.state.editThcsTest.test && (
          <Suspense fallback={<OverlayLoader label="Loading THCS editor..." />}>
            <THCSTestEditorModal
              show={modals.state.editThcsTest.show}
              handleClose={modals.closeEditThcsTest}
              test={modals.state.editThcsTest.test}
            />
          </Suspense>
        )}

        {/* Test Creation Modal */}
        {modals.state.testCreation.show && (
          <Suspense fallback={<OverlayLoader label="Loading test creation..." />}>
            <TestCreationModal
              opened={modals.state.testCreation.show}
              onClose={handleCloseTestCreation}
              onAction={(actionName, metadata) => trackAction(actionName, metadata)}
              onCreateReadingV2FromExistingPassages={handleStartReadingV2ExistingPassages}
              readingV2AutoPipelineLane={readingV2AutoPipelineLane}
            />
          </Suspense>
        )}

        <ReadingV2MasterEditModal
          open={readingV2MasterModalState.open}
          mode={readingV2MasterModalState.mode}
          master={readingV2MasterModalState.master}
          currentTeacherId={user?.uid || ''}
          brokenRefSummary={readingV2MasterModalState.master?.brokenRefSummary || (
            readingV2MasterModalState.master?.hasBrokenRefs
              ? {
                  hasBrokenRefs: true,
                  brokenRefCount: readingV2MasterModalState.master?.brokenRefCount || 0,
                  brokenRefReasons: readingV2MasterModalState.master?.brokenRefReasons || [],
                  brokenRefs: readingV2MasterModalState.master?.brokenRefs || [],
                }
              : null
          )}
          replacementPassages={readingPassageRows}
          onClose={handleCloseReadingV2MasterModal}
          onOpenPassageStudio={handleOpenReadingV2PassageStudio}
          onClonePassage={handleCloneReadingV2MasterPassage}
          onRepairWithExisting={({ brokenRef, replacement }) => {
            trackAction('reading_v2_master_ref_repaired_existing', {
              source: 'teacher_lobby_master_modal',
              brokenMaterialId: brokenRef.passageMaterialId || brokenRef.materialId,
              replacementMaterialId: replacement.materialId || replacement.id,
            });
            writeReadingV2MasterRepairAudit('reading_v2_master_ref_repaired_existing', brokenRef, {
              repairAction: 'replace-existing',
              replacementMaterialId: replacement.materialId || replacement.id,
            });
          }}
          onRemoveBrokenRef={(brokenRef) => {
            trackAction('reading_v2_master_ref_removed', {
              source: 'teacher_lobby_master_modal',
              materialId: brokenRef.passageMaterialId || brokenRef.materialId,
            });
            writeReadingV2MasterRepairAudit('reading_v2_master_ref_removed', brokenRef, {
              repairAction: 'remove-ref',
            });
          }}
          onRemakeBrokenRef={(brokenRef) => {
            trackAction('reading_v2_master_ref_remake_started', {
              source: 'teacher_lobby_master_modal',
              materialId: brokenRef.passageMaterialId || brokenRef.materialId,
            });
          }}
          onRestoreBrokenSource={(brokenRef) => {
            trackAction('reading_v2_master_ref_repair_started', {
              source: 'teacher_lobby_master_modal',
              action: 'restore',
              materialId: brokenRef.passageMaterialId || brokenRef.materialId,
            });
            writeReadingV2MasterRepairAudit('reading_v2_master_ref_repair_started', brokenRef, {
              repairAction: 'restore-source-started',
            });
            setReadingPassageRestoreRequest({
              materialId: brokenRef.passageMaterialId || brokenRef.materialId,
              ownerId: brokenRef.ownerId || user?.uid,
              title: brokenRef.titleSnapshot || brokenRef.title || 'Untitled Reading Passage',
              visibility: 'private',
              currentVersionId: brokenRef.snapshotVersionId || brokenRef.currentVersionId,
              publishedSnapshotVersionId: brokenRef.snapshotVersionId || brokenRef.currentVersionId,
              testTypeIds: brokenRef.testTypeIdsSnapshot || brokenRef.testTypeIds || [],
              materialKind: 'reading-passage',
            });
          }}
          onSaveDraft={handleSaveReadingV2MasterDraft}
          onPublish={handlePublishReadingV2MasterEdit}
        />

        <ListeningV2MasterEditModal
          open={listeningV2MasterModal.open}
          currentTeacherId={user?.uid || ''}
          master={listeningV2MasterModal.master}
          selectableParts={listeningV2MasterModal.selectableParts}
          selectablePartsLoading={listeningV2MasterModal.selectablePartsLoading}
          operation={listeningV2MasterModal.operation}
          onClose={listeningV2MasterModal.handleClose}
          onRetryLoad={listeningV2MasterModal.openListeningV2MasterModal}
          onSaveDraft={listeningV2MasterModal.handleSaveDraft}
          onPublish={listeningV2MasterModal.handlePublish}
          onRebase={listeningV2MasterModal.handleRebase}
          onRefreshVersionStatus={listeningV2MasterModal.handleRefreshVersionStatus}
          onOpenPartStudio={listeningV2MasterModal.handleOpenPartStudio}
          onClonePart={listeningV2MasterModal.handleClonePart}
          onRestorePart={listeningV2MasterModal.handleRestorePart}
          onReadPart={listeningV2MasterModal.handleReadPart}
          trackAction={trackAction}
        />

        {readingPassageArchiveRequest && (
          <div className="teacher-materials-confirm-modal" role="presentation">
            <div className="teacher-materials-confirm-modal__scrim" onClick={handleCancelArchiveReadingPassage} />
            <section
              aria-label="Archive Reading Passage?"
              aria-modal="true"
              className="teacher-materials-confirm-modal__panel"
              role="dialog"
            >
              <h2>Archive Reading Passage?</h2>
              <p>
                {`"${readingPassageArchiveRequest.title || 'This Reading Passage'}" will leave active library surfaces and normal add-existing pickers.`}
              </p>
              {(() => {
                const usageCounts = getReadingPassageUsageCounts(readingPassageArchiveRequest);
                const usedElsewhere = usageCounts.masterRefCount > 0 || usageCounts.bookRefCount > 0 || usageCounts.activeHomeworkCount > 0;
                return (
                  <>
                    <div className="teacher-materials-confirm-modal__summary">
                      <span>{`${usageCounts.masterRefCount} affected ${usageCounts.masterRefCount === 1 ? 'master' : 'masters'}`}</span>
                      <span>{`${usageCounts.bookRefCount} affected ${usageCounts.bookRefCount === 1 ? 'Book' : 'Books'}`}</span>
                      <span>{`${usageCounts.activeHomeworkCount} active assignment ${usageCounts.activeHomeworkCount === 1 ? 'blocker' : 'blockers'}`}</span>
                    </div>
                    <p>Existing assigned work and saved results stay available from frozen snapshots.</p>
                    {usedElsewhere && (
                      <label className="teacher-materials-confirm-modal__check">
                        <input
                          type="checkbox"
                          checked={readingPassageArchiveAcknowledged}
                          onChange={(event) => setReadingPassageArchiveAcknowledged(event.target.checked)}
                        />
                        <span>I understand this passage is used elsewhere and those materials may need repair.</span>
                      </label>
                    )}
                    <div className="teacher-materials-confirm-modal__actions">
                      <button type="button" onClick={handleCancelArchiveReadingPassage}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={usedElsewhere && !readingPassageArchiveAcknowledged}
                        onClick={handleConfirmArchiveReadingPassage}
                      >
                        Remove from library
                      </button>
                    </div>
                  </>
                );
              })()}
            </section>
          </div>
        )}

        {readingV2MasterRemoveRequest && (
          <div className="teacher-materials-confirm-modal" role="presentation">
            <div className="teacher-materials-confirm-modal__scrim" onClick={handleCancelReadingV2MasterRemove} />
            <section
              aria-label="Remove Reading V2 master?"
              aria-modal="true"
              className="teacher-materials-confirm-modal__panel"
              role="dialog"
            >
              {(() => {
                const passageRefs = getReadingV2MasterPassageRefs(readingV2MasterRemoveRequest);
                const nonOwnedCount = passageRefs.filter((passageRef) => {
                  const ownerId = passageRef?.ownerId || readingV2MasterRemoveRequest.ownerId;
                  return ownerId && ownerId !== user?.uid;
                }).length;
                const linkedRemovalBlocked = nonOwnedCount > 0;
                const linkedRemovalDisabled =
                  linkedRemovalBlocked ||
                  !readingV2MasterRemoveAcknowledged ||
                  readingV2MasterRemoveStatus === 'removing';
                const passageCountLabel = `${passageRefs.length} linked Reading Passage${passageRefs.length === 1 ? '' : 's'}`;

                return (
                  <>
                    <h2>Remove Reading V2 master?</h2>
                    <p>
                      {`"${getReadingV2MasterTitle(readingV2MasterRemoveRequest)}" can be removed by itself, or with its owned linked Reading Passages.`}
                    </p>
                    <div className="teacher-materials-confirm-modal__summary">
                      <span>{passageCountLabel}</span>
                      <span>{`${nonOwnedCount} non-owned ${nonOwnedCount === 1 ? 'passage' : 'passages'}`}</span>
                    </div>
                    <p>Existing assigned work and saved results stay available from frozen snapshots.</p>
                    {linkedRemovalBlocked && (
                      <p className="reading-passage-selection-toolbar__error" role="status">
                        {`Linked passage removal is blocked because ${nonOwnedCount} ${nonOwnedCount === 1 ? 'passage is' : 'passages are'} not owned by you.`}
                      </p>
                    )}
                    <label className="teacher-materials-confirm-modal__check">
                      <input
                        type="checkbox"
                        checked={readingV2MasterRemoveAcknowledged}
                        onChange={(event) => setReadingV2MasterRemoveAcknowledged(event.target.checked)}
                      />
                      <span>I understand linked passages may be used by other masters, Books, or active assignment setup.</span>
                    </label>
                    {readingV2MasterRemoveError && (
                      <p className="reading-passage-selection-toolbar__error" role="status">
                        {readingV2MasterRemoveError}
                      </p>
                    )}
                    <div className="teacher-materials-confirm-modal__actions">
                      <button
                        type="button"
                        onClick={handleCancelReadingV2MasterRemove}
                        disabled={readingV2MasterRemoveStatus === 'removing'}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConfirmReadingV2MasterRemove({ includeLinkedPassages: false })}
                        disabled={readingV2MasterRemoveStatus === 'removing'}
                      >
                        Remove master only
                      </button>
                      <button
                        type="button"
                        disabled={linkedRemovalDisabled}
                        onClick={() => handleConfirmReadingV2MasterRemove({ includeLinkedPassages: true })}
                      >
                        Remove master and linked passages
                      </button>
                    </div>
                  </>
                );
              })()}
            </section>
          </div>
        )}

        {readingPassageRestoreRequest && (
          <div className="teacher-materials-confirm-modal" role="presentation">
            <div className="teacher-materials-confirm-modal__scrim" onClick={handleCancelRestoreReadingPassage} />
            <section
              aria-label="Restore Reading Passage"
              aria-modal="true"
              className="teacher-materials-confirm-modal__panel"
              role="dialog"
            >
              <h2>Restore Reading Passage</h2>
              <p>
                {`"${readingPassageRestoreRequest.title || 'This Reading Passage'}" will return to active library surfaces with the same passage id and version.`}
              </p>
              <div className="teacher-materials-confirm-modal__actions">
                <button type="button" onClick={handleCancelRestoreReadingPassage}>
                  Cancel
                </button>
                <button type="button" onClick={() => handleConfirmRestoreReadingPassage('private')}>
                  Restore as Private
                </button>
                <button type="button" onClick={() => handleConfirmRestoreReadingPassage('public')}>
                  Restore as Public
                </button>
              </div>
            </section>
          </div>
        )}

        <HomeworkAssignmentFlow
          intent={homeworkFlowIntent}
          onFinish={handleHomeworkFlowFinish}
        />

        <CreateBookModal
          opened={createBookModalOpen}
          title="Create Book"
          testTypes={testTypeConfigs}
          pdfModeEnabled={isBookActivityRolloutGateEnabled(BOOK_ACTIVITY_ROLLOUT_GATES.create)}
          onClose={handleCloseCreateBookModal}
          onModeSelect={(bookMode) => trackAction('teacher_materials_book_mode_selected', {
            bookMode,
            source: 'teacher_materials_book_modal',
          })}
          onSave={handleSaveBook}
        />

        <CreateBookSuccessorModal
          opened={Boolean(bookSuccessorPredecessor)}
          predecessor={bookSuccessorPredecessor}
          onClose={handleCloseBookSuccessor}
          onCreate={handleCreateBookSuccessor}
        />

        <BookEditorModal
          opened={bookEditorOpen}
          intent={bookEditorIntent}
          bookId={bookEditorBookId}
          initialBook={activeBookEditorBook}
          repository={materialBooksRepository}
          onClose={handleCloseBookEditor}
          onSaved={() => {
            setBookListVersion((version) => version + 1);
            setBookEditorDirty(false);
          }}
          onDirtyChange={setBookEditorDirty}
          returnFocusTo={bookEditorLauncherRef.current}
        />

        <TestTypePreferenceModal
          opened={testTypePreferencesOpen}
          teacherId={user?.uid || ''}
          context={{
            uid: user?.uid || '',
            role: profile?.role || 'teacher',
          }}
          testTypes={testTypeConfigs}
          pinnedTestTypeIds={pinnedTestTypeIds}
          preferenceRepository={teacherTestTypePreferenceRepository}
          onClose={() => setTestTypePreferencesOpen(false)}
          onSaved={(preference) => {
            trackAction('teacher_materials_test_type_preferences_saved', {
              pinnedCount: preference.pinnedTestTypeIds.length,
            });
            setPinnedTestTypeIds([...preference.pinnedTestTypeIds]);
          }}
          onTrackAction={(actionName, metadata) => trackAction(actionName, metadata)}
        />

        {editingWritingDraft && (
          <Suspense fallback={<OverlayLoader label="Loading writing editor..." />}>
            <WritingTestEditModal
              draft={editingWritingDraft}
              isOpen={Boolean(editingWritingDraft)}
              onClose={closeWritingDraftEditor}
              onSaved={() => {
                void refreshDrafts();
              }}
              onPublished={() => {
                void refreshDrafts();
                void refreshTests();
              }}
            />
          </Suspense>
        )}

        {/* Use-as-is Modal */}
        <UseAsIsModal
          test={modals.state.useAsIs.test}
          opened={modals.state.useAsIs.show}
          onClose={modals.closeUseAsIs}
          onStartLiveSession={handleUseAsIsStartLive}
          onAssignHomework={handleUseAsIsAssignHW}
          userId={user?.uid}
        />

        <ListeningV2PreviewOverlay
          open={Boolean(listeningV2PreviewTarget)}
          publishedTarget={listeningV2PreviewTarget}
          onClose={() => setListeningV2PreviewTarget(null)}
        />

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
    </div>
  );
};

export default TeacherLobbyPage;

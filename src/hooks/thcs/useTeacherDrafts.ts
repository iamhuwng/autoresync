import { useCallback, useEffect, useRef, useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import { listTeacherThcsDraftPage, deleteThcsDraft } from '../../services/thcsDraftService';
import { listTeacherWritingDraftPage, deleteWritingDraft } from '../../services/writingTestService';
import {
  deleteListeningV2Draft,
  getListeningV2Draft,
  listTeacherListeningV2Metadata,
} from '../../services/listening-v2/listeningV2Repository.service';
import { countPopulatedListeningV2Parts } from '../../services/listening-v2/listeningV2PublishHelpers';
import {
  listTeacherListeningDrafts,
  discardTeacherListeningDraft,
  type TeacherListeningDraftSummary,
} from '../../services/listeningDraftService';
import {
  listTeacherReadingV2CompositionDrafts,
  deleteTeacherReadingV2CompositionDraft,
} from '../../services/reading-v2/readingV2CompositionDrafts.service';

interface UseTeacherDraftsParams {
  userId: string;
  enabled: boolean;
  scope?: 'all' | 'thcs-writing';
}

export type DraftKind = 'thcs' | 'writing' | 'listening' | 'listening-v2' | 'reading-v2-composition';
type FirestoreDraftKind = 'thcs' | 'writing';
type Cursor = { updatedAt: Timestamp; id: string };
export type LobbyDraft = {
  id: string;
  updatedAt: Date;
  cursorUpdatedAt?: Timestamp;
  status?: string;
  publishedTestId?: string;
  conflictToken?: number;
  draftKind: DraftKind;
} & Record<string, any>;

type DeleteDraftTarget = string | { id: string; draftKind?: DraftKind; conflictToken?: number };

const PAGE_SIZE = 25;

const isUnpublishedDraft = (draft: LobbyDraft) => draft.status !== 'published' && !draft.publishedTestId;
const sortRecent = (a: LobbyDraft, b: LobbyDraft) => {
  const aTime = a.cursorUpdatedAt || Timestamp.fromDate(a.updatedAt);
  const bTime = b.cursorUpdatedAt || Timestamp.fromDate(b.updatedAt);
  return bTime.seconds - aTime.seconds
  || bTime.nanoseconds - aTime.nanoseconds
  || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  || (a.draftKind < b.draftKind ? -1 : a.draftKind > b.draftKind ? 1 : 0);
};

export function useTeacherDrafts({ userId, enabled, scope = 'all' }: UseTeacherDraftsParams) {
  const [drafts, setDrafts] = useState<LobbyDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [hasLoadedMore, setHasLoadedMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialError, setPartialError] = useState<string | null>(null);
  const cursors = useRef<Partial<Record<FirestoreDraftKind, Cursor>>>({});
  const listeningBuffer = useRef<TeacherListeningDraftSummary[]>([]);
  const listeningOffset = useRef(0);
  const remainingListeningV2Drafts = useRef<LobbyDraft[]>([]);
  const remainingReadingV2Drafts = useRef<LobbyDraft[]>([]);
  const firstPageSnapshot = useRef<{
    drafts: LobbyDraft[];
    hasMore: boolean;
    cursors: Partial<Record<FirestoreDraftKind, Cursor>>;
    listeningOffset: number;
    remainingListeningV2Drafts: LobbyDraft[];
    remainingReadingV2Drafts: LobbyDraft[];
  } | null>(null);
  const generation = useRef(0);
  const loadingMoreNow = useRef(false);
  const loadingNow = useRef(false);

  const fetchPage = useCallback(async (reset: boolean) => {
    if (!userId || !enabled) return;
    if (!reset && (loadingNow.current || loadingMoreNow.current)) return;
    const request = reset ? ++generation.current : generation.current;
    if (reset) {
      cursors.current = {};
      listeningBuffer.current = [];
      listeningOffset.current = 0;
      remainingListeningV2Drafts.current = [];
      remainingReadingV2Drafts.current = [];
      firstPageSnapshot.current = null;
      loadingMoreNow.current = false;
      loadingNow.current = true;
      setDrafts([]);
      setHasMore(false);
      setHasLoadedMore(false);
      setLoading(true);
      setLoadingMore(false);
      setPartialError(null);
    } else {
      loadingMoreNow.current = true;
      setLoadingMore(true);
    }
    setError(null);

    try {
      const readOtherKinds = reset && scope === 'all';
      const [thcs, writing, listening, listeningV2Result, readingV2Result] = await Promise.all([
        listTeacherThcsDraftPage(userId, cursors.current.thcs),
        listTeacherWritingDraftPage(userId, cursors.current.writing),
        readOtherKinds
          ? listTeacherListeningDrafts(userId)
          : Promise.resolve({ success: true as const, data: listeningBuffer.current.slice(listeningOffset.current) }),
        readOtherKinds
          ? listTeacherListeningV2Metadata(userId)
            .then((data) => ({ success: true as const, data }))
            .catch((err) => ({ success: false as const, error: err instanceof Error ? err.message : 'Listening V2 drafts unavailable', data: [] }))
          : Promise.resolve({ success: true as const, data: [] }),
        readOtherKinds
          ? listTeacherReadingV2CompositionDrafts(userId)
            .then((data) => ({ success: true as const, data }))
            .catch((err) => ({ success: false as const, error: err instanceof Error ? err.message : 'Reading V2 drafts unavailable', data: [] }))
          : Promise.resolve({ success: true as const, data: [] }),
      ]);
      if (request !== generation.current) return;

      if (!reset && (!thcs.success || !writing.success)) {
        throw new Error(thcs.error || writing.error || 'Failed to load drafts');
      }

      const failures: string[] = [];
      if (!thcs.success) failures.push(thcs.error || 'THCS drafts unavailable');
      if (!writing.success) failures.push(writing.error || 'Writing drafts unavailable');
      if (!listening.success) failures.push(listening.error || 'Listening drafts unavailable');
      if (!listeningV2Result.success) failures.push(listeningV2Result.error || 'Listening V2 drafts unavailable');
      if (!readingV2Result.success) failures.push(readingV2Result.error || 'Reading V2 drafts unavailable');

      if (reset) {
        listeningBuffer.current = listening.success ? (listening.data || []) : [];
        listeningOffset.current = 0;
        if (listeningV2Result.success) {
          const unpublishedEntries = listeningV2Result.data.filter(
            (entry) => entry.state === 'draft' && !entry.latestVersionId,
          );
          const draftRecords = await Promise.all(
            unpublishedEntries.map((entry) => getListeningV2Draft(entry.testId).catch(() => null)),
          );
          if (request !== generation.current) return;
          remainingListeningV2Drafts.current = unpublishedEntries
            .map((entry, idx) => {
              const draftRecord = draftRecords[idx];
              const populatedPartCount = draftRecord
                ? countPopulatedListeningV2Parts(draftRecord.document)
                : 0;
              const draftClassificationLabel =
                populatedPartCount === 1
                  ? '1 Part · Listening Part'
                  : populatedPartCount >= 2
                    ? `${populatedPartCount} Parts · Full Test`
                    : 'Empty Draft';
              return {
                id: entry.testId,
                testType: 'IELTS',
                skill: 'Listening',
                engine: 'listening-v2',
                status: 'editing',
                questionCount: entry.totalQuestions ?? 0,
                populatedPartCount,
                draftClassificationLabel,
                metadata: {
                  title: entry.title || 'Untitled Listening Test',
                  description: entry.description || '',
                  duration: entry.durationMinutes ?? 30,
                  populatedPartCount,
                  draftClassificationLabel,
                },
                updatedAt: new Date(entry.updatedAt),
                draftKind: 'listening-v2' as const,
                listeningV2Collection: entry.materialKind === 'listening-v2-full-test',
              };
            })
            .sort(sortRecent);
        } else {
          remainingListeningV2Drafts.current = [];
        }
        if (readingV2Result.success) {
          remainingReadingV2Drafts.current = readingV2Result.data
            .filter((entry) => entry.state === 'draft')
            .map((entry) => {
              const passageCount = Array.isArray(entry.passageRefs) ? entry.passageRefs.length : 0;
              const questionCount = Number(entry.questionCount ?? 0);
              const updatedAt = new Date(entry.updatedAt || entry.createdAt || 0);
              return {
                id: entry.compositionId,
                compositionId: entry.compositionId,
                testMaterialId: entry.testMaterialId,
                testType: 'IELTS',
                skill: 'Reading',
                engine: 'reading-v2',
                status: 'editing',
                questionCount,
                passageCount,
                visibility: entry.visibility || 'private',
                title: entry.title || 'Untitled Reading V2 master',
                metadata: {
                  title: entry.title || 'Untitled Reading V2 master',
                  duration: entry.durationMinutes ?? 60,
                },
                updatedAt: Number.isFinite(updatedAt.getTime()) ? updatedAt : new Date(0),
                draftKind: 'reading-v2-composition' as const,
                composition: entry,
              };
            })
            .sort(sortRecent);
        } else {
          remainingReadingV2Drafts.current = [];
        }
      }

      const otherKindsUnavailable = !listening.success
        && (!listeningV2Result.success || remainingListeningV2Drafts.current.length === 0)
        && (!readingV2Result.success || remainingReadingV2Drafts.current.length === 0);
      if (!thcs.success && !writing.success && (scope === 'thcs-writing' || otherKindsUnavailable)) {
        throw new Error(failures[0] || 'Failed to load drafts');
      }

      const listeningSlice = reset
        ? listeningBuffer.current
        : listeningBuffer.current.slice(listeningOffset.current);

      const rows: LobbyDraft[] = [
        ...(thcs.success ? (thcs.data || []).map((draft) => ({ ...draft, draftKind: 'thcs' as const })) : []),
        ...(writing.success ? (writing.data || []).map((draft) => ({ ...draft, draftKind: 'writing' as const })) : []),
        ...listeningSlice.map((draft) => ({ ...draft, draftKind: 'listening' as const })),
        ...remainingListeningV2Drafts.current.slice(0, PAGE_SIZE + 1),
        ...remainingReadingV2Drafts.current.slice(0, PAGE_SIZE + 1),
      ].sort(sortRecent);

      const consumed = rows.slice(0, PAGE_SIZE);
      const nextCursors = { ...cursors.current };
      let consumedListening = 0;
      let consumedListeningV2 = 0;
      let consumedReadingV2 = 0;
      for (const draft of consumed) {
        if (draft.draftKind === 'listening') {
          consumedListening += 1;
        } else if (draft.draftKind === 'listening-v2') {
          consumedListeningV2 += 1;
        } else if (draft.draftKind === 'reading-v2-composition') {
          consumedReadingV2 += 1;
        } else {
          nextCursors[draft.draftKind] = {
            updatedAt: draft.cursorUpdatedAt || Timestamp.fromDate(draft.updatedAt),
            id: draft.id,
          };
        }
      }
      cursors.current = nextCursors;
      listeningOffset.current += consumedListening;
      remainingListeningV2Drafts.current = remainingListeningV2Drafts.current.slice(consumedListeningV2);
      remainingReadingV2Drafts.current = remainingReadingV2Drafts.current.slice(consumedReadingV2);
      const visible = consumed.filter(isUnpublishedDraft);
      const nextHasMore = rows.length > PAGE_SIZE;
      if (reset) {
        firstPageSnapshot.current = {
          drafts: visible,
          hasMore: nextHasMore,
          cursors: { ...nextCursors },
          listeningOffset: listeningOffset.current,
          remainingListeningV2Drafts: [...remainingListeningV2Drafts.current],
          remainingReadingV2Drafts: [...remainingReadingV2Drafts.current],
        };
        setHasLoadedMore(false);
      } else {
        setHasLoadedMore(true);
      }
      setDrafts((previous) => {
        const seen = new Set(previous.map((draft) => draft.draftKind + ':' + draft.id));
        return (reset ? visible : [...previous, ...visible.filter((draft) => !seen.has(draft.draftKind + ':' + draft.id))]).sort(sortRecent);
      });
      setHasMore(nextHasMore);
      setPartialError(failures.length > 0 ? failures.join(' · ') : null);
    } catch (err) {
      if (request === generation.current) {
        cursors.current = {};
        listeningBuffer.current = [];
        listeningOffset.current = 0;
        remainingListeningV2Drafts.current = [];
        remainingReadingV2Drafts.current = [];
        setDrafts([]);
        setHasMore(false);
        setPartialError(null);
        setError(err instanceof Error ? err.message : 'Failed to load drafts');
      }
    } finally {
      if (request === generation.current) {
        if (reset) {
          loadingNow.current = false;
          setLoading(false);
        } else {
          loadingMoreNow.current = false;
          setLoadingMore(false);
        }
      }
    }
  }, [userId, enabled, scope]);

  useEffect(() => {
    if (enabled && userId) void fetchPage(true);
    else {
      generation.current++;
      cursors.current = {};
      listeningBuffer.current = [];
      listeningOffset.current = 0;
      remainingListeningV2Drafts.current = [];
      remainingReadingV2Drafts.current = [];
      firstPageSnapshot.current = null;
      loadingNow.current = false;
      loadingMoreNow.current = false;
      setDrafts([]);
      setHasMore(false);
      setHasLoadedMore(false);
      setError(null);
      setPartialError(null);
      setLoading(false);
      setLoadingMore(false);
    }
    return () => { generation.current++; };
  }, [enabled, userId, fetchPage]);

  const refreshDrafts = () => fetchPage(true);
  const loadMore = () => hasMore ? fetchPage(false) : Promise.resolve();
  const collapseToFirstPage = useCallback(() => {
    const first = firstPageSnapshot.current;
    if (!first) return;
    generation.current += 1;
    loadingMoreNow.current = false;
    cursors.current = { ...first.cursors };
    listeningOffset.current = first.listeningOffset;
    remainingListeningV2Drafts.current = [...first.remainingListeningV2Drafts];
    remainingReadingV2Drafts.current = [...first.remainingReadingV2Drafts];
    setLoadingMore(false);
    setHasLoadedMore(false);
    setDrafts((previous) => {
      const currentByKey = new Map(previous.map((draft) => [`${draft.draftKind}:${draft.id}`, draft]));
      return first.drafts
        .map((draft) => currentByKey.get(`${draft.draftKind}:${draft.id}`))
        .filter((draft): draft is LobbyDraft => Boolean(draft));
    });
    setHasMore(first.hasMore);
  }, []);

  const deleteDraft = async (target: DeleteDraftTarget): Promise<boolean> => {
    try {
      const targetId = typeof target === 'string' ? target : target.id;
      const targetKind = typeof target === 'string' ? undefined : target.draftKind;
      const draft = drafts.find((row) => (
        row.id === targetId && (!targetKind || row.draftKind === targetKind)
      ));
      if (!draft || !isUnpublishedDraft(draft)) return false;
      let result: { success: boolean; error?: string };
      if (draft.draftKind === 'listening') {
        const conflictToken = typeof target !== 'string' && typeof target.conflictToken === 'number'
          ? target.conflictToken
          : (typeof draft.conflictToken === 'number' ? draft.conflictToken : 1);
        result = await discardTeacherListeningDraft(draft.id, conflictToken);
      } else if (draft.draftKind === 'listening-v2') {
        result = await deleteListeningV2Draft(draft.id);
      } else if (draft.draftKind === 'reading-v2-composition') {
        result = await deleteTeacherReadingV2CompositionDraft(draft.id);
      } else if (draft.draftKind === 'writing') {
        result = await deleteWritingDraft(draft.id);
      } else {
        result = await deleteThcsDraft(draft.id);
      }

      if (!result.success) return false;
      if (draft.draftKind === 'listening') {
        listeningBuffer.current = listeningBuffer.current.filter((item) => item.id !== draft.id);
        listeningOffset.current = Math.max(0, listeningOffset.current - 1);
      } else if (draft.draftKind === 'listening-v2') {
        remainingListeningV2Drafts.current = remainingListeningV2Drafts.current.filter((item) => item.id !== draft.id);
      } else if (draft.draftKind === 'reading-v2-composition') {
        remainingReadingV2Drafts.current = remainingReadingV2Drafts.current.filter((item) => item.id !== draft.id);
      }
      if (firstPageSnapshot.current) {
        const wasOnFirstPage = firstPageSnapshot.current.drafts.some(
          (row) => row.id === draft.id && row.draftKind === draft.draftKind,
        );
        firstPageSnapshot.current = {
          ...firstPageSnapshot.current,
          drafts: firstPageSnapshot.current.drafts.filter(
            (row) => !(row.id === draft.id && row.draftKind === draft.draftKind),
          ),
          listeningOffset: draft.draftKind === 'listening' && wasOnFirstPage
            ? Math.max(0, firstPageSnapshot.current.listeningOffset - 1)
            : firstPageSnapshot.current.listeningOffset,
          remainingListeningV2Drafts: draft.draftKind === 'listening-v2'
            ? firstPageSnapshot.current.remainingListeningV2Drafts.filter((item) => item.id !== draft.id)
            : firstPageSnapshot.current.remainingListeningV2Drafts,
          remainingReadingV2Drafts: draft.draftKind === 'reading-v2-composition'
            ? firstPageSnapshot.current.remainingReadingV2Drafts.filter((item) => item.id !== draft.id)
            : firstPageSnapshot.current.remainingReadingV2Drafts,
        };
      }
      setDrafts((previous) => previous.filter((row) => !(row.id === draft.id && row.draftKind === draft.draftKind)));
      return true;
    } catch (err) {
      console.error('Failed to delete draft:', err);
      return false;
    }
  };

  return {
    drafts,
    loading,
    loadingMore,
    hasMore,
    hasLoadedMore,
    error,
    partialError,
    deleteDraft,
    refreshDrafts,
    loadMore,
    collapseToFirstPage,
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import { listTeacherThcsDraftPage, deleteThcsDraft } from '../../services/thcsDraftService';
import { listTeacherWritingDraftPage, deleteWritingDraft } from '../../services/writingTestService';
import {
  listTeacherListeningDrafts,
  discardTeacherListeningDraft,
  type TeacherListeningDraftSummary,
} from '../../services/listeningDraftService';

interface UseTeacherDraftsParams {
  userId: string;
  enabled: boolean;
}

export type DraftKind = 'thcs' | 'writing' | 'listening';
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

export function useTeacherDrafts({ userId, enabled }: UseTeacherDraftsParams) {
  const [drafts, setDrafts] = useState<LobbyDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialError, setPartialError] = useState<string | null>(null);
  const cursors = useRef<Partial<Record<FirestoreDraftKind, Cursor>>>({});
  const listeningBuffer = useRef<TeacherListeningDraftSummary[]>([]);
  const listeningOffset = useRef(0);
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
      loadingMoreNow.current = false;
      loadingNow.current = true;
      setDrafts([]);
      setHasMore(false);
      setLoading(true);
      setLoadingMore(false);
      setPartialError(null);
    } else {
      loadingMoreNow.current = true;
      setLoadingMore(true);
    }
    setError(null);

    try {
      const [thcs, writing, listening] = await Promise.all([
        listTeacherThcsDraftPage(userId, cursors.current.thcs),
        listTeacherWritingDraftPage(userId, cursors.current.writing),
        reset
          ? listTeacherListeningDrafts(userId)
          : Promise.resolve({ success: true as const, data: listeningBuffer.current.slice(listeningOffset.current) }),
      ]);
      if (request !== generation.current) return;

      if (!reset && (!thcs.success || !writing.success)) {
        throw new Error(thcs.error || writing.error || 'Failed to load drafts');
      }

      const failures: string[] = [];
      if (!thcs.success) failures.push(thcs.error || 'THCS drafts unavailable');
      if (!writing.success) failures.push(writing.error || 'Writing drafts unavailable');
      if (!listening.success) failures.push(listening.error || 'Listening drafts unavailable');

      if (!thcs.success && !writing.success && !listening.success) {
        throw new Error(failures[0] || 'Failed to load drafts');
      }

      if (reset) {
        listeningBuffer.current = listening.success ? (listening.data || []) : [];
        listeningOffset.current = 0;
      }

      const listeningSlice = reset
        ? listeningBuffer.current
        : listeningBuffer.current.slice(listeningOffset.current);

      const rows: LobbyDraft[] = [
        ...(thcs.success ? (thcs.data || []).map((draft) => ({ ...draft, draftKind: 'thcs' as const })) : []),
        ...(writing.success ? (writing.data || []).map((draft) => ({ ...draft, draftKind: 'writing' as const })) : []),
        ...listeningSlice.map((draft) => ({ ...draft, draftKind: 'listening' as const })),
      ].sort(sortRecent);

      const consumed = rows.slice(0, PAGE_SIZE);
      const nextCursors = { ...cursors.current };
      let consumedListening = 0;
      for (const draft of consumed) {
        if (draft.draftKind === 'listening') {
          consumedListening += 1;
        } else {
          nextCursors[draft.draftKind] = {
            updatedAt: draft.cursorUpdatedAt || Timestamp.fromDate(draft.updatedAt),
            id: draft.id,
          };
        }
      }
      cursors.current = nextCursors;
      listeningOffset.current += consumedListening;

      const visible = consumed.filter(isUnpublishedDraft);
      setDrafts((previous) => {
        const seen = new Set(previous.map((draft) => draft.draftKind + ':' + draft.id));
        return (reset ? visible : [...previous, ...visible.filter((draft) => !seen.has(draft.draftKind + ':' + draft.id))]).sort(sortRecent);
      });
      setHasMore(rows.length > PAGE_SIZE);
      setPartialError(failures.length > 0 ? failures.join(' · ') : null);
    } catch (err) {
      if (request === generation.current) {
        cursors.current = {};
        listeningBuffer.current = [];
        listeningOffset.current = 0;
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
  }, [userId, enabled]);

  useEffect(() => {
    if (enabled && userId) void fetchPage(true);
    else {
      generation.current++;
      cursors.current = {};
      listeningBuffer.current = [];
      listeningOffset.current = 0;
      loadingNow.current = false;
      loadingMoreNow.current = false;
      setDrafts([]);
      setHasMore(false);
      setError(null);
      setPartialError(null);
      setLoading(false);
      setLoadingMore(false);
    }
    return () => { generation.current++; };
  }, [enabled, userId, fetchPage]);

  const refreshDrafts = () => fetchPage(true);
  const loadMore = () => hasMore ? fetchPage(false) : Promise.resolve();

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
      } else if (draft.draftKind === 'writing') {
        result = await deleteWritingDraft(draft.id);
      } else {
        result = await deleteThcsDraft(draft.id);
      }

      if (!result.success) return false;
      if (draft.draftKind === 'listening') {
        listeningBuffer.current = listeningBuffer.current.filter((item) => item.id !== draft.id);
        listeningOffset.current = Math.max(0, listeningOffset.current - 1);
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
    error,
    partialError,
    deleteDraft,
    refreshDrafts,
    loadMore,
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { buildRoute } from '../../../constants/routes';
import { toast } from '../../modern';
import { restoreListeningV2PartViaWorker } from '../../../services/listening-v2/listeningV2ArchiveClient';
import { clonePublicListeningV2PartViaWorker, ListeningV2CloneClientError } from '../../../services/listening-v2/listeningV2CloneClient';
import { ListeningV2RevisionConflictError, type ListeningV2DraftRecord } from '../../../services/listening-v2/listeningV2Publish.types';
import {
  canCloneMasterPart,
  listSelectableListeningV2Parts,
  loadListeningV2MasterComposition,
  publishListeningV2MasterComposition,
  rebaseListeningV2MasterComposition,
  refreshListeningV2MasterPart,
  saveListeningV2MasterCompositionDraft,
  type ListeningV2MasterCompositionRecord,
  type ListeningV2MasterPartRef,
  type SelectableListeningV2Part,
} from '../../../services/listening-v2/listeningV2MasterComposition.service';
import type { ListeningV2MasterEditPayload } from './ListeningV2MasterEditModal';

export interface UseListeningV2MasterModalOptions {
  readonly ownerId: string;
  readonly refreshTests: () => Promise<unknown> | unknown;
  readonly onPublishedDraft?: () => void;
  readonly trackAction: (action: string, meta?: Record<string, unknown>) => void;
}

type Operation = 'save' | 'publish' | 'refresh' | 'upgrade' | 'clone' | 'restore' | 'rebase' | 'select';
type PartAction = { readonly master: ListeningV2MasterCompositionRecord; readonly partRef: ListeningV2MasterPartRef };

function draftChanges(payload: ListeningV2MasterEditPayload) {
  const { master, title, durationMinutes, visibility, parts } = payload;
  return {
    masterId: master.masterId, ownerId: master.ownerId, expectedRevision: master.draftRevision,
    baseDocument: master.baseDocument, basePartRefs: master.basePartRefs,
    publishedDocument: master.publishedDocument, publishedPartRefs: master.publishedParts,
    title, durationMinutes, visibility, parts,
  };
}

function recordSavedDraft(
  master: ListeningV2MasterCompositionRecord, payload: ListeningV2MasterEditPayload, draft: ListeningV2DraftRecord,
): ListeningV2MasterCompositionRecord {
  return {
    ...master, title: payload.title, durationMinutes: payload.durationMinutes, visibility: payload.visibility,
    parts: payload.parts, basePartRefs: payload.parts, baseDocument: draft.document,
    draftRevision: draft.revision, savedDraft: draft, draftStatus: 'ready',
  };
}

function sameComposition(left: readonly ListeningV2MasterPartRef[], right: readonly ListeningV2MasterPartRef[]) {
  return left.length === right.length && left.every((part, i) =>
    part.partMaterialId === right[i]?.partMaterialId && part.versionId === right[i]?.versionId);
}

function getCommittedDraft(payload: ListeningV2MasterEditPayload) {
  const { master, parts, title, durationMinutes, visibility } = payload;
  const saved = master.savedDraft;
  return saved?.compositionMode === 'collection' && title === master.title &&
    durationMinutes === master.durationMinutes && visibility === master.visibility && sameComposition(parts, master.parts)
    ? saved : undefined;
}

function mergeRebaseChanges(payload: ListeningV2MasterEditPayload, latest: ListeningV2MasterCompositionRecord) {
  const previous = payload.master;
  const revisionChanged = latest.draftRevision !== previous.draftRevision;
  return {
    ...payload,
    title: revisionChanged && payload.title === previous.title ? latest.title : payload.title,
    durationMinutes: revisionChanged && payload.durationMinutes === previous.durationMinutes ? latest.durationMinutes : payload.durationMinutes,
    visibility: revisionChanged && payload.visibility === previous.visibility ? latest.visibility : payload.visibility,
    parts: revisionChanged && sameComposition(payload.parts, previous.parts) ? latest.parts : payload.parts,
    master: { ...latest, baseDocument: previous.baseDocument, basePartRefs: previous.basePartRefs },
  };
}

function useMasterSession(ownerId: string, trackAction: UseListeningV2MasterModalOptions['trackAction']) {
  const [master, setMaster] = useState<ListeningV2MasterCompositionRecord | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [selectableParts, setSelectableParts] = useState<readonly SelectableListeningV2Part[]>([]);
  const [selectablePartsLoading, setSelectablePartsLoading] = useState(false);
  const session = useRef(0);
  const mounted = useRef(true);
  const sessionOwner = useRef(ownerId);
  sessionOwner.current = ownerId;
  const libraryRequest = useRef(0);
  const lock = useRef<symbol | null>(null);

  const close = useCallback(() => {
    session.current += 1;
    lock.current = null;
    setOperation(null);
    setMaster(null);
    setSelectableParts([]);
    setSelectablePartsLoading(false);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const loadLibrary = useCallback(async (isCurrent: () => boolean) => {
    const request = ++libraryRequest.current;
    setSelectablePartsLoading(true);
    try {
      const parts = await listSelectableListeningV2Parts({ ownerId });
      if (isCurrent() && libraryRequest.current === request) setSelectableParts(parts);
    } catch {
      if (isCurrent()) toast.error('Could not load the Listening Part library.');
    } finally {
      if (isCurrent() && libraryRequest.current === request) setSelectablePartsLoading(false);
    }
  }, [ownerId]);

  const open = useCallback((
    masterId: string, mode: 'published' | 'draft' = 'published',
    preview?: { readonly title?: string; readonly durationMinutes?: number; readonly visibility?: 'private' | 'public' },
  ) => {
    if (!masterId || !ownerId) return;
    close();
    const token = session.current;
    const isCurrent = () => mounted.current && session.current === token && sessionOwner.current === ownerId;
    trackAction('listening_v2_master_edit_opened', { masterId, mode, source: 'teacher_lobby' });
    setMaster({
      masterId, mode, ownerId,
      title: preview?.title ?? 'Untitled Listening Test',
      durationMinutes: preview?.durationMinutes ?? 30,
      visibility: preview?.visibility ?? 'private',
      baseDocument: null, parts: [], compositionLoadState: 'loading',
    });
    void loadLibrary(isCurrent);
    void loadListeningV2MasterComposition({ masterId, ownerId, modeHint: mode }).then((loaded) => {
      if (isCurrent()) setMaster(loaded);
    });
  }, [close, loadLibrary, ownerId, trackAction]);

  const run = useCallback(async <T,>(
    kind: Operation, fallbackError: string, work: (isCurrent: () => boolean) => Promise<T>,
  ): Promise<T | undefined> => {
    if (!ownerId || lock.current) return;
    const action = Symbol(kind);
    const token = session.current;
    const isCurrent = () => mounted.current && session.current === token && sessionOwner.current === ownerId;
    lock.current = action;
    setOperation(kind);
    try {
      const result = await work(isCurrent);
      return isCurrent() ? result : undefined;
    } catch (error) {
      if (isCurrent()) {
        if (error instanceof ListeningV2RevisionConflictError) {
          setMaster((current) => current ? { ...current, draftStatus: 'conflict' } : current);
          toast.error('The Master draft changed. Rebase your edits onto the latest version.');
        } else {
          toast.error(error instanceof Error ? error.message : fallbackError);
        }
      }
    } finally {
      if (isCurrent() && lock.current === action) {
        lock.current = null;
        setOperation(null);
      }
    }
  }, [ownerId]);

  return { master: master?.ownerId === ownerId ? master : null, setMaster, operation, selectableParts, selectablePartsLoading, open, close, loadLibrary, run };
}

function useMasterPersistence(options: UseListeningV2MasterModalOptions, session: ReturnType<typeof useMasterSession>) {
  const { ownerId, refreshTests, onPublishedDraft, trackAction } = options;
  const { run, setMaster, close } = session;
  const save = (payload: ListeningV2MasterEditPayload) => run('save', 'Could not save Listening V2 Master draft.', async (isCurrent) => {
    const { draft } = await saveListeningV2MasterCompositionDraft(draftChanges(payload));
    if (!isCurrent()) return;
    setMaster((current) => current ? recordSavedDraft(current, payload, draft) : current);
    trackAction('listening_v2_master_draft_saved', { masterId: payload.master.masterId, mode: payload.mode, partCount: payload.parts.length });
    toast.success(`Saved draft changes to "${payload.title}".`);
  });
  const publish = (payload: ListeningV2MasterEditPayload) => run('publish', 'Could not publish Listening V2 Master.', async (isCurrent) => {
    trackAction('listening_v2_master_publish_submitted', {
      masterId: payload.master.masterId, mode: payload.mode, partCount: payload.parts.length, visibility: payload.visibility,
    });
    const { result } = await publishListeningV2MasterComposition({
      ...draftChanges(payload),
      visibility: payload.visibility,
      committedDraft: getCommittedDraft(payload),
      onDraftSaved: (draft) => {
        if (isCurrent()) setMaster((current) => current ? recordSavedDraft(current, payload, draft) : current);
      },
    });
    if (!isCurrent()) return;
    close();
    if (payload.mode === 'draft') onPublishedDraft?.();
    toast.success(`Published "${payload.title}" (v${result.version.versionNumber}).`);
    void Promise.resolve().then(refreshTests).catch(() => {
      toast.warning('The Master was published. Refresh Materials to see the updated listing.');
    });
  });
  const rebase = (payload: ListeningV2MasterEditPayload) => run('rebase', 'Could not rebase Listening V2 Master.', async (isCurrent) => {
    const latest = await loadListeningV2MasterComposition({ masterId: payload.master.masterId, ownerId, modeHint: payload.mode });
    if (!isCurrent()) return;
    if (latest.compositionLoadState !== 'ready') throw new Error(latest.compositionLoadError);
    const merged = mergeRebaseChanges(payload, latest);
    const changes = draftChanges(merged);
    const { draft, parts } = latest.publishedVersionId
      ? await rebaseListeningV2MasterComposition(merged.master, changes)
      : { ...(await saveListeningV2MasterCompositionDraft(changes)), parts: changes.parts };
    if (!isCurrent()) return;
    const saved = recordSavedDraft(latest, { ...merged, parts }, draft);
    setMaster(saved);
    trackAction('listening_v2_master_rebased', { masterId: latest.masterId });
    toast.success('Rebased the Listening V2 Master draft.');
    return saved;
  });
  return { save, publish, rebase };
}

function useMasterPartActions(options: UseListeningV2MasterModalOptions, session: ReturnType<typeof useMasterSession>) {
  const { ownerId, trackAction } = options;
  const { run, setMaster, loadLibrary } = session;
  const cloneOperations = useRef(new Map<string, string>());
  const refresh = (master: ListeningV2MasterCompositionRecord, parts: readonly ListeningV2MasterPartRef[]) =>
    run('refresh', 'Could not refresh Listening Part version status.', async (isCurrent) => {
      const [latest] = await Promise.all([
        loadListeningV2MasterComposition({ masterId: master.masterId, ownerId, modeHint: master.mode }),
        loadLibrary(isCurrent),
      ]);
      if (!isCurrent()) return;
      if (latest.compositionLoadState !== 'ready') throw new Error(latest.compositionLoadError);
      const refreshed = await Promise.all(parts.map((part) => refreshListeningV2MasterPart({
        ...latest, baseDocument: master.baseDocument, basePartRefs: master.basePartRefs,
      }, part)));
      if (!isCurrent()) return;
      setMaster((current) => current ? {
        ...current, publishedParts: latest.publishedParts, publishedDocument: latest.publishedDocument,
        publishedVersionId: latest.publishedVersionId, publishedVersionNumber: latest.publishedVersionNumber,
        draftStatus: latest.draftStatus !== 'ready' ? latest.draftStatus
          : latest.draftRevision !== master.draftRevision ? 'conflict' : current.draftStatus,
      } : current);
      trackAction('listening_v2_master_version_refreshed', { masterId: master.masterId, partCount: parts.length });
      toast.info('Refreshed Listening Part version status.');
      return refreshed;
    });

  const readPart = ({ master, partRef }: PartAction, kind: 'upgrade' | 'select') =>
    run(kind, 'Could not load the Listening Part version.', () => refreshListeningV2MasterPart(master, partRef, true));

  const clone = ({ master, partRef }: PartAction) => run('clone', 'Could not clone Listening Part.', async (isCurrent) => {
    const key = JSON.stringify([ownerId, master.masterId, partRef.slot, partRef.partMaterialId, partRef.versionId]);
    const pendingId = cloneOperations.current.get(key);
    const operationId = pendingId ?? crypto.randomUUID();
    cloneOperations.current.set(key, operationId);
    try {
      const verified = pendingId ? partRef : await refreshListeningV2MasterPart(master, partRef, true);
      if (!isCurrent()) return;
      if (!canCloneMasterPart(verified, ownerId)) throw new Error('Refresh and select the latest public version to clone this Part.');
      const result = await clonePublicListeningV2PartViaWorker({
        sourcePartId: partRef.partMaterialId, sourceVersionId: partRef.versionId, operationId,
      });
      if (!isCurrent()) return;
      if (result.metadata.ownerId !== ownerId) throw new Error('The copied Part could not be verified.');
      cloneOperations.current.delete(key);
      trackAction('listening_v2_master_part_cloned', {
        masterId: master.masterId, sourcePartId: partRef.partMaterialId, clonedPartId: result.partMaterialId,
      });
      toast.success(`Cloned "${partRef.title}" to My Parts as a private copy.`);
      void loadLibrary(isCurrent);
      return {
        ...verified, partMaterialId: result.partMaterialId, versionId: result.versionId,
        title: result.metadata.title, ownerId: result.metadata.ownerId, visibility: 'private' as const,
        state: result.metadata.state, versionNumber: result.metadata.latestVersionNumber,
        latestVersionId: result.versionId, latestVersionNumber: result.metadata.latestVersionNumber, diagnostic: null,
      };
    } catch (error) {
      if (error instanceof ListeningV2CloneClientError && error.status >= 400 && error.status < 500 &&
          error.status !== 408 && error.status !== 429) cloneOperations.current.delete(key);
      throw error;
    }
  });

  const restore = ({ master, partRef }: PartAction) => run('restore', 'Could not restore Listening Part.', async (isCurrent) => {
    await restoreListeningV2PartViaWorker({
      materialId: partRef.partMaterialId, visibility: partRef.archivedFromVisibility ?? partRef.visibility ?? 'private',
    });
    if (!isCurrent()) return;
    trackAction('listening_v2_master_part_repaired', { action: 'restore', masterId: master.masterId, partMaterialId: partRef.partMaterialId });
    toast.success(`Restored "${partRef.title}" to Listening Parts.`);
    void loadLibrary(isCurrent);
    return refreshListeningV2MasterPart(master, partRef);
  });

  return { refresh, readPart, clone, restore };
}

export function useListeningV2MasterModal(options: UseListeningV2MasterModalOptions) {
  const { ownerId, trackAction } = options;
  const session = useMasterSession(ownerId, trackAction);
  const { save, publish, rebase } = useMasterPersistence(options, session);
  const { refresh, readPart, clone, restore } = useMasterPartActions(options, session);
  const openPartStudio = ({ intent, partMaterialId }: { readonly intent: 'edit' | 'remake'; readonly partMaterialId?: string }) => {
    const path = intent === 'remake' || !partMaterialId
      ? buildRoute('TEACHER_LISTENING_V2_CREATE', undefined, { query: { intent: 'part' } })
      : buildRoute('TEACHER_LISTENING_V2_DRAFT', { testId: partMaterialId });
    trackAction(intent === 'remake' ? 'listening_v2_master_part_repaired' : 'listening_v2_master_part_edit_opened',
      { action: intent, masterId: session.master?.masterId, partMaterialId });
    if (typeof window !== 'undefined') window.open(path, '_blank', 'noopener,noreferrer');
  };
  return {
    open: Boolean(session.master), master: session.master, operation: session.operation,
    selectableParts: session.selectableParts, selectablePartsLoading: session.selectablePartsLoading,
    openListeningV2MasterModal: session.open, handleClose: session.close, handleRefreshVersionStatus: refresh,
    handleOpenPartStudio: openPartStudio, handleClonePart: clone, handleRestorePart: restore, handleReadPart: readPart,
    handleSaveDraft: save, handlePublish: publish, handleRebase: rebase,
  };
}


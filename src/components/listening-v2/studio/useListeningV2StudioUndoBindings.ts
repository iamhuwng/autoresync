import { useCallback, useEffect } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document } from '../../../types/listeningV2.types';
import type { ListeningV2PatchOptions } from './listeningV2Studio.types';
import { useListeningV2UndoHistory } from './useListeningV2UndoHistory';

export function hasServerCoupledBoundaryChange(
  prev: ListeningV2Document,
  next: ListeningV2Document,
): boolean {
  if (prev.parts.length !== next.parts.length) return true;
  for (let i = 0; i < prev.parts.length; i += 1) {
    const a = prev.parts[i];
    const b = next.parts[i];
    if (!a || !b) continue;
    if (
      a.libraryPin?.partMaterialId !== b.libraryPin?.partMaterialId
      || a.libraryPin?.versionId !== b.libraryPin?.versionId
    ) {
      return true;
    }
    const aAudioKey = `${a.audio?.audioUrl ?? ''}|${a.audio?.assetId ?? ''}|${a.audio?.externalAudio?.assetId ?? ''}`;
    const bAudioKey = `${b.audio?.audioUrl ?? ''}|${b.audio?.assetId ?? ''}|${b.audio?.externalAudio?.assetId ?? ''}`;
    if (aAudioKey !== bAudioKey) {
      return true;
    }
  }
  return false;
}

function isStudioUndoOwnerTarget(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement
    ? target
    : target instanceof Node
      ? target.parentElement
      : null;
  return Boolean(el?.closest('[data-lisv2-studio-undo-owner="true"]'));
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (isStudioUndoOwnerTarget(target)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(type);
  }
  return false;
}

interface UseListeningV2StudioUndoBindingsParams {
  readonly latestDocRef: React.MutableRefObject<ListeningV2Document>;
  readonly editingLockedRef: React.MutableRefObject<boolean>;
  readonly setDoc: React.Dispatch<React.SetStateAction<ListeningV2Document>>;
  readonly noteDocumentEdit: () => void;
  readonly setDirtySincePublish: React.Dispatch<React.SetStateAction<boolean>>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

export function useListeningV2StudioUndoBindings({
  latestDocRef,
  editingLockedRef,
  setDoc,
  noteDocumentEdit,
  setDirtySincePublish,
  onTrackAction,
}: UseListeningV2StudioUndoBindingsParams) {
  const undoHistory = useListeningV2UndoHistory();

  const patchDocument = useCallback(
    (
      updater: (current: ListeningV2Document) => ListeningV2Document,
      options?: ListeningV2PatchOptions,
    ): boolean => {
      if (editingLockedRef.current) return false;
      const prev = latestDocRef.current;
      const next = updater(prev);
      if (next === prev) return false;
      if (options?.barrier || hasServerCoupledBoundaryChange(prev, next)) {
        undoHistory.pushBarrier();
      } else {
        undoHistory.recordSnapshot(prev, {
          label: options?.label ?? 'Edited draft',
          coalesceKey: options?.coalesceKey,
        });
      }
      latestDocRef.current = next;
      setDoc(next);
      noteDocumentEdit();
      setDirtySincePublish(true);
      return true;
    },
    [editingLockedRef, latestDocRef, noteDocumentEdit, setDirtySincePublish, setDoc, undoHistory],
  );

  const handleUndo = useCallback(() => {
    if (editingLockedRef.current) return;
    const restored = undoHistory.undo(latestDocRef.current);
    if (!restored) return;
    latestDocRef.current = restored.doc;
    setDoc(restored.doc);
    noteDocumentEdit();
    setDirtySincePublish(true);
    onTrackAction?.('listeningV2StudioUndo', { label: restored.label });
    toast.info(`Undid: ${restored.label}`);
  }, [editingLockedRef, latestDocRef, noteDocumentEdit, onTrackAction, setDirtySincePublish, setDoc, undoHistory]);

  const handleRedo = useCallback(() => {
    if (editingLockedRef.current) return;
    const restored = undoHistory.redo(latestDocRef.current);
    if (!restored) return;
    latestDocRef.current = restored.doc;
    setDoc(restored.doc);
    noteDocumentEdit();
    setDirtySincePublish(true);
    onTrackAction?.('listeningV2StudioRedo', { label: restored.label });
    toast.info(`Redid: ${restored.label}`);
  }, [editingLockedRef, latestDocRef, noteDocumentEdit, onTrackAction, setDirtySincePublish, setDoc, undoHistory]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (editingLockedRef.current) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      const inStudioUndoOwner = isStudioUndoOwnerTarget(event.target);
      const key = event.key.toLowerCase();
      if (key === 'z') {
        if (event.shiftKey) {
          if (inStudioUndoOwner) event.preventDefault();
          if (!undoHistory.canRedo) return;
          event.preventDefault();
          handleRedo();
        } else {
          if (inStudioUndoOwner) event.preventDefault();
          if (!undoHistory.canUndo) return;
          event.preventDefault();
          handleUndo();
        }
      } else if (key === 'y' && !event.shiftKey) {
        if (inStudioUndoOwner) event.preventDefault();
        if (!undoHistory.canRedo) return;
        event.preventDefault();
        handleRedo();
      }
    };
    const onBeforeInput = (event: Event) => {
      const inputEvent = event as InputEvent;
      if (editingLockedRef.current) return;
      if (inputEvent.inputType !== 'historyUndo' && inputEvent.inputType !== 'historyRedo') return;
      if (!isStudioUndoOwnerTarget(inputEvent.target)) return;
      inputEvent.preventDefault();
      if (inputEvent.inputType === 'historyUndo') {
        if (undoHistory.canUndo) handleUndo();
      } else if (undoHistory.canRedo) {
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('beforeinput', onBeforeInput, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('beforeinput', onBeforeInput, true);
    };
  }, [editingLockedRef, handleRedo, handleUndo, undoHistory.canRedo, undoHistory.canUndo]);

  return {
    undoHistory,
    patchDocument,
    handleUndo,
    handleRedo,
  };
}

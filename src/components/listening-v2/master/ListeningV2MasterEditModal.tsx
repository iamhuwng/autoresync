import React, { useId, useRef, useState } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2Visibility } from '../../../services/listening-v2/listeningV2Publish.types';
import {
  validateListeningV2MasterFields,
  type ListeningV2MasterCompositionRecord,
  type ListeningV2MasterPartRef,
  type SelectableListeningV2Part,
} from '../../../services/listening-v2/listeningV2MasterComposition.service';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import { ListeningV2MasterPartPicker } from './ListeningV2MasterPartPicker';
import { ListeningV2MasterPartRow, type ProjectedPartRange } from './ListeningV2MasterPartRow';
import { ListeningV2MasterRepairPanel, REPAIRABLE_DIAGNOSTIC_STATES } from './ListeningV2MasterRepairPanel';
import { MasterMetadataFields, MasterNumberingReview } from './ListeningV2MasterFields';
import './ListeningV2MasterEditModal.css';

export interface ListeningV2MasterEditPayload {
  readonly mode: 'published' | 'draft';
  readonly title: string;
  readonly durationMinutes: number;
  readonly visibility: ListeningV2Visibility;
  readonly parts: readonly ListeningV2MasterPartRef[];
  readonly master: ListeningV2MasterCompositionRecord;
}

export interface ListeningV2MasterEditModalProps {
  readonly open: boolean;
  readonly currentTeacherId: string;
  readonly master: ListeningV2MasterCompositionRecord | null;
  readonly selectableParts?: readonly SelectableListeningV2Part[];
  readonly selectablePartsLoading?: boolean;
  readonly operation?: 'save' | 'publish' | 'refresh' | 'upgrade' | 'clone' | 'restore' | 'rebase' | 'select' | null;
  readonly trackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onClose: () => void;
  readonly onSaveDraft?: (payload: ListeningV2MasterEditPayload) => Promise<void> | void;
  readonly onPublish?: (payload: ListeningV2MasterEditPayload) => Promise<void> | void;
  readonly onRetryLoad?: (masterId: string, mode: 'published' | 'draft') => void;
  readonly onRefreshVersionStatus?: (
    master: ListeningV2MasterCompositionRecord, parts: readonly ListeningV2MasterPartRef[],
  ) => Promise<readonly ListeningV2MasterPartRef[] | undefined>;
  readonly onRebase?: (payload: ListeningV2MasterEditPayload) => Promise<ListeningV2MasterCompositionRecord | undefined>;
  readonly onReadPart?: (
    input: { master: ListeningV2MasterCompositionRecord; partRef: ListeningV2MasterPartRef },
    kind: 'upgrade' | 'select',
  ) => Promise<ListeningV2MasterPartRef | undefined>;
  readonly onOpenPartStudio?: (request: {
    readonly intent: 'edit' | 'remake';
    readonly partMaterialId?: string;
  }) => void;
  readonly onClonePart?: (payload: {
    readonly master: ListeningV2MasterCompositionRecord;
    readonly partRef: ListeningV2MasterPartRef;
  }) => Promise<ListeningV2MasterPartRef | undefined>;
  readonly onRestorePart?: (payload: {
    readonly master: ListeningV2MasterCompositionRecord;
    readonly partRef: ListeningV2MasterPartRef;
  }) => Promise<ListeningV2MasterPartRef | undefined>;
}

function computeProjectedRanges(parts: readonly ListeningV2MasterPartRef[]): ProjectedPartRange[] {
  let cursor = 1;
  return parts.map((part) => {
    const count = Math.max(0, part.questionCount);
    if (count === 0) return { start: null, end: null, label: '0 questions' };
    const start = cursor;
    const end = cursor + count - 1;
    cursor = end + 1;
    const range = start === end ? `Q${start}` : `Q${start}–${end}`;
    return { start, end, label: `${range} · ${count} ${count === 1 ? 'question' : 'questions'}` };
  });
}

function getNumberingSignature(parts: readonly ListeningV2MasterPartRef[]): string {
  return parts.map((p) => `${p.partMaterialId}:${p.versionId}:${p.questionCount}`).join('|');
}

function renumberSlots(parts: readonly ListeningV2MasterPartRef[]): ListeningV2MasterPartRef[] {
  return parts.map((part, idx) => ({ ...part, slot: (idx + 1) as ListeningV2PartNumber }));
}

function toMasterPartRefFromSelectable(
  selectable: SelectableListeningV2Part,
  slot: ListeningV2PartNumber,
): ListeningV2MasterPartRef {
  return {
    slot,
    partMaterialId: selectable.partMaterialId,
    versionId: selectable.versionId,
    ...(selectable.versionNumber !== undefined ? { versionNumber: selectable.versionNumber } : {}),
    title: selectable.title,
    ownerId: selectable.ownerId,
    visibility: selectable.visibility,
    state: 'published',
    ieltsPartType: selectable.ieltsPartType ?? slot,
    questionCount: selectable.questionCount,
    hasAudio: true,
    latestVersionId: selectable.versionId,
    ...(selectable.versionNumber !== undefined ? { latestVersionNumber: selectable.versionNumber } : {}),
    diagnostic: null,
  };
}

function isPublishBlocker(part: ListeningV2MasterPartRef, master: ListeningV2MasterCompositionRecord) {
  const retained = master.publishedParts?.some((ref) =>
    ref.partMaterialId === part.partMaterialId && ref.versionId === part.versionId);
  if (part.state === 'archived' && !retained) return true;
  const diagnostic = part.diagnostic;
  if (!diagnostic) return false;
  if (diagnostic.state === 'missing') return true;
  if (diagnostic.state === 'stale-draft-pin' && part.ownerId !== master.ownerId && !retained) return true;
  return !diagnostic.playable && !diagnostic.canVerifyOnPublish;
}

function useMasterEditState(master: ListeningV2MasterCompositionRecord) {
  const [title, setTitle] = useState(master.title);
  const [durationMinutes, setDurationMinutes] = useState(master.durationMinutes);
  const [visibility, setVisibility] = useState(master.visibility);
  const [parts, setParts] = useState(() => renumberSlots(master.parts));
  const [initialParts] = useState(master.mode === 'published' ? master.parts : []);
  const [reviewedSignature, setReviewedSignature] = useState<string | null>(null);
  const [pickerState, setPickerState] = useState<{ mode: 'add' | 'swap'; targetSlot?: ListeningV2PartNumber } | null>(null);
  const [actionError, setActionError] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const reviewBaseline = master.publishedParts ?? initialParts;

  const projectedRanges = computeProjectedRanges(parts);
  const initialQuestionTotal = reviewBaseline.reduce((total, part) => total + part.questionCount, 0);
  const currentQuestionTotal = parts.reduce((total, part) => total + part.questionCount, 0);
  const isCompositionUnresolved = master.compositionLoadState !== 'ready';
  const flaggedParts = parts.filter((p) => p.diagnostic && REPAIRABLE_DIAGNOSTIC_STATES.has(p.diagnostic.state));
  const blockerParts = flaggedParts.filter((part) => isPublishBlocker(part, master));
  const baselineSignature = getNumberingSignature(reviewBaseline);
  const workingSignature = getNumberingSignature(parts);
  const reviewSignature = JSON.stringify([baselineSignature, workingSignature]);
  const numberingChanged = baselineSignature !== workingSignature;
  const numberingConfirmed = reviewedSignature === reviewSignature;
  const setNumberingConfirmed = (confirmed: boolean) => setReviewedSignature(confirmed ? reviewSignature : null);
  const dirty = title.trim() !== master.title || durationMinutes !== master.durationMinutes ||
    visibility !== master.visibility || workingSignature !== getNumberingSignature(master.parts);
  const validation = validateListeningV2MasterFields(title, durationMinutes, parts.length);

  const applyPartsUpdate = (nextParts: readonly ListeningV2MasterPartRef[]) => {
    setParts(renumberSlots(nextParts));
    if (getNumberingSignature(nextParts) !== workingSignature) setNumberingConfirmed(false);
    setActionError('');
  };
  const applyRebase = (rebased: ListeningV2MasterCompositionRecord) => {
    setTitle(rebased.title);
    setDurationMinutes(rebased.durationMinutes);
    setVisibility(rebased.visibility);
    applyPartsUpdate(rebased.parts);
    setNumberingConfirmed(false);
  };

  return {
    title, setTitle, durationMinutes, setDurationMinutes, visibility, setVisibility,
    parts, dirty, numberingConfirmed, setNumberingConfirmed, pickerState, setPickerState,
    actionError, setActionError, validation, showErrors, setShowErrors,
    projectedRanges, initialQuestionTotal, currentQuestionTotal, isCompositionUnresolved,
    flaggedParts, blockerParts, numberingChanged, applyPartsUpdate, applyRebase,
  };
}

function useMasterEditHandlers(props: ListeningV2MasterEditModalProps, state: ReturnType<typeof useMasterEditState>) {
  const master = props.master!;
  const track = (action: string, meta?: Record<string, unknown>) =>
    props.trackAction?.('listening_v2_master_' + action, { masterId: master.masterId, ...meta });

  const replacePart = (target: ListeningV2MasterPartRef, replacement: ListeningV2MasterPartRef) =>
    state.applyPartsUpdate(state.parts.map((part) => part.partMaterialId === target.partMaterialId ? replacement : part));

  const handleMove = (index: number, delta: -1 | 1) => {
    const destination = index + delta;
    if (destination < 0 || destination >= state.parts.length) return;
    const copy = [...state.parts];
    const [moved] = copy.splice(index, 1);
    copy.splice(destination, 0, moved!);
    state.applyPartsUpdate(copy);
    track('part_moved', { partMaterialId: moved!.partMaterialId, from: index + 1, to: destination + 1 });
  };

  const handleUpgradeSlot = async (index: number) => {
    const target = state.parts[index];
    if (!target?.latestVersionId) return;
    const next = { ...target, versionId: target.latestVersionId, versionNumber: target.latestVersionNumber };
    const refreshed = props.onReadPart ? await props.onReadPart({ master, partRef: next }, 'upgrade') : next;
    if (!refreshed) return;
    replacePart(target, refreshed);
    track('pin_updated', { partMaterialId: target.partMaterialId, versionId: refreshed.versionId });
  };

  const selectPart = async (selectable: SelectableListeningV2Part, target?: ListeningV2MasterPartRef) => {
    if (state.parts.some((part) => part.partMaterialId === selectable.partMaterialId)) return;
    if (!target && state.parts.length >= 4) return;
    const slot = target?.slot ?? ((state.parts.length + 1) as ListeningV2PartNumber);
    const next = toMasterPartRefFromSelectable(selectable, slot);
    const refreshed = props.onReadPart ? await props.onReadPart({ master, partRef: next }, 'select') : next;
    if (!refreshed) return;
    if (target) replacePart(target, refreshed);
    else state.applyPartsUpdate([...state.parts, refreshed]);
    track(target ? 'part_swapped' : 'part_added', { partMaterialId: refreshed.partMaterialId, slot });
    state.setPickerState(null);
  };

  const handleClone = async (part: ListeningV2MasterPartRef) => {
    const result = await props.onClonePart?.({ master, partRef: part });
    if (result) replacePart(part, result);
  };

  const handleRestore = async (part: ListeningV2MasterPartRef) => {
    const result = await props.onRestorePart?.({ master, partRef: part });
    if (result) replacePart(part, result);
  };

  const removePart = (part: ListeningV2MasterPartRef) => {
    state.applyPartsUpdate(state.parts.filter((entry) => entry.partMaterialId !== part.partMaterialId));
    track('part_removed', { partMaterialId: part.partMaterialId, slot: part.slot });
  };

  const refresh = async () => {
    const parts = await props.onRefreshVersionStatus?.(master, state.parts);
    if (parts) state.applyPartsUpdate(parts);
  };
  const buildPayload = (): ListeningV2MasterEditPayload => ({
    mode: master.mode, title: state.title.trim(), durationMinutes: state.durationMinutes,
    visibility: state.visibility, parts: renumberSlots(state.parts), master,
  });
  const submit = (action: 'save' | 'publish' | 'rebase') => {
    state.setShowErrors(true);
    if (state.isCompositionUnresolved || Object.values(state.validation).some(Boolean)) return;
    if (action === 'publish' && (state.blockerParts.length > 0 || (state.numberingChanged && !state.numberingConfirmed))) {
      state.setActionError(state.blockerParts.length ? 'Repair or remove blocked Listening Parts before publishing.'
        : 'Confirm the updated part order and question numbering before publishing.');
      return;
    }
    state.setActionError('');
    const payload = buildPayload();
    if (action === 'rebase') {
      void props.onRebase?.(payload).then((rebased) => { if (rebased) state.applyRebase(rebased); });
    } else {
      void (action === 'save' ? props.onSaveDraft : props.onPublish)?.(payload);
    }
  };
  return { handleMove, handleUpgradeSlot, selectPart, handleClone, handleRestore, removePart, refresh, submit, track };
}

function MasterPartList({ state, handlers, busy, modalProps }: {
  readonly state: ReturnType<typeof useMasterEditState>;
  readonly handlers: ReturnType<typeof useMasterEditHandlers>;
  readonly busy: boolean;
  readonly modalProps: ListeningV2MasterEditModalProps;
}) {
  const { currentTeacherId, operation, onOpenPartStudio } = modalProps;
  return (
    <div className="listening-v2-master-modal__parts" role="list" aria-label="Master parts">
        {state.parts.length === 0 && !state.isCompositionUnresolved && <p>No Listening Parts in this Master yet.</p>}
        {state.parts.map((part, index) => (
          <ListeningV2MasterPartRow
            key={`${part.partMaterialId}-${index}`}
            part={part}
            index={index}
            total={state.parts.length}
            projectedRange={state.projectedRanges[index]!}
            currentTeacherId={currentTeacherId}
            busy={busy}
            cloning={operation === 'clone'}
            onMove={handlers.handleMove}
            onUpgrade={(idx) => { void handlers.handleUpgradeSlot(idx); }}
            onSwap={(slot) => state.setPickerState({ mode: 'swap', targetSlot: slot })}
            onEditStudio={(partId) => onOpenPartStudio?.({ intent: 'edit', partMaterialId: partId })}
            onClone={(target) => { void handlers.handleClone(target); }}
            onRemove={(idx) => handlers.removePart(state.parts[idx]!)}
          />
        ))}
      </div>
  );
}

function MasterModalBody(props: {
  readonly modalProps: ListeningV2MasterEditModalProps;
  readonly master: ListeningV2MasterCompositionRecord;
  readonly state: ReturnType<typeof useMasterEditState>;
  readonly handlers: ReturnType<typeof useMasterEditHandlers>;
  readonly busy: boolean;
}) {
  const { modalProps, master, state, handlers, busy } = props;
  const {
    currentTeacherId, selectableParts = [], selectablePartsLoading = false,
    operation, onOpenPartStudio, onRetryLoad,
  } = modalProps;

  return (
    <div className="listening-v2-master-modal__body">
      <MasterMetadataFields
        title={state.title}
        durationMinutes={state.durationMinutes}
        visibility={state.visibility}
        errors={state.showErrors ? state.validation : { title: '', duration: '' }}
        disabled={busy || state.isCompositionUnresolved}
        onTitleChange={state.setTitle}
        onDurationChange={state.setDurationMinutes}
        onVisibilityChange={state.setVisibility}
      />
      <div className="listening-v2-master-modal__toolbar">
        <div className="listening-v2-master-modal__toolbar-meta">
          <span className={`listening-v2-master-modal__dirty-pill ${state.dirty ? 'listening-v2-master-modal__dirty-pill--dirty' : ''}`}>
            {state.dirty ? 'Unsaved changes' : 'No unsaved changes'}
          </span>
          <span>{`${state.currentQuestionTotal} questions · ${state.parts.length}/4 parts`}</span>
        </div>
        <div className="listening-v2-master-modal__toolbar-actions">
          {state.isCompositionUnresolved && master.compositionLoadState !== 'loading' ? (
            <button type="button" onClick={() => onRetryLoad?.(master.masterId, master.mode)}>Retry loading</button>
          ) : (
            <button type="button" disabled={busy || state.isCompositionUnresolved} onClick={() => { void handlers.refresh(); }}>
              {operation === 'refresh' ? 'Refreshing…' : 'Refresh version status'}
            </button>
          )}
          <button type="button" disabled={busy || state.isCompositionUnresolved || state.parts.length >= 4} onClick={() => state.setPickerState({ mode: 'add' })}>
            + Add Part from Library
          </button>
        </div>
      </div>

      {state.isCompositionUnresolved && (
        <div className="listening-v2-master-modal__banner listening-v2-master-modal__banner--info" role="status">
          {master.compositionLoadState === 'loading'
            ? 'Loading Listening V2 Master composition…'
            : master.compositionLoadError || 'Master composition references are unavailable. Reopen or refresh before publishing.'}
        </div>
      )}
      {state.validation.parts && !state.isCompositionUnresolved && (
        <div className="listening-v2-master-modal__banner" role="alert">
          Keep at least 2 Parts and at most 4 Parts to save or publish. Add a Listening Part from the library.
        </div>
      )}
      {state.flaggedParts.length > 0 && (
        <>
          <div className="listening-v2-master-modal__banner" role="status">
            {state.blockerParts.length > 0
              ? `${state.blockerParts.length} Listening ${state.blockerParts.length === 1 ? 'Part blocks' : 'Parts block'} publishing until repaired or removed.`
              : 'Review the library warnings below. Publishing verifies the pinned versions and audio.'}
          </div>
          <ListeningV2MasterRepairPanel
            flaggedParts={state.flaggedParts}
            selectableParts={selectableParts}
            selectedPartIds={state.parts.map((p) => p.partMaterialId)}
            busy={busy}
            blockerPartIds={state.blockerParts.map((part) => part.partMaterialId)}
            onReplacePart={(target, replacement) => { void handlers.selectPart(replacement, target); }}
            onRestorePart={(target) => { void handlers.handleRestore(target); }}
            onRemovePart={handlers.removePart}
            onRemakePart={(target) => onOpenPartStudio?.({ intent: 'remake', partMaterialId: target.partMaterialId })}
          />
        </>
      )}
      {state.pickerState && (
        <ListeningV2MasterPartPicker
          mode={state.pickerState.mode}
          targetSlot={state.pickerState.targetSlot}
          parts={selectableParts}
          currentTeacherId={currentTeacherId}
          selectedPartIds={state.parts.map((p) => p.partMaterialId)}
          loading={selectablePartsLoading}
          busy={busy}
          onSelectPart={(part) => {
            const target = state.pickerState?.targetSlot;
            void handlers.selectPart(part, target ? state.parts[target - 1] : undefined);
          }}
          onClose={() => state.setPickerState(null)}
        />
      )}

      <MasterPartList state={state} handlers={handlers} busy={busy} modalProps={modalProps} />

      {state.numberingChanged && (
        <MasterNumberingReview
          parts={state.parts}
          projectedRanges={state.projectedRanges}
          initialQuestionTotal={state.initialQuestionTotal}
          currentQuestionTotal={state.currentQuestionTotal}
          confirmed={state.numberingConfirmed}
          disabled={busy}
          onConfirmChange={(checked) => {
            state.setNumberingConfirmed(checked);
            if (checked) {
              state.setActionError('');
              handlers.track('numbering_reviewed');
            }
          }}
        />
      )}
    </div>
  );
}

function MasterEditDialog(props: ListeningV2MasterEditModalProps & { master: ListeningV2MasterCompositionRecord }) {
  const { master, operation, onClose } = props;
  const panelRef = useRef<HTMLElement | null>(null);
  const discardMessageId = useId();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const state = useMasterEditState(master);
  const handlers = useMasterEditHandlers(props, state);
  const busy = Boolean(operation);
  const needsRebase = Boolean(master.draftStatus && master.draftStatus !== 'ready');
  const disableSave = busy || needsRebase || state.isCompositionUnresolved || Boolean(state.validation.parts);
  const requestClose = () => {
    if (busy) return;
    if (confirmDiscard) setConfirmDiscard(false);
    else if (state.dirty) setConfirmDiscard(true);
    else onClose();
  };

  useFocusTrap({ active: true, containerRef: panelRef, onClose: requestClose, focusResetKey: confirmDiscard });

  const eyebrowText = master.mode === 'published'
    ? `Published Master Test${master.publishedVersionNumber ? ` · v${master.publishedVersionNumber}` : ''}`
    : 'Draft Master Test';

  return (
    <div className="listening-v2-master-modal" role="presentation">
      <div className="listening-v2-master-modal__scrim" onClick={requestClose} />
      <section
        ref={panelRef}
        className={`listening-v2-master-modal__panel${confirmDiscard ? ' listening-v2-master-modal__panel--compact' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={confirmDiscard ? 'Discard unsaved changes?' : 'Edit Listening V2 Master'}
        aria-describedby={confirmDiscard ? discardMessageId : undefined}
        data-testid="listening-v2-master-edit-modal"
      >
        <header className="listening-v2-master-modal__header">
          <div>
            <p className="listening-v2-master-modal__eyebrow">{eyebrowText}</p>
            <h2>{confirmDiscard ? 'Discard unsaved changes?' : 'Edit Listening V2 Master'}</h2>
          </div>
          {!confirmDiscard && (
            <button type="button" className="listening-v2-master-modal__close" aria-label="Close master editor" disabled={busy} onClick={requestClose}>
              ×
            </button>
          )}
        </header>

        {confirmDiscard ? (
          <div className="listening-v2-master-modal__body">
            <p id={discardMessageId}>Your edits since the last save will be lost.</p>
            <div className="listening-v2-master-modal__toolbar-actions">
              <button type="button" onClick={() => setConfirmDiscard(false)} aria-describedby={discardMessageId}>Keep editing</button>
              <button type="button" className="listening-v2-master-modal__btn-danger" onClick={() => {
                handlers.track('changes_discarded');
                onClose();
              }}>Discard changes</button>
            </div>
          </div>
        ) : (
          <MasterModalBody modalProps={props} master={master} state={state} handlers={handlers} busy={busy} />
        )}

        {!confirmDiscard && (
          <footer className="listening-v2-master-modal__footer">
            {state.actionError && <p className="listening-v2-master-modal__footer-error" role="alert">{state.actionError}</p>}
            {needsRebase && (
              <>
                <p className="listening-v2-master-modal__footer-error" role="status">
                  {master.draftStatus === 'missing' ? 'Recreate the working draft from the published Master.'
                    : 'The Master changed. Rebase before saving or publishing.'}
                </p>
                <button type="button" disabled={busy || Boolean(state.validation.parts)} onClick={() => handlers.submit('rebase')}>
                  {operation === 'rebase' ? 'Rebasing…'
                    : master.publishedVersionId ? 'Rebase onto latest published version' : 'Rebase onto latest draft'}
                </button>
              </>
            )}
            <button type="button" disabled={disableSave} onClick={() => handlers.submit('save')}>
              {operation === 'save' ? 'Saving…' : 'Save Draft'}
            </button>
            <button
              type="button"
              className="listening-v2-master-modal__btn-primary"
              disabled={disableSave || state.blockerParts.length > 0}
              onClick={() => handlers.submit('publish')}
            >
              {operation === 'publish' ? 'Publishing…' : 'Publish Master'}
            </button>
          </footer>
        )}
      </section>
    </div>
  );
}

export const ListeningV2MasterEditModal: React.FC<ListeningV2MasterEditModalProps> = (props) =>
  props.open && props.master
    ? <MasterEditDialog key={`${props.master.masterId}:${props.master.compositionLoadState}`} {...props} master={props.master} />
    : null;

export default ListeningV2MasterEditModal;

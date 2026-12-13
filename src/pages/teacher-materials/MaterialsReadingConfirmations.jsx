import React, { useId, useLayoutEffect, useRef } from 'react';
import { useDialogToastTarget } from '../../components/modern/ToastNotification';
import './MaterialsReadingConfirmations.css';

function ReadingConfirmation({ label, busy = false, onCancel, children }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  useDialogToastTarget(dialogRef, true);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    // Let showModal focus Cancel after the dialog enters the top layer.
    dialog.querySelector('[data-initial-focus]').setAttribute('autofocus', '');
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="teacher-materials-confirm-modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(event) => {
        if (!busy && event.target === event.currentTarget) onCancel();
      }}
    >
      <section className="teacher-materials-confirm-modal__panel">
        <h2 id={titleId}>{label}</h2>
        {children}
      </section>
    </dialog>
  );
}

export function MaterialsPassageArchiveConfirmation({ title, usageCounts, acknowledged, onAcknowledge, onCancel, onConfirm }) {
  const { masterRefCount, bookRefCount, activeHomeworkCount } = usageCounts;
  const usedElsewhere = masterRefCount > 0 || bookRefCount > 0 || activeHomeworkCount > 0;

  return (
    <ReadingConfirmation label="Archive Reading Passage?" onCancel={onCancel}>
      <p>
        {`"${title || 'This Reading Passage'}" will leave active library surfaces and normal add-existing pickers.`}
      </p>
      <div className="teacher-materials-confirm-modal__summary">
        <span>{`${masterRefCount} affected ${masterRefCount === 1 ? 'master' : 'masters'}`}</span>
        <span>{`${bookRefCount} affected ${bookRefCount === 1 ? 'Book' : 'Books'}`}</span>
        <span>{`${activeHomeworkCount} active assignment ${activeHomeworkCount === 1 ? 'blocker' : 'blockers'}`}</span>
      </div>
      <p>Existing assigned work and saved results stay available from frozen snapshots.</p>
      {usedElsewhere && (
        <label className="teacher-materials-confirm-modal__check">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => onAcknowledge(event.target.checked)}
          />
          <span>I understand this passage is used elsewhere and those materials may need repair.</span>
        </label>
      )}
      <div className="teacher-materials-confirm-modal__actions">
        <button type="button" data-initial-focus onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          disabled={usedElsewhere && !acknowledged}
          onClick={onConfirm}
        >
          Remove from library
        </button>
      </div>
    </ReadingConfirmation>
  );
}

export function MaterialsMasterRemovalConfirmation({
  title,
  passageRefs,
  ownerId,
  teacherId,
  acknowledged,
  removing,
  onAcknowledge,
  onCancel,
  onConfirm,
}) {
  const nonOwnedCount = passageRefs.filter((passageRef) => {
    const passageOwnerId = passageRef?.ownerId || ownerId;
    return passageOwnerId && passageOwnerId !== teacherId;
  }).length;
  const linkedRemovalBlocked = nonOwnedCount > 0;
  const linkedRemovalDisabled = linkedRemovalBlocked || !acknowledged || removing;
  const passageCountLabel = `${passageRefs.length} linked Reading Passage${passageRefs.length === 1 ? '' : 's'}`;

  return (
    <ReadingConfirmation label="Remove Reading V2 master?" busy={removing} onCancel={onCancel}>
      <p>
        {`"${title}" can be removed by itself, or with its owned linked Reading Passages.`}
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
          checked={acknowledged}
          onChange={(event) => onAcknowledge(event.target.checked)}
        />
        <span>I understand linked passages may be used by other masters, Books, or active assignment setup.</span>
      </label>
      <div className="teacher-materials-confirm-modal__actions">
        <button
          type="button"
          data-initial-focus
          onClick={onCancel}
          disabled={removing}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onConfirm({ includeLinkedPassages: false })}
          disabled={removing}
        >
          Remove master only
        </button>
        <button
          type="button"
          disabled={linkedRemovalDisabled}
          onClick={() => onConfirm({ includeLinkedPassages: true })}
        >
          Remove master and linked passages
        </button>
      </div>
    </ReadingConfirmation>
  );
}

export function MaterialsPassageRestoreConfirmation({ title, onCancel, onConfirm }) {
  return (
    <ReadingConfirmation label="Restore Reading Passage" onCancel={onCancel}>
      <p>
        {`"${title || 'This Reading Passage'}" will return to active library surfaces with the same passage id and version.`}
      </p>
      <div className="teacher-materials-confirm-modal__actions">
        <button type="button" data-initial-focus onClick={onCancel}>
          Cancel
        </button>
        <button type="button" onClick={() => onConfirm('private')}>
          Restore as Private
        </button>
        <button type="button" onClick={() => onConfirm('public')}>
          Restore as Public
        </button>
      </div>
    </ReadingConfirmation>
  );
}

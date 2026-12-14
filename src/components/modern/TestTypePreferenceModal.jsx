import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconChevronDown, IconChevronUp, IconX } from '@tabler/icons-react';
import {
  DEFAULT_MATERIAL_TEST_TYPES,
  sortMaterialTestTypesByDisplayOrder,
} from '../../services/materialCatalog/testTypeConfig.service';

import { useDialogToastTarget } from './ToastNotification';
import './TestTypePreferenceModal.css';
import '../teacher-ui/TeacherMaterialsModals.css';

const EXPECTED_PINNED_LIMIT = 4;

const isActiveTeacherSelectable = (testType) =>
  testType?.active !== false && testType?.teacherSelectable !== false;

const toId = (value) => String(value ?? '');

const getDefaultPinnedIds = (activeTestTypes) =>
  [...activeTestTypes]
    .sort((left, right) => {
      const leftRank = Number.isFinite(left.defaultPinnedRank)
        ? left.defaultPinnedRank
        : Number.MAX_SAFE_INTEGER;
      const rightRank = Number.isFinite(right.defaultPinnedRank)
        ? right.defaultPinnedRank
        : Number.MAX_SAFE_INTEGER;

      return (
        leftRank - rightRank ||
        left.displayOrder - right.displayOrder ||
        left.label.localeCompare(right.label)
      );
    })
    .map((testType) => toId(testType.testTypeId));

const resolveInitialSelection = (pinnedTestTypeIds, activeTestTypes, expectedCount) => {
  const selected = Array.isArray(pinnedTestTypeIds)
    ? pinnedTestTypeIds.map(toId).slice(0, expectedCount)
    : [];

  getDefaultPinnedIds(activeTestTypes).forEach((id) => {
    if (selected.length < expectedCount && !selected.includes(id)) {
      selected.push(id);
    }
  });

  activeTestTypes.forEach((testType) => {
    const id = toId(testType.testTypeId);
    if (selected.length < expectedCount && !selected.includes(id)) {
      selected.push(id);
    }
  });

  return selected;
};

const moveItem = (items, fromIndex, toIndex) => {
  if (toIndex < 0 || toIndex >= items.length) {
    return items;
  }

  const next = [...items];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
};

const TestTypePreferenceModal = ({
  opened,
  testTypes = DEFAULT_MATERIAL_TEST_TYPES,
  pinnedTestTypeIds,
  waitingForPins = false,
  pinReadFailed = false,
  onCancel,
  onSave,
}) => {
  const dialogRef = useRef(null);
  useDialogToastTarget(dialogRef, opened);
  const allById = useMemo(
    () => new Map((testTypes ?? []).map((testType) => [toId(testType.testTypeId), testType])),
    [testTypes],
  );
  const activeTestTypes = useMemo(
    () => sortMaterialTestTypesByDisplayOrder((testTypes ?? []).filter(isActiveTeacherSelectable)),
    [testTypes],
  );
  const activeById = useMemo(
    () => new Map(activeTestTypes.map((testType) => [toId(testType.testTypeId), testType])),
    [activeTestTypes],
  );
  const expectedCount = Math.min(EXPECTED_PINNED_LIMIT, activeTestTypes.length);
  const [selectedIds, setSelectedIds] = useState([]);
  const [saving, setSaving] = useState(false);

  const canEditPins = !waitingForPins && !pinReadFailed;

  const initialSelection = useMemo(
    () => (canEditPins ? resolveInitialSelection(pinnedTestTypeIds, activeTestTypes, expectedCount) : []),
    [activeTestTypes, canEditPins, expectedCount, pinnedTestTypeIds],
  );

  useEffect(() => {
    if (!opened || !canEditPins) {
      return;
    }

    setSelectedIds(initialSelection);
  }, [canEditPins, initialSelection, opened]);

  const hasUnsavedChanges = useMemo(
    () =>
      canEditPins &&
      (selectedIds.length !== initialSelection.length ||
        selectedIds.some((id, index) => id !== initialSelection[index])),
    [canEditPins, initialSelection, selectedIds],
  );

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (opened === dialog.open) return;

    if (opened && dialog.showModal) dialog.showModal();
    else if (!opened && dialog.close) dialog.close();
    else dialog.open = opened;
  }, [opened]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !opened || saving || hasUnsavedChanges || ('closedBy' in HTMLDialogElement.prototype)) return undefined;
    let pressedOutside = false;
    const outside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    };
    const down = (event) => { pressedOutside = outside(event); };
    const up = (event) => { if (pressedOutside && outside(event)) onCancel?.(); pressedOutside = false; };
    dialog.addEventListener('pointerdown', down);
    dialog.addEventListener('pointerup', up);
    return () => { dialog.removeEventListener('pointerdown', down); dialog.removeEventListener('pointerup', up); };
  }, [hasUnsavedChanges, opened, onCancel, saving]);

  const unavailableSelections = selectedIds
    .map((id) => allById.get(id))
    .filter((testType) => testType && !activeById.has(toId(testType.testTypeId)));
  const hasDuplicateSelections = new Set(selectedIds).size !== selectedIds.length;
  const hasWrongCount = selectedIds.length !== expectedCount;
  const unavailableMessage = unavailableSelections.length > 0
    ? `${unavailableSelections.map((testType) => testType.label).join(', ')} is unavailable. Replace before saving.`
    : '';
  const validationMessage =
    unavailableMessage ||
    (hasDuplicateSelections ? 'Choose each Test Type once.' : '') ||
    (hasWrongCount ? `Choose exactly ${expectedCount} Test Types.` : '');
  const canSave =
    canEditPins &&
    Boolean(onSave) &&
    expectedCount > 0 &&
    !validationMessage &&
    !saving;

  const handleSelect = (index, nextId) => {
    setSelectedIds((current) => current.map((id, currentIndex) => (currentIndex === index ? nextId : id)));
  };

  const handleTab = (event) => {
    if (event.key !== 'Tab' || event.defaultPrevented) return;

    // Native modality keeps the page inert, but Tab can still leave for browser chrome.
    const stops = Array.from(event.currentTarget.querySelectorAll(':is(button, select)'))
      .filter((control) => !control.disabled);
    const first = stops[0];
    const last = stops.at(-1);
    const boundary = event.shiftKey ? first : last;
    if (event.target === boundary) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  const handleSave = async () => {
    if (!canSave) {
      return;
    }

    setSaving(true);

    try {
      await onSave(selectedIds);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="tm-modal tm-modal--md test-type-preference-modal"
      aria-labelledby="test-type-preference-title"
      onKeyDown={handleTab}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) {
          onCancel?.();
        }
      }}
      {...{ closedby: saving ? 'none' : hasUnsavedChanges ? 'closerequest' : 'any' }}
    >
        <header className="tm-header test-type-preference-modal__header">
          <div>
            <h1 id="test-type-preference-title" className="tm-title">Test Type preferences</h1>
          </div>
          <button
            type="button"
            className="tm-close-btn test-type-preference-modal__close"
            aria-label="Close Test Type preferences"
            disabled={saving}
            onClick={() => {
              if (!saving) onCancel?.();
            }}
          >
            <IconX size={18} aria-hidden="true" />
          </button>
        </header>

        {waitingForPins && !pinReadFailed && (
          <p className="test-type-preference-modal__microcopy" role="status">
            Loading Test Type preferences.
          </p>
        )}
        {pinReadFailed && (
          <p className="test-type-preference-modal__microcopy" role="status">
            Could not load your pinned Test Types. Reopen Pins to retry.
          </p>
        )}

        {canEditPins && activeTestTypes.length < EXPECTED_PINNED_LIMIT && (
          <p className="test-type-preference-modal__microcopy">
            Only {activeTestTypes.length} active Test Types are available. All available types will be saved.
          </p>
        )}

        <div className="test-type-preference-modal__list">
          {canEditPins && selectedIds.map((selectedId, index) => {
            const selected = allById.get(selectedId);
            const selectedLabel = selected?.label ?? selectedId;
            const isUnavailable = selected && !activeById.has(selectedId);

            return (
              <div
                key={index}
                className={`test-type-preference-modal__row${isUnavailable ? ' is-unavailable' : ''}`}
              >
                <span className="test-type-preference-modal__rank">{index + 1}</span>
                <label className="test-type-preference-modal__field">
                  <span>Pinned Test Type {index + 1}</span>
                  <select
                    value={selectedId}
                    aria-label={`Pinned Test Type ${index + 1}`}
                    onChange={(event) => handleSelect(index, event.target.value)}
                  >
                    {isUnavailable && (
                      <option value={selectedId} disabled>
                        {selectedLabel} (unavailable)
                      </option>
                    )}
                    {activeTestTypes.map((testType) => (
                      <option key={testType.testTypeId} value={testType.testTypeId}>
                        {testType.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="test-type-preference-modal__moves">
                  <button
                    type="button"
                    onClick={() => setSelectedIds((current) => moveItem(current, index, index - 1))}
                    disabled={index === 0}
                    aria-label={`Move ${selectedLabel} up`}
                  >
                    <IconChevronUp size={16} aria-hidden="true" /> <span>Up</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds((current) => moveItem(current, index, index + 1))}
                    disabled={index === selectedIds.length - 1}
                    aria-label={`Move ${selectedLabel} down`}
                  >
                    <IconChevronDown size={16} aria-hidden="true" /> <span>Down</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {canEditPins && validationMessage && (
          <p className="test-type-preference-modal__error" role="alert">
            {validationMessage}
          </p>
        )}

        <footer className="tm-footer test-type-preference-modal__footer">
          <div className="test-type-preference-modal__breadcrumb" aria-label="Materials shelf order">
            {selectedIds.map((id, index) => (
              <React.Fragment key={`${id}-${index}`}>
                <span>{allById.get(id)?.shortLabel || allById.get(id)?.label || id}</span>
                {index < selectedIds.length - 1 && <span aria-hidden="true">&rsaquo;</span>}
              </React.Fragment>
            ))}
          </div>
          <div className="tm-footer__actions">
          <button
            type="button"
            className="tm-btn"
            disabled={saving}
            onClick={() => {
              if (!saving) onCancel?.();
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="tm-btn tm-btn--primary"
            onClick={handleSave}
            disabled={!canSave}
          >
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
          </div>
        </footer>
    </dialog>
  );
};

export default TestTypePreferenceModal;

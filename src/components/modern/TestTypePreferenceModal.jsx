import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MATERIAL_TEST_TYPES,
  sortMaterialTestTypesByDisplayOrder,
} from '../../services/materialCatalog/testTypeConfig.service';

import { Button } from './Button';
import { useDialogToastTarget } from './ToastNotification';
import './TestTypePreferenceModal.css';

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

  useEffect(() => {
    if (!opened || !canEditPins) {
      return;
    }

    setSelectedIds(resolveInitialSelection(pinnedTestTypeIds, activeTestTypes, expectedCount));
  }, [activeTestTypes, canEditPins, expectedCount, opened, pinnedTestTypeIds]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (opened === dialog.open) return;

    if (opened && dialog.showModal) dialog.showModal();
    else if (!opened && dialog.close) dialog.close();
    else dialog.open = opened;
  }, [opened]);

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
      className="test-type-preference-modal"
      aria-labelledby="test-type-preference-title"
      onKeyDown={handleTab}
      onCancel={(event) => {
        event.preventDefault();
        onCancel?.();
      }}
    >
        <header className="test-type-preference-modal__header">
          <div>
            <h2 id="test-type-preference-title">Test Type preferences</h2>
            <p>Choose which Test Types appear first in Materials.</p>
          </div>
          <button
            type="button"
            className="test-type-preference-modal__close"
            aria-label="Close Test Type preferences"
            onClick={onCancel}
          >
            x
          </button>
        </header>

        {waitingForPins && !pinReadFailed && <p role="status">Loading Test Type preferences.</p>}
        {pinReadFailed && <p role="status">Could not load your pinned Test Types. Reopen Pins to retry.</p>}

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
                    Up
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds((current) => moveItem(current, index, index + 1))}
                    disabled={index === selectedIds.length - 1}
                    aria-label={`Move ${selectedLabel} down`}
                  >
                    Down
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

        <footer className="test-type-preference-modal__footer">
          <Button variant="glass" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={!canSave} loading={saving}>
            Save preferences
          </Button>
        </footer>
    </dialog>
  );
};

export default TestTypePreferenceModal;

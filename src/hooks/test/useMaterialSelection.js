import { useCallback, useEffect, useMemo, useState } from 'react';

export const getTestSelectionId = (item) => String(item?.id || item?.materialId || '');
export const getDraftSelectionId = (draft) => (draft?.id ? `${draft.draftKind || 'thcs'}:${draft.id}` : '');
export const getBookSelectionId = (book) => String(book?.bookId || book?.id || '');
export const getReadingPassageId = (passage) => String(passage?.materialId || passage?.id || '');

const EMPTY_IDS = [];

export function useMaterialSelection({ ownerId, collection, tests, drafts, passages, books }) {
  const scope = JSON.stringify([ownerId, collection]);
  const [selection, setSelection] = useState({ scope, ids: EMPTY_IDS });
  if (selection.scope !== scope) setSelection({ scope, ids: EMPTY_IDS });
  const ids = selection.scope === scope ? selection.ids : EMPTY_IDS;

  const setSelectedMaterialIds = useCallback((update) => {
    setSelection((current) => {
      if (current.scope !== scope) return current;
      const next = typeof update === 'function' ? update(current.ids) : update;
      return next === current.ids ? current : { scope, ids: next };
    });
  }, [scope]);

  const activeCollection = useMemo(() => ({
    my: { rows: tests, key: getTestSelectionId },
    public: { rows: tests, key: getTestSelectionId },
    drafts: { rows: drafts, key: getDraftSelectionId },
    'reading-passage': { rows: passages, key: getReadingPassageId },
    book: { rows: books, key: getBookSelectionId },
  })[collection], [books, collection, drafts, passages, tests]);

  useEffect(() => {
    const visibleIds = new Set(activeCollection?.rows.map(activeCollection.key));
    setSelectedMaterialIds((current) => {
      const next = current.filter((id) => visibleIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [activeCollection, setSelectedMaterialIds]);

  const toggleMaterial = useCallback((id) => {
    if (!id) return;
    setSelectedMaterialIds((current) => (
      current.includes(id) ? current.filter((selected) => selected !== id) : [...current, id]
    ));
  }, [setSelectedMaterialIds]);

  const selectedMaterialIdSet = useMemo(() => new Set(ids), [ids]);
  const selectedActiveMaterials = useMemo(() => (
    activeCollection?.rows.filter((row) => selectedMaterialIdSet.has(activeCollection.key(row))) ?? EMPTY_IDS
  ), [activeCollection, selectedMaterialIdSet]);

  return { selectedMaterialIdSet, selectedActiveMaterials, setSelectedMaterialIds, toggleMaterial };
}

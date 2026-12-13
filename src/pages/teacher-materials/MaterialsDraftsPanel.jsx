import React from 'react';
import { Button } from '../../components/modern';
import { AlertTriangleIcon } from '../../components/modern/icons.jsx';
import MaterialListView from '../../components/modern/MaterialListView';
import { toDraftMaterialListRow } from '../../components/modern/materialListAdapter';
import { getDraftSelectionId } from '../../hooks/test/useMaterialSelection';
import { prefetchListeningV2Studio } from '../../utils/prefetchListeningV2Studio';
import { CollectionLoading, CollectionMessage } from './MaterialsCollectionPanels';

export default function MaterialsDraftsPanel({
  children,
  drafts,
  hasFilters,
  loading,
  error,
  partialError,
  selectedMaterialIdSet,
  onRetry,
  onClearFilters,
  onCreate,
  onToggleSelection,
  onResume,
  onDelete,
}) {
  const prefetchDraftStudio = () => {
    if (drafts.some((draft) => draft?.draftKind === 'listening-v2')) {
      prefetchListeningV2Studio();
    }
  };

  const draftRows = drafts.map((draft) => toDraftMaterialListRow(draft, {
    selected: selectedMaterialIdSet.has(getDraftSelectionId(draft)),
    handlers: {
      onToggleSelection,
      onResume,
      onDelete,
    },
  }));

  return (
    <div>
      {children}
      {!loading && !error && hasFilters && (
        <div className="teacher-drafts-summary-bar">
          <button
            type="button"
            className="teacher-drafts-summary-bar__clear"
            onClick={onClearFilters}
          >
            Clear filters
          </button>
        </div>
      )}

      {partialError && !loading && !error && (
        <div className="teacher-drafts-partial-warning" role="status">
          <AlertTriangleIcon size={16} aria-hidden="true" />
          <span>Some draft sources could not load: {partialError}</span>
          <Button variant="secondary" size="sm" onClick={() => void onRetry()}>
            Retry
          </Button>
        </div>
      )}

      {loading && drafts.length === 0 ? (
        <CollectionLoading label="Loading drafts..." />
      ) : error ? (
        <CollectionMessage isError title="Could not load drafts" onRetry={onRetry}>
          {error}
        </CollectionMessage>
      ) : drafts.length === 0 ? (
        <CollectionMessage
          title={hasFilters ? 'No matching drafts' : 'No drafts yet'}
          action={hasFilters ? (
            <button type="button" onClick={onClearFilters}>
              Clear filters
            </button>
          ) : (
            <button type="button" onClick={onCreate}>
              Create New Test
            </button>
          )}
        >
          {hasFilters
            ? 'Try adjusting your search or draft type filter.'
            : 'Drafts you save while creating IELTS Reading, IELTS Listening, IELTS Writing, or THCS-THPT tests will appear here.'}
        </CollectionMessage>
      ) : (
        <div onMouseEnter={prefetchDraftStudio} onFocus={prefetchDraftStudio}>
          <MaterialListView
            actionLayout="ledger"
            showLoadedCount={false}
            rows={draftRows}
            itemLabel="drafts"
          />
        </div>
      )}
    </div>
  );
}

import React from 'react';
import { Card } from '../../components/modern';
import MaterialListView from '../../components/modern/MaterialListView';
import { isListeningV2Item, toBookMaterialListRow } from '../../components/modern/materialListAdapter';
import { getBookSelectionId } from '../../hooks/test/useMaterialSelection';
import { prefetchListeningV2Studio } from '../../utils/prefetchListeningV2Studio';
import { prefetchReadingV2Studio } from '../../utils/prefetchReadingV2Studio';

export function CollectionLoading({ label }) {
  return (
    <div className="materials-collection-loading" role="status">
      <span className="materials-collection-loading__spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function CollectionMessage({ title, children, isError = false, onRetry, action }) {
  return (
    <Card variant="glass" className="materials-collection-message">
      <h3 className={isError ? 'materials-collection-message__title is-error' : 'materials-collection-message__title'}>
        {title}
      </h3>
      <p>{children}</p>
      {isError && onRetry && <button type="button" onClick={() => void onRetry()}>Retry</button>}
      {!isError && action}
    </Card>
  );
}

export function MaterialsAssessmentsPanel({ loading, error, tests, rows, hasMore, hasFilters, isPublic, onRetry }) {
  const prefetchAssessmentStudios = () => {
    if (tests.some(isListeningV2Item)) prefetchListeningV2Studio();
    if (tests.some((item) => item?.deliveryEngine === 'reading-v2')) prefetchReadingV2Studio();
  };

  if (loading && rows.length === 0) return <CollectionLoading label="Loading materials..." />;
  if (error) return <CollectionMessage isError title="Materials unavailable" onRetry={onRetry}>{error}</CollectionMessage>;
  if (tests.length === 0) {
    const emptyTitle = isPublic ? 'No public materials found' : 'No materials yet';
    const title = hasMore ? 'No matches in loaded materials' : hasFilters ? 'No matching materials' : emptyTitle;
    const description = isPublic ? 'No public materials match this view.' : 'Create your first material to get started.';
    return (
      <CollectionMessage title={title}>
        {hasFilters ? 'Try another search or filter.' : description}
      </CollectionMessage>
    );
  }

  return (
    <div onMouseEnter={prefetchAssessmentStudios} onFocus={prefetchAssessmentStudios}>
      <MaterialListView
        actionLayout="ledger"
        showLoadedCount={false}
        rows={rows}
        itemLabel={isPublic ? 'public materials' : 'materials'}
      />
    </div>
  );
}

export function MaterialsReadingPassagesPanel({ loading, error, rows, hasMore, hasFilters, onRetry }) {
  if (loading && rows.length === 0) return <CollectionLoading label="Loading Reading Passages..." />;
  if (error) return <CollectionMessage isError title="Reading Passages unavailable" onRetry={onRetry}>{error}</CollectionMessage>;
  if (rows.length === 0) {
    return (
      <CollectionMessage title={hasMore ? 'No matches in loaded Reading Passages' : 'No Reading Passages found'}>
        {hasFilters
          ? 'Try another search or Test Type.'
          : 'Passages will appear after Reading V2 full tests are published or imported.'}
      </CollectionMessage>
    );
  }

  return (
    <div onMouseEnter={prefetchReadingV2Studio} onFocus={prefetchReadingV2Studio}>
      <MaterialListView actionLayout="ledger" showLoadedCount={false} rows={rows} itemLabel="Reading Passages" />
    </div>
  );
}

export function MaterialsBooksPanel({ loading, error, books, hasMore, hasFilters, scope, canOpenEditor,
  selectedIds, isSelectable, onToggleSelection, onOpen, onCreateSuccessor, onArchive, onRetry }) {
  if (loading && books.length === 0) return <CollectionLoading label="Loading Books..." />;
  if (error) return <CollectionMessage isError title="Books unavailable" onRetry={onRetry}>{error}</CollectionMessage>;

  const isPublic = scope === 'public';
  if (books.length === 0) {
    const emptyTitle = isPublic ? 'No public Books found' : 'No Books yet';
    const emptyDescription = isPublic ? 'No public Books match this view.' : 'Create a Book draft to start organizing materials.';
    return (
      <CollectionMessage title={hasMore ? 'No matches in loaded Books' : hasFilters ? 'No matching Books' : emptyTitle}>
        {hasFilters ? 'Try another search or Test Type.' : emptyDescription}
      </CollectionMessage>
    );
  }

  const bookListRows = books.map((book) => toBookMaterialListRow(book, {
    canOpenBookEditor: canOpenEditor,
    selectable: typeof onToggleSelection === 'function' && (isSelectable?.(book) ?? false),
    selected: selectedIds.has(getBookSelectionId(book)),
    handlers: {
      onToggleBookSelection: onToggleSelection,
      onOpenBook: onOpen,
      onCreateSuccessor: canOpenEditor ? onCreateSuccessor : undefined,
      onArchiveBook: onArchive,
    },
  }));

  return (
    <MaterialListView actionLayout="ledger" showLoadedCount={false} rows={bookListRows} itemLabel="Books" />
  );
}

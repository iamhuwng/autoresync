import { isListeningV2Item } from '../../components/modern/materialListAdapter';
import { toast } from '../../components/modern/ToastNotification';
import { getDraftSelectionId, getTestSelectionId } from '../../hooks/test/useMaterialSelection';
import {
  homeworkAssignmentReasonMessage,
  resolveTeacherLobbyAssignability,
} from '../../services/teacherLobbyAssignability';
import { isReadingV2MasterMaterial } from './readingMasterRecord';

const TOOLBAR_SOURCE = 'teacher_materials_selection_toolbar';
const ITEM_LABELS = {
  my: 'tests',
  public: 'public tests',
  drafts: 'Drafts',
  'reading-passage': 'Reading Passages',
  book: 'Books',
};

export function isAssessmentOwner(item, ownerId) {
  return Boolean(item && ownerId && (
    item.ownerId === ownerId || item.createdBy === ownerId || (!item.ownerId && !item.createdBy)
  ));
}

export function canEditAssessment(item, ownerId, role) {
  return Boolean(ownerId && (isAssessmentOwner(item, ownerId) || role === 'super_admin'));
}

export function canSelectAssessment(item, collection, ownerId, role) {
  return collection === 'public'
    || canEditAssessment(item, ownerId, role)
    || resolveTeacherLobbyAssignability(item, { family: 'test' }).assignable;
}

export const canSelectBook = (book) => Boolean(book?.isOwner);

function recordAction(trackAction, action, materialKind, count) {
  trackAction(action, { count, materialKind, source: TOOLBAR_SOURCE });
}

function selectionAction(key, label, variant, iconKind, run, disabledReason) {
  return {
    key, label, variant, iconKind,
    disabled: Boolean(disabledReason),
    disabledReason,
    onClick: disabledReason ? undefined : run,
  };
}

async function runRemovals(items, remove, isSuccess) {
  const outcomes = await Promise.allSettled(items.map(async (item) => {
    const result = await remove(item);
    return isSuccess(result) ? item : null;
  }));
  return outcomes.flatMap((outcome) => {
    if (outcome.status === 'rejected') {
      console.error('Failed to remove selected material:', outcome.reason);
      return [];
    }
    return outcome.value ? [outcome.value] : [];
  });
}

async function refreshAfterRemoval(refresh, itemLabel) {
  try {
    await refresh();
  } catch (error) {
    console.error(`Failed to refresh ${itemLabel}:`, error);
    toast.warning(`Could not refresh ${itemLabel}. Reload to see the latest results.`);
  }
}

async function requestBulkConfirmation(confirmAction, options) {
  if (typeof confirmAction !== 'function') {
    throw new Error('buildMaterialsBulkSelection requires a confirmAction callback for bulk deletions.');
  }
  return Boolean(await confirmAction(options));
}

async function deleteSelectedAssessments(items, selectionCount, commands, reconcile, trackAction, confirmAction) {
  const reconcileDeleted = async (deleted) => {
    const ids = deleted.map(getTestSelectionId);
    reconcile(ids);
    commands.removeConfirmed(ids);
    if (ids.length === selectionCount) {
      await refreshAfterRemoval(commands.refresh, 'tests');
    }
  };

  if (items.length === 1) {
    recordAction(trackAction, 'deleteSelectedMaterials', 'test', 1);
    if (await commands.deleteOne(items[0], { source: TOOLBAR_SOURCE }) === 'deleted') {
      await reconcileDeleted(items);
    }
    return;
  }

  const confirmed = await requestBulkConfirmation(confirmAction, {
    title: 'Delete selected tests',
    message: `Delete ${items.length} selected tests? This cannot be undone.`,
    confirmLabel: 'Delete',
    tone: 'danger',
  });
  if (!confirmed) return;
  recordAction(trackAction, 'deleteSelectedMaterials', 'test', items.length);
  const deleted = await runRemovals(items, commands.deleteConfirmed, () => true);
  if (deleted.length) {
    await reconcileDeleted(deleted);
  }

  if (deleted.length === items.length) {
    toast.success(`Deleted ${deleted.length} tests.`);
  } else if (deleted.length) {
    toast.warning(`Deleted ${deleted.length} of ${items.length} selected tests. Retry the tests that failed.`);
  } else {
    toast.error('Failed to delete selected tests.');
  }
}

const draftCount = (count, draftLabel) => `${count} ${draftLabel}${count === 1 ? '' : 's'}`;
const isListeningDraft = (draft) => draft?.draftKind === 'listening';
const isOwnedPassage = (passage) => Boolean(passage?.isOwner);

function draftAction(items, commands, reconcile, trackAction, confirmAction) {
  const listening = items.filter(isListeningDraft).length;
  const other = items.length - listening;
  const label = other === 0 ? 'Discard selected' : listening ? 'Remove selected' : 'Delete selected';

  return selectionAction('delete-selected-drafts', label, 'danger', 'delete', async () => {
    const discardLabel = draftCount(listening, 'Listening draft');
    const deleteLabel = draftCount(other, 'other draft');
    const prompt = other === 0
      ? `Discard ${draftCount(listening, 'selected Listening draft')}?`
      : listening
        ? `Discard ${discardLabel} and delete ${deleteLabel}?`
        : `Delete ${draftCount(other, 'selected draft')}? This cannot be undone.`;
    const confirmed = await requestBulkConfirmation(confirmAction, {
      title: other === 0 ? 'Discard selected drafts' : listening ? 'Remove selected drafts' : 'Delete selected drafts',
      message: prompt,
      confirmLabel: other === 0 ? 'Discard' : listening ? 'Remove' : 'Delete',
      tone: 'danger',
    });
    if (!confirmed) return;

    recordAction(trackAction, 'deleteSelectedMaterials', 'draft', items.length);
    const removed = await runRemovals(items, commands.delete, (result) => result === true);
    const discarded = removed.filter(isListeningDraft).length;
    const deleted = removed.length - discarded;
    if (removed.length) reconcile(removed.map(getDraftSelectionId));

    if (removed.length === items.length) {
      await refreshAfterRemoval(commands.refresh, 'Drafts');
      const outcomes = [
        discarded && `Discarded ${draftCount(discarded, 'Listening draft')}`,
        deleted && `deleted ${draftCount(deleted, 'draft')}`,
      ].filter(Boolean);
      const message = outcomes.join(' and ');
      toast.success(`${message[0].toUpperCase()}${message.slice(1)}.`);
    } else if (removed.length) {
      // Draft deletion already removes confirmed rows. A reset would drop the failed selection.
      toast.warning(`Removed ${removed.length} of ${items.length} selected drafts. Refresh Drafts before retrying.`);
    } else {
      const failVerb = other === 0
        ? 'discard selected Listening drafts'
        : listening ? 'remove selected drafts' : 'delete selected drafts';
      toast.error(`Could not ${failVerb}. Refresh Drafts and try again.`);
    }
  });
}

function assignmentRecords(items, family) {
  const all = items.map((item) => ({ item, assignability: resolveTeacherLobbyAssignability(item, { family }) }));
  const assignable = all.filter(({ assignability }) => assignability.assignable && assignability.contentRef);
  return { all, assignable };
}

function assessmentActions(items, collection, ownerId, role, commands, reconcile, trackAction, confirmAction) {
  const { all, assignable } = assignmentRecords(items, 'test');
  const assignmentReason = all.length === 1 && !all[0].assignability.assignable
    ? homeworkAssignmentReasonMessage(all[0].assignability.reasonCode)
    : 'Select one or more assignable materials to assign homework.';
  const actions = [selectionAction(
    'assign-selected-tests', 'Assign homework', 'primary', 'assign',
    () => commands.assign(items, assignable), assignable.length !== items.length ? assignmentReason : undefined,
  )];
  if (collection === 'public') return actions;

  const reading = [];
  const listening = [];
  const simple = [];
  let unavailable = 0;
  for (const item of items) {
    if (!canEditAssessment(item, ownerId, role)) unavailable++;
    else if (isReadingV2MasterMaterial(item)) reading.push(item);
    else if (isListeningV2Item(item)) listening.push(item);
    else simple.push(item);
  }

  const review = (item, action, materialKind) => {
    recordAction(trackAction, action, materialKind, 1);
    return commands.deleteOne(item, { source: TOOLBAR_SOURCE });
  };
  if (reading.length) {
    actions.push(selectionAction(
      'review-selected-reading-v2-masters', 'Review Reading V2 removal', 'danger', 'delete',
      () => review(reading[0], 'deleteSelectedMaterials', 'reading-v2-master'),
      reading.length > 1 ? 'Select one Reading V2 master at a time so linked-passage choices stay explicit.' : undefined,
    ));
  }
  if (simple.length) {
    actions.push(selectionAction(
      'delete-selected-tests', reading.length ? 'Delete simple selected' : 'Delete selected', 'danger', 'delete',
      () => deleteSelectedAssessments(simple, items.length, commands, reconcile, trackAction, confirmAction),
    ));
  }
  if (listening.length) {
    actions.push(selectionAction(
      'archive-selected-listening-v2-tests', 'Review Listening V2 archive', 'danger', 'archive',
      () => review(listening[0], 'archiveSelectedMaterials', 'listening-v2'),
      listening.length > 1 ? 'Select one Listening V2 test at a time so linked derived Part choices stay explicit.' : undefined,
    ));
  }
  if (unavailable) {
    actions.push(selectionAction(
      'delete-unavailable-tests', `${unavailable} cannot be deleted`, 'secondary', 'delete',
      undefined, 'Only owned materials can be deleted.',
    ));
  }
  return actions;
}

function passageActions(items, { assign, archive, compose, composition }) {
  const { assignable } = assignmentRecords(items, 'reading_passage');
  return [
    selectionAction(
      'assign-selected-reading-passages', 'Assign selected', 'primary', 'assign',
      () => assign(items, assignable),
      assignable.length !== items.length ? 'Only published, student-safe Reading Passages can be assigned.' : undefined,
    ),
    selectionAction(
      'create-full-test-from-selected', composition.label, 'secondary', 'create',
      () => compose(items), composition.busy ? 'Creating full test...' : undefined,
    ),
    selectionAction(
      'archive-selected-reading-passages', 'Archive selected', 'danger', 'archive',
      () => archive(items), !items.every(isOwnedPassage) ? 'Only owned Reading Passages can be archived.' : undefined,
    ),
  ];
}

export function buildMaterialsBulkSelection(
  { collection, selected, ownerId, role },
  { assessments, drafts, passages, books, setSelectedIds, trackAction, confirmAction },
) {
  const itemLabel = ITEM_LABELS[collection] ?? 'tests';
  if (!selected.length) return { itemLabel, actions: [] };

  const reconcile = (ids) => {
    const removed = new Set(ids);
    setSelectedIds((current) => current.filter((id) => !removed.has(id)));
  };

  switch (collection) {
    case 'my':
    case 'public':
      return { itemLabel, actions: assessmentActions(selected, collection, ownerId, role, assessments, reconcile, trackAction, confirmAction) };
    case 'drafts':
      return { itemLabel, actions: [draftAction(selected, drafts, reconcile, trackAction, confirmAction)] };
    case 'reading-passage':
      return { itemLabel, actions: passageActions(selected, passages) };
    case 'book':
      return {
        itemLabel,
        actions: [selectionAction(
          'archive-selected-books', 'Archive selected', 'danger', 'archive',
          () => books.archive(selected, true),
          !selected.every(canSelectBook) ? 'Only owned Books can be archived.' : undefined,
        )],
      };
    default:
      return { itemLabel, actions: [] };
  }
}

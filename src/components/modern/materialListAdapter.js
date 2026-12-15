import { getMaterialVisuals } from './materialVisualTaxonomy';
import {
  HOMEWORK_ASSIGNMENT_REASON_CODES,
  resolveTeacherLobbyAssignability,
} from '../../services/teacherLobbyAssignability';

const EMPTY_LABEL = '--';

const ACTION_SLOT_BY_KEY = {
  open: 1,
  edit: 1,
  view: 1,
  'use-as-is': 1,
  delete: 2,
  'assign-homework': 4,
  start: 3,
  clone: 3,
};

function isWritingMaterial(item) {
  return item?.testType === 'IELTS' && String(item?.skill || '').toLowerCase() === 'writing';
}

function isReadingV2Material(item) {
  return item?.deliveryEngine === 'reading-v2';
}

function getAccentKind(item, index = 0) {
  return getMaterialVisuals(item || { id: `material-${index}` }).accentKind;
}

function getIconKind(item) {
  return getMaterialVisuals(item).iconKind;
}

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function getItemCount(item) {
  if (isWritingMaterial(item)) {
    if (Array.isArray(item?.tasks)) {
      return item.tasks.length;
    }
    return item?.metadata?.format === 'full-test' ? 2 : 1;
  }

  return Number(item?.questionCount ?? item?.metadata?.questionCount ?? item?.questions?.length ?? 0);
}

function getItemLabel(item) {
  const count = getItemCount(item);
  return isWritingMaterial(item) ? pluralize(count, 'task') : pluralize(count, 'question');
}

function getDurationMinutes(item) {
  const value = item?.duration
    ?? item?.durationMinutes
    ?? item?.metadata?.duration
    ?? item?.metadata?.durationMinutes
    ?? item?.estimatedDurationMinutes;

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function getDurationLabel(item) {
  const minutes = getDurationMinutes(item);
  return minutes === null ? EMPTY_LABEL : `${minutes} min`;
}

function normalizeTimestamp(value) {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value?.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  }
  if (typeof value === 'number') {
    const millis = value < 10_000_000_000 ? value * 1000 : value;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function getUpdatedDate(item) {
  return normalizeTimestamp(
    item?.updatedAt
      ?? item?.metadata?.updatedAt
      ?? item?.createdAt
      ?? item?.metadata?.createdAt
  );
}

function getUpdatedLabel(item) {
  const date = getUpdatedDate(item);
  if (!date) {
    return EMPTY_LABEL;
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function getTitle(item) {
  if (isWritingMaterial(item)) {
    return item?.metadata?.title || item?.title || 'Untitled Writing Test';
  }
  if (item?.testType === 'THCS-THPT') {
    return item?.metadata?.title || item?.title || 'Untitled THCS Test';
  }
  return item?.title || item?.metadata?.title || 'Untitled Test';
}

function compactValue(value) {
  return String(value || '').trim();
}

function buildBadges(item) {
  const badges = [
    { key: 'count', label: getItemLabel(item), tone: 'neutral' },
  ];

  if (item?.testType === 'THCS-THPT') {
    badges.push({ key: 'type', label: 'THCS-THPT', tone: 'purple' });
    const grade = compactValue(item?.metadata?.gradeLevel);
    if (grade) {
      badges.push({ key: 'grade', label: `Grade ${grade}`, tone: 'purple' });
    }
    const exam = compactValue(item?.metadata?.examType);
    if (exam) {
      badges.push({ key: 'exam', label: exam, tone: 'purple' });
    }
  } else {
    const type = compactValue(item?.testType || item?.type || 'Test');
    const skill = compactValue(item?.skill);
    badges.push({
      key: 'type',
      label: skill ? `${type} - ${skill}` : type,
      tone: isReadingV2Material(item) ? 'rose' : isListeningV2Item(item) ? 'mint' : 'purple',
    });
    if (isReadingV2Material(item)) {
      badges.push({ key: 'engine', label: 'Reading V2', tone: 'rose' });
    } else if (isListeningV2Item(item)) {
      badges.push({ key: 'engine', label: 'Listening V2', tone: 'mint' });
    }
  }

  const duration = getDurationLabel(item);
  if (duration !== EMPTY_LABEL) {
    badges.push({ key: 'duration', label: duration, tone: 'green' });
  }

  if (item?.isComplete === false) {
    badges.push({ key: 'incomplete', label: 'Incomplete', tone: 'warning' });
    const missingCount = Number(item?.missingAnswerCount || 0);
    if (missingCount > 0) {
      badges.push({
        key: 'missing',
        label: `${missingCount} missing answer${missingCount === 1 ? '' : 's'}`,
        tone: 'warning',
      });
    }
  }

  return badges;
}

function getStatusKind(item) {
  if (item?.isComplete === false) {
    return 'incomplete';
  }
  if (isReadingV2Material(item)) {
    return 'reading-v2';
  }
  if (isListeningV2Item(item)) {
    return 'listening-v2';
  }
  if (item?.testType === 'THCS-THPT') {
    return 'thcs';
  }
  if (isWritingMaterial(item)) {
    return 'writing';
  }
  return 'ready';
}

function action({
  key,
  label,
  variant = 'secondary',
  iconKind,
  onSelect,
  onError,
  disabled = false,
  disabledReason,
  assignability,
  priority = 'primary',
  slot,
}) {
  return {
    key,
    label,
    variant,
    iconKind,
    onSelect,
    onError,
    disabled,
    disabledReason,
    assignability,
    priority,
    slot: slot ?? ACTION_SLOT_BY_KEY[key],
  };
}

export function isListeningV2Item(item) {
  return (
    item?.engine === 'listening-v2' ||
    item?.deliveryEngine === 'listening-v2' ||
    item?.producerId === 'listening-v2'
  );
}

function buildPublicActions(item, handlers) {
  const assignability = resolveTeacherLobbyAssignability(item, { family: 'test' });
  const listeningV2 = isListeningV2Item(item);
  if (item?.testType === 'THCS-THPT') {
    return [
      action({
        key: 'use-as-is',
        label: 'Use as-is',
        variant: 'secondary',
        iconKind: 'use-as-is',
        onSelect: () => handlers?.onUseAsIs?.(item),
        onError: handlers?.onActionError,
      }),
      action({
        key: 'clone',
        label: 'Clone',
        variant: 'primary',
        iconKind: 'clone',
        onSelect: () => handlers?.onClone?.(item),
        onError: handlers?.onActionError,
      }),
      ...(assignability.assignable ? [
        action({
          key: 'assign-homework',
          label: 'Assign HW',
          variant: 'outline',
          iconKind: 'assign-homework',
          onSelect: () => handlers?.onAssignHw?.(item, assignability),
          onError: handlers?.onActionError,
          assignability,
          priority: 'secondary',
        }),
      ] : []),
    ];
  }

  const actions = [
    action({
      key: 'view',
      label: 'View',
      variant: 'secondary',
      iconKind: 'view',
      onSelect: () => (listeningV2 && handlers?.onPreview ? handlers.onPreview(item) : handlers?.onEdit?.(item)),
      onError: handlers?.onActionError,
    }),
    ...((item?.isComplete === false || listeningV2) ? [] : [
      action({
        key: 'start',
        label: 'Start Test',
        variant: 'primary',
        iconKind: 'play',
        onSelect: () => handlers?.onStartTest?.(item.id),
        onError: handlers?.onActionError,
      }),
    ]),
  ];

  if (assignability.assignable) {
    actions.push(action({
      key: 'assign-homework',
      label: 'Assign HW',
      variant: listeningV2 ? 'primary' : 'outline',
      iconKind: 'assign-homework',
      onSelect: () => handlers?.onAssignHw?.(item, assignability),
      onError: handlers?.onActionError,
      assignability,
      priority: listeningV2 ? 'primary' : 'secondary',
    }));
  }

  return actions;
}

function buildOwnedActions(item, { canEdit = true, handlers = {} } = {}) {
  const incomplete = item?.isComplete === false;
  const listeningV2 = isListeningV2Item(item);
  const assignability = resolveTeacherLobbyAssignability(item, { family: 'test' });
  const editLabel = canEdit ? (incomplete ? 'Complete' : 'Edit') : 'View';
  const actions = [
    action({
      key: canEdit ? 'edit' : 'view',
      label: editLabel,
      variant: 'secondary',
      iconKind: canEdit ? 'edit' : 'view',
      onSelect: () => handlers?.onEdit?.(item),
      onError: handlers?.onActionError,
    }),
  ];

  if (canEdit) {
    actions.push(action({
      key: 'delete',
      label: listeningV2 ? 'Archive' : 'Delete',
      variant: 'danger',
      iconKind: 'delete',
      onSelect: () => handlers?.onDelete?.(item),
      onError: handlers?.onActionError,
    }));
  }

  if (!incomplete && !listeningV2) {
    actions.push(action({
      key: 'start',
      label: 'Start Test',
      variant: 'primary',
      iconKind: 'play',
      onSelect: () => handlers?.onStartTest?.(item.id),
      onError: handlers?.onActionError,
    }));
  }

  if (assignability.assignable) {
    actions.push(action({
      key: 'assign-homework',
      label: 'Assign HW',
      variant: listeningV2 ? 'primary' : 'outline',
      iconKind: 'assign-homework',
      onSelect: () => handlers?.onAssignHw?.(item, assignability),
      onError: handlers?.onActionError,
      assignability,
      priority: listeningV2 ? 'primary' : 'secondary',
    }));
  }

  return actions;
}

export function buildTestMaterialListRow(item, options = {}) {
  const {
    index = 0,
    canEdit = true,
    isOwner = true,
    isPublicLibrary = false,
    selectable = false,
    selected = false,
    selectionDisabled = false,
    handlers = {},
  } = options;

  const assignability = resolveTeacherLobbyAssignability(item, { family: 'test' });
  const title = getTitle(item);

  return {
    id: String(item?.id || item?.materialId || `material-${index}`),
    source: item,
    title,
    titleTooltip: title,
    iconKind: getIconKind(item),
    accentKind: getAccentKind(item, index),
    badges: buildBadges(item),
    itemLabel: getItemLabel(item),
    durationLabel: getDurationLabel(item),
    updatedLabel: getUpdatedLabel(item),
    statusKind: getStatusKind(item),
    isOwner,
    disabledReason: item?.isComplete === false ? 'Complete the material before starting a session' : undefined,
    assignability,
    selection: selectable ? {
      checked: selected,
      label: `Select ${title}`,
      disabled: selectionDisabled,
      onChange: () => handlers?.onToggleSelection?.(item),
    } : undefined,
    actions: isPublicLibrary
      ? buildPublicActions(item, handlers)
      : buildOwnedActions(item, { canEdit, handlers }),
  };
}

function titleCaseScope(value) {
  const scope = String(value || '').trim().toLowerCase();
  if (scope === 'public') {
    return 'Public';
  }
  if (scope === 'private') {
    return 'Private';
  }
  return scope ? scope.charAt(0).toUpperCase() + scope.slice(1) : 'Private';
}

function firstReadableTestTypeLabel(record, testTypeConfig) {
  if (Array.isArray(record?.testTypes) && record.testTypes.length > 0) {
    return record.testTypes
      .map((testType) => testType?.shortLabel || testType?.label || testType?.testTypeId)
      .filter(Boolean)
      .join(', ');
  }

  if (testTypeConfig) {
    return testTypeConfig.shortLabel || testTypeConfig.label || testTypeConfig.testTypeId;
  }

  const firstId = Array.isArray(record?.testTypeIds) ? record.testTypeIds[0] : record?.primaryTestTypeId;
  return firstId ? String(firstId).toUpperCase() : null;
}

function buildReadingPassageBadges(record, testTypeConfig) {
  const badges = [];

  if (compactValue(record?.sourceOrderDisplay)) {
    badges.push({ key: 'source-order', label: compactValue(record.sourceOrderDisplay), tone: 'rose' });
  }

  if (compactValue(record?.sourceFullTestTitle)) {
    badges.push({ key: 'source-full-test', label: compactValue(record.sourceFullTestTitle), tone: 'neutral' });
  }

  const testTypeLabel = firstReadableTestTypeLabel(record, testTypeConfig);
  if (testTypeLabel) {
    badges.push({ key: 'test-type', label: testTypeLabel, tone: 'purple' });
  }

  badges.push({
    key: 'visibility',
    label: record?.scope === 'archived' ? 'Archive' : titleCaseScope(record?.visibility || record?.scope),
    tone: record?.visibility === 'public' || record?.scope === 'public' ? 'green' : 'neutral',
  });

  if (record?.archived === true || record?.scope === 'archived') {
    badges.push({ key: 'archived', label: 'Archived', tone: 'warning' });
  }

  if (compactValue(record?.sourceQuestionRange)) {
    badges.push({ key: 'source-question-range', label: compactValue(record.sourceQuestionRange), tone: 'neutral' });
  }

  const duration = getDurationLabel(record);
  if (duration !== EMPTY_LABEL) {
    badges.push({ key: 'duration', label: duration, tone: 'green' });
  }

  return badges;
}

function readingPassageActionIconKind(key) {
  if (key === 'assign-homework') {
    return 'assign-homework';
  }
  if (key === 'edit' || key === 'revise') {
    return 'edit';
  }
  if (key === 'archive') {
    return 'archive';
  }
  if (key === 'clone-reading-passage') {
    return 'clone';
  }
  if (key === 'restore') {
    return 'restore';
  }
  if (key === 'open' || key === 'view') {
    return 'view';
  }
  return key;
}

function defaultReadingPassageActions(record) {
  if (record?.archived === true || record?.scope === 'archived') {
    return record?.isOwner
      ? [
          { key: 'view', label: 'View read-only' },
          { key: 'restore', label: 'Restore', ownerOnly: true },
        ]
      : [];
  }

  return record?.isOwner
    ? [
        { key: 'edit', label: 'Edit' },
        { key: 'assign-homework', label: 'Assign homework' },
        { key: 'archive', label: 'Remove from library', ownerOnly: true },
      ]
    : [
        { key: 'clone-reading-passage', label: 'Clone to my library' },
        { key: 'assign-homework', label: 'Assign homework' },
    ];
}

function normalizeReadingPassageAction(entry, isOwner) {
  if (isOwner && (entry.key === 'open' || entry.key === 'revise')) {
    return {
      ...entry,
      key: 'edit',
      label: 'Edit',
      ownerOnly: entry.ownerOnly,
    };
  }

  return entry;
}

function normalizeReadingPassageActions(record) {
  const isOwner = Boolean(record?.isOwner);
  const sourceActions = record?.actions?.length ? record.actions : defaultReadingPassageActions(record);
  const allowedKeys = isOwner
    ? new Set(['edit', 'open', 'revise', 'assign-homework', 'archive', 'view', 'restore'])
    : new Set(['clone-reading-passage', 'assign-homework']);
  const seenKeys = new Set();

  return sourceActions
    .filter((entry) => allowedKeys.has(entry.key))
    .filter((entry) => !entry.ownerOnly || isOwner)
    .filter((entry) => entry.key !== 'delete')
    .map((entry) => normalizeReadingPassageAction(entry, isOwner))
    .filter((entry) => {
      if (seenKeys.has(entry.key)) {
        return false;
      }
      seenKeys.add(entry.key);
      return true;
    });
}

const READING_PASSAGE_ROW_SOURCE_KEYS = [
  'id',
  'materialId',
  'ownerId',
  'title',
  'questionCount',
  'durationMinutes',
  'updatedAt',
  'visibility',
  'scope',
  'isOwner',
  'selectable',
  'primaryTestTypeId',
  'primaryTestTypeState',
  'testTypeIds',
  'testTypes',
  'sourceOrderDisplay',
  'sourceQuestionRange',
  'sourceFullTestId',
  'sourceFullTestTitle',
  'publishedSnapshotVersionId',
  'currentVersionId',
  'hasStudentSafeProjection',
  'accessible',
  'archived',
  'archivedAt',
  'masterRefCount',
  'bookRefCount',
  'activeHomeworkCount',
];

function sanitizeReadingPassageSource(record) {
  const source = {};

  READING_PASSAGE_ROW_SOURCE_KEYS.forEach((key) => {
    if (record?.[key] !== undefined) {
      source[key] = record[key];
    }
  });

  return source;
}

function readingPassageActionHandler(key, source, handlers = {}) {
  if (key === 'open' || key === 'view') {
    return () => handlers.onOpenReadingPassage?.(source);
  }
  if (key === 'edit') {
    return () => handlers.onEditReadingPassage?.(source);
  }
  if (key === 'assign-homework') {
    return () => handlers.onAssignReadingPassage?.(source);
  }
  if (key === 'clone-reading-passage') {
    return () => handlers.onCloneReadingPassage?.(source);
  }
  if (key === 'archive') {
    return () => handlers.onArchiveReadingPassage?.(source);
  }
  if (key === 'restore') {
    return () => handlers.onRestoreReadingPassage?.(source);
  }
  return () => {};
}

function getReadingPassageAssignmentBlocker(record) {
  const assignability = resolveTeacherLobbyAssignability(record, { family: 'reading_passage' });

  if (assignability.assignable) {
    return undefined;
  }

  if (record?.archived === true) {
    return 'Archived Reading Passages cannot be assigned.';
  }

  if (
    assignability.reasonCode === HOMEWORK_ASSIGNMENT_REASON_CODES.CONTENT_UNPUBLISHED ||
    !record?.publishedSnapshotVersionId ||
    record?.hasStudentSafeProjection === false
  ) {
    return 'Publish this passage with a student-safe projection before assignment.';
  }

  if (record?.accessible === false) {
    return 'This Reading Passage is not available for assignment.';
  }

  return undefined;
}

export function toReadingPassageRowModel(record, options = {}) {
  const {
    testTypeConfig,
    selected = false,
    handlers = {},
  } = options;
  const title = record?.title || record?.metadata?.title || 'Untitled Reading Passage';
  const rowSource = sanitizeReadingPassageSource(record);
  const assignability = resolveTeacherLobbyAssignability(rowSource, { family: 'reading_passage' });
  const assignmentBlocker = getReadingPassageAssignmentBlocker(record);
  const actions = normalizeReadingPassageActions(record)
    .map((entry, index) => action({
      key: entry.key,
      label: entry.key === 'archive' ? 'Remove from library' : entry.label,
      variant: entry.key === 'archive' ? 'danger' : entry.key === 'restore' ? 'primary' : entry.key === 'assign-homework' ? 'primary' : 'secondary',
      iconKind: readingPassageActionIconKind(entry.key),
      onSelect: readingPassageActionHandler(entry.key, rowSource, handlers),
      disabled: entry.key === 'assign-homework' && Boolean(assignmentBlocker),
      disabledReason: entry.key === 'assign-homework' ? assignmentBlocker : undefined,
      assignability: entry.key === 'assign-homework' ? assignability : undefined,
      slot: entry.slot ?? (entry.key === 'assign-homework' ? ACTION_SLOT_BY_KEY['assign-homework'] : index + 1),
    }));

  return {
    id: String(record?.materialId || record?.id || 'reading-passage'),
    source: rowSource,
    title,
    titleTooltip: title,
    iconKind: 'reading',
    accentKind: 'rose',
    badges: buildReadingPassageBadges(record, testTypeConfig),
    itemLabel: getItemLabel(record),
    durationLabel: getDurationLabel(record),
    updatedLabel: getUpdatedLabel(record),
    statusKind: 'reading-passage',
    isOwner: Boolean(record?.isOwner),
    assignability,
    selection: record?.archived === true || record?.scope === 'archived' || record?.selectable === false ? undefined : {
      checked: selected,
      label: `Select ${title}`,
      onChange: () => handlers.onToggleReadingPassageSelection?.(rowSource),
    },
    actions,
  };
}

const DRAFT_KIND_LABELS = {
  'reading-v2-composition': 'IELTS Reading',
  listening: 'IELTS Listening',
  'listening-v2': 'IELTS Listening',
  writing: 'IELTS Writing',
  thcs: 'THCS-THPT',
};

function resolveDraftKind(draft) {
  if (draft?.draftKind === 'reading-v2-composition') {
    return 'reading-v2-composition';
  }
  if (draft?.draftKind === 'listening-v2' || draft?.engine === 'listening-v2') {
    return 'listening-v2';
  }
  if (draft?.draftKind === 'listening' || (draft?.testType === 'IELTS' && String(draft?.skill || '').toLowerCase() === 'listening')) {
    return 'listening';
  }
  if (draft?.draftKind === 'writing' || (draft?.testType === 'IELTS' && String(draft?.skill || '').toLowerCase() === 'writing')) {
    return 'writing';
  }
  return 'thcs';
}

function getDraftVisuals(draftKind) {
  if (draftKind === 'reading-v2-composition') {
    return { iconKind: 'reading', accentKind: 'rose', familyTone: 'rose' };
  }
  if (draftKind === 'listening-v2') {
    return { iconKind: 'listening', accentKind: 'mint', familyTone: 'mint' };
  }
  if (draftKind === 'listening') {
    return { iconKind: 'listening', accentKind: 'indigo', familyTone: 'purple' };
  }
  if (draftKind === 'writing') {
    return { iconKind: 'writing', accentKind: 'lavender', familyTone: 'purple' };
  }
  return { iconKind: 'school', accentKind: 'sky', familyTone: 'purple' };
}

export function toDraftMaterialListRow(draft, options = {}) {
  const { selected = false, handlers = {} } = options;
  const meta = draft?.metadata || {};
  const draftKind = resolveDraftKind(draft);
  const visuals = getDraftVisuals(draftKind);
  const title = meta.title || draft?.title || 'Untitled Draft';

  const taskCount = Array.isArray(draft?.tasks)
    ? draft.tasks.length
    : (meta.format === 'full-test' ? 2 : (meta.format ? 1 : 0));
  const questionCount = Number(draft?.questionCount) || 0;
  const passageCount = Number(draft?.passageCount)
    || (Array.isArray(draft?.composition?.passageRefs) ? draft.composition.passageRefs.length : 0);
  const answeredCount = Number(draft?.answeredCount ?? 0);
  const sectionCount = Number(draft?.sectionCount) || 0;
  const audioReadyCount = Number(draft?.audioReadyCount) || 0;

  const isReadyToPublish = (
    (draftKind === 'listening'
      && questionCount > 0
      && answeredCount === questionCount
      && sectionCount > 0
      && audioReadyCount === sectionCount)
    || (draftKind === 'listening-v2' && questionCount > 0)
    || (draftKind === 'reading-v2-composition' && passageCount > 0)
    || (draftKind === 'writing' && taskCount > 0)
    || (draftKind === 'thcs' && questionCount > 0)
  );
  const readinessLabel = draft?.status === 'published'
    ? 'Published'
    : (isReadyToPublish ? 'Ready to publish' : 'In progress');

  const itemLabel = draftKind === 'writing'
    ? pluralize(taskCount, 'task')
    : draftKind === 'reading-v2-composition' && questionCount === 0
      ? pluralize(passageCount, 'passage')
      : pluralize(questionCount, 'question');

  const badges = [
    { key: 'type', label: DRAFT_KIND_LABELS[draftKind], tone: visuals.familyTone },
  ];

  if (draftKind === 'reading-v2-composition') {
    badges.push({ key: 'engine', label: 'Reading V2', tone: 'rose' });
    badges.push({ key: 'passages', label: pluralize(passageCount, 'passage'), tone: 'neutral' });
    badges.push({ key: 'visibility', label: draft?.visibility === 'public' ? 'Public' : 'Private', tone: 'neutral' });
  } else if (draftKind === 'listening-v2') {
    badges.push({ key: 'engine', label: 'Listening V2', tone: 'mint' });
    const classification = compactValue(draft?.draftClassificationLabel || meta.draftClassificationLabel);
    if (classification) {
      badges.push({ key: 'classification', label: classification, tone: 'neutral' });
    }
    badges.push({ key: 'duration', label: `${meta.duration || 30} min`, tone: 'green' });
  } else if (draftKind === 'listening') {
    if (questionCount > 0) {
      badges.push({ key: 'answered', label: `${answeredCount}/${questionCount} answered`, tone: 'neutral' });
    }
    if (sectionCount > 0) {
      badges.push({ key: 'audio', label: `${audioReadyCount}/${sectionCount} audio`, tone: 'neutral' });
    }
    badges.push({ key: 'visibility', label: draft?.isPublic ? 'Public' : 'Private', tone: 'neutral' });
  } else if (draftKind === 'writing') {
    badges.push({ key: 'duration', label: `${meta.duration || 60} min`, tone: 'green' });
  } else {
    const grade = compactValue(meta.gradeLevel);
    if (grade) {
      badges.push({ key: 'grade', label: `Grade ${grade}`, tone: 'purple' });
    }
    const examType = compactValue(meta.examType);
    if (examType) {
      badges.push({ key: 'exam', label: examType, tone: 'purple' });
    }
  }

  badges.push({
    key: 'status',
    label: readinessLabel,
    tone: draft?.status === 'published' || isReadyToPublish ? 'green' : 'warning',
  });

  return {
    id: String(draft?.id || 'draft'),
    source: draft,
    title,
    titleTooltip: title,
    iconKind: visuals.iconKind,
    accentKind: visuals.accentKind,
    badges,
    itemLabel,
    durationLabel: getDurationLabel(draft),
    updatedLabel: getUpdatedLabel(draft),
    statusKind: 'draft',
    isOwner: true,
    selection: {
      checked: Boolean(selected),
      label: `Select ${title}`,
      onChange: () => handlers?.onToggleSelection?.(draft),
    },
    actions: [
      action({
        key: 'edit',
        label: 'Resume Editing',
        variant: 'secondary',
        iconKind: 'edit',
        slot: 1,
        onSelect: () => handlers?.onResume?.(draft),
        onError: handlers?.onActionError,
      }),
      action({
        key: 'delete',
        label: 'Delete Draft',
        variant: 'danger',
        iconKind: 'delete',
        slot: 2,
        onSelect: () => handlers?.onDelete?.(draft),
        onError: handlers?.onActionError,
      }),
    ],
  };
}

function getBookVisibilityLabel(visibility) {
  return String(visibility || '').startsWith('public-library-') ? 'Public' : 'Private';
}

function getBookAuthorLine(book) {
  if (Array.isArray(book?.authors) && book.authors.length > 0) {
    return book.authors.join(', ');
  }
  return compactValue(book?.publisher || book?.series);
}

function getBrokenRefReasonLabel(reason) {
  if (reason === 'archived') return 'Removed';
  if (reason === 'missing-version') return 'Missing version';
  if (reason === 'missing-projection') return 'Missing projection';
  if (reason === 'missing' || reason === 'deleted') return 'Missing';
  if (reason === 'inaccessible') return 'No access';
  return String(reason || 'Needs repair');
}

export function toBookMaterialListRow(book, options = {}) {
  const {
    canOpenBookEditor = true,
    selectable = false,
    selected = false,
    handlers = {},
  } = options;
  const bookId = String(book?.bookId || book?.id || 'book');
  const title = book?.title || 'Untitled Book';
  const published = book?.visibility === 'public-library-published';
  const isPdf = book?.bookMode === 'pdf';
  const brokenRefCount = Number(book?.brokenRefCount || 0);
  const broken = Boolean(book?.hasBrokenRefs || brokenRefCount > 0 || book?.status === 'needs-repair');
  const brokenRefReasons = Array.isArray(book?.brokenRefReasons) ? book.brokenRefReasons : [];
  const openLabel = published ? 'View' : 'Edit';

  const badges = [
    { key: 'kind', label: isPdf ? 'PDF Book' : 'Book', tone: isPdf ? 'peach' : 'purple' },
  ];

  const testTypeLabel = firstReadableTestTypeLabel(book);
  if (testTypeLabel) {
    badges.push({ key: 'type', label: testTypeLabel, tone: 'purple' });
  }

  const authorLine = getBookAuthorLine(book);
  if (authorLine) {
    badges.push({ key: 'author', label: authorLine, tone: 'neutral' });
  }

  badges.push({
    key: 'visibility',
    label: getBookVisibilityLabel(book?.visibility),
    tone: published ? 'green' : 'neutral',
  });

  if (book?.status) {
    badges.push({
      key: 'status',
      label: book.status,
      tone: broken ? 'warning' : 'neutral',
    });
  }

  if (broken) {
    const repairText = brokenRefCount === 1 ? '1 ref needs repair' : `${brokenRefCount || 1} refs need repair`;
    const reasonText = brokenRefReasons.map(getBrokenRefReasonLabel).join(', ');
    badges.push({
      key: 'repair',
      label: reasonText ? `${repairText} (${reasonText})` : repairText,
      tone: 'warning',
    });
  }

  const actions = [
    action({
      key: published ? 'view' : 'edit',
      label: openLabel,
      variant: 'secondary',
      iconKind: published ? 'view' : 'edit',
      slot: 1,
      disabled: !canOpenBookEditor,
      disabledReason: canOpenBookEditor ? undefined : 'Book editor is not available',
      onSelect: (event) => handlers?.onOpenBook?.(book, event?.currentTarget),
      onError: handlers?.onActionError,
    }),
  ];

  if (broken && !published) {
    actions.push(action({
      key: 'fix-broken-refs',
      label: 'Fix broken refs',
      variant: 'secondary',
      iconKind: 'fix-broken-refs',
      slot: 2,
      disabled: !canOpenBookEditor,
      disabledReason: canOpenBookEditor ? undefined : 'Book editor is not available',
      onSelect: (event) => handlers?.onOpenBook?.(book, event?.currentTarget, { focus: 'broken-refs' }),
      onError: handlers?.onActionError,
    }));
  }

  if (book?.isOwner) {
    actions.push(action({
      key: 'change-mode',
      label: 'Change mode',
      variant: 'secondary',
      iconKind: 'change-mode',
      slot: 3,
      disabled: typeof handlers?.onCreateSuccessor !== 'function',
      disabledReason: typeof handlers?.onCreateSuccessor === 'function' ? undefined : 'Book editor is not available',
      onSelect: (event) => handlers?.onCreateSuccessor?.(book, event?.currentTarget),
      onError: handlers?.onActionError,
    }));
    actions.push(action({
      key: 'archive',
      label: 'Archive',
      variant: 'danger',
      iconKind: 'archive',
      slot: 4,
      onSelect: () => handlers?.onArchiveBook?.(book),
      onError: handlers?.onActionError,
    }));
  }

  const accentKind = broken ? 'incomplete' : (isPdf ? 'peach' : 'indigo');
  const modeLabel = isPdf ? 'PDF Book' : 'Materials Book';
  const coverUrl = compactValue(book?.coverUrl || book?.coverImageUrl || book?.thumbnailUrl) || undefined;

  return {
    id: bookId,
    source: book,
    title,
    titleTooltip: title,
    iconKind: 'book',
    accentKind,
    badges,
    itemLabel: broken
      ? `${brokenRefCount || 1} ref${brokenRefCount === 1 ? '' : 's'} broken`
      : modeLabel,
    durationLabel: EMPTY_LABEL,
    updatedLabel: getUpdatedLabel(book),
    statusKind: 'book',
    isOwner: Boolean(book?.isOwner),
    coverPreview: {
      coverUrl,
      title,
      modeLabel,
      authorLine: authorLine || undefined,
      testTypeLabel: testTypeLabel || undefined,
      visibilityLabel: getBookVisibilityLabel(book?.visibility),
      accentKind,
    },
    selection: selectable ? {
      checked: Boolean(selected),
      label: `Select ${title}`,
      onChange: () => handlers?.onToggleBookSelection?.(book),
    } : undefined,
    actions,
  };
}

export const materialListAdapterInternals = {
  EMPTY_LABEL,
  getDurationLabel,
  getItemLabel,
  getUpdatedLabel,
  ACTION_SLOT_BY_KEY,
};

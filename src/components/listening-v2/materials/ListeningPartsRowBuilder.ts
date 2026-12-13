import type { MaterialSummary } from '../../../services/materialCatalog/materialSummaryPort.service';
import type { ArchivedListeningPartRow } from '../../../services/listening-v2/listeningV2ArchiveClient';

const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function formatUpdatedDate(value?: string | number | null): string {
  if (!value) return '--';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '--' : DATE_FORMATTER.format(date);
}

export interface ActivePartRowOptions {
  readonly ownerId: string;
  readonly busyMaterialId: string | null;
  readonly onSelect?: (row: MaterialSummary) => void;
  readonly selected?: boolean;
  readonly onToggleSelect?: (materialId: string) => void;
  readonly onPreview: (row: { materialId: string; versionId: string; title: string }) => void;
  readonly onEdit: (row: MaterialSummary) => void;
  readonly onArchive: (row: MaterialSummary) => void;
  readonly onAssign: (row: MaterialSummary) => void;
  readonly onToggleVisibility: (row: MaterialSummary) => void;
  readonly onClone?: (row: MaterialSummary) => void;
}

export function buildActiveListeningPartRow(row: MaterialSummary, options: ActivePartRowOptions) {
  const {
    ownerId, busyMaterialId, onSelect, selected, onToggleSelect,
    onPreview, onEdit, onArchive, onAssign, onToggleVisibility, onClone,
  } = options;
  const ready = Boolean(row.hasStudentSafeProjection && row.sourceSnapshotVersionId);
  const isOwner = row.ownerId === ownerId;
  const isPublic = row.visibility === 'public';
  const busy = busyMaterialId === row.materialId;

  return {
    id: row.materialId,
    title: row.title,
    iconKind: 'listening',
    accentKind: 'mint',
    badges: [
      { key: 'kind', label: 'Listening V2', tone: 'mint' },
      ...(row.sourceOrderDisplay ? [{ key: 'part-order', label: row.sourceOrderDisplay, tone: 'neutral' }] : []),
      { key: 'visibility', label: isPublic ? 'Public' : 'Private', tone: isPublic ? 'green' : 'neutral' },
      ...(row.sourceFullTestTitle ? [{
        key: 'source',
        label: row.sourceFullTestTitle,
        tone: 'neutral',
      }] : []),
    ],
    itemLabel: `${row.questionCount ?? 0} questions`,
    updatedLabel: formatUpdatedDate(row.updatedAt),
    selection: !onSelect && onToggleSelect
      ? {
        checked: Boolean(selected),
        label: `Select ${row.title}`,
        onChange: () => onToggleSelect(row.materialId),
      }
      : undefined,
    actions: onSelect
      ? [
        {
          key: 'assign-homework',
          label: 'Add to module',
          variant: 'outline',
          iconKind: 'assign-homework',
          slot: 4,
          disabled: !ready,
          disabledReason: ready ? undefined : 'Republish the source test to make this Part available.',
          onSelect: () => onAssign(row),
        },
      ]
      : [
        {
          key: 'preview-part',
          label: 'Preview',
          variant: 'secondary',
          iconKind: 'view',
          slot: 1,
          disabled: busy || !ready,
          disabledReason: ready ? undefined : 'Republish this Part to preview it.',
          onSelect: () => onPreview({
            materialId: row.materialId,
            versionId: row.sourceSnapshotVersionId!,
            title: row.title,
          }),
        },
        ...(isOwner ? [
          {
            key: 'edit-part',
            label: 'Edit',
            variant: 'secondary',
            iconKind: 'edit',
            slot: 2,
            disabled: busy,
            onSelect: () => onEdit(row),
          },
          {
            key: 'toggle-visibility',
            label: isPublic ? 'Make Private' : 'Make Public',
            variant: 'secondary',
            iconKind: 'use-as-is',
            slot: 3,
            disabled: busy || !ready,
            disabledReason: !ready ? 'Republish the source test before changing visibility.' : undefined,
            onSelect: () => onToggleVisibility(row),
          },
          {
            key: 'archive-part',
            label: 'Archive',
            variant: 'secondary',
            iconKind: 'archive',
            slot: 5,
            disabled: busy,
            onSelect: () => onArchive(row),
          },
        ] : (isPublic && onClone ? [
          {
            key: 'clone-part',
            label: 'Clone to My Library',
            variant: 'secondary',
            iconKind: 'clone',
            slot: 2,
            disabled: busy || !ready,
            disabledReason: !ready ? 'This Part cannot be cloned right now.' : undefined,
            onSelect: () => onClone(row),
          },
        ] : [])),
        {
          key: 'assign-homework',
          label: 'Assign HW',
          variant: 'outline',
          iconKind: 'assign-homework',
          slot: 4,
          disabled: !ready,
          disabledReason: ready ? undefined : 'Republish the source test to make this Part assignable.',
          onSelect: () => onAssign(row),
        },
      ],
  };
}

export function buildArchivedListeningPartRow(
  row: ArchivedListeningPartRow,
  options: {
    readonly busyMaterialId: string | null;
    readonly onPreview: (target: { materialId: string; versionId: string; title: string }) => void;
    readonly onRestore: (row: ArchivedListeningPartRow) => void;
  },
) {
  const { busyMaterialId, onPreview, onRestore } = options;
  const busy = busyMaterialId === row.materialId;
  return {
    id: row.materialId,
    title: row.title,
    iconKind: 'listening',
    accentKind: 'mint',
    badges: [
      { key: 'kind', label: 'Listening V2', tone: 'mint' },
      ...(row.sourceOrderDisplay ? [{ key: 'part-order', label: row.sourceOrderDisplay, tone: 'neutral' }] : []),
      { key: 'archived', label: 'Archived', tone: 'warning' },
      ...(row.sourceFullTestTitle ? [{ key: 'source', label: row.sourceFullTestTitle, tone: 'neutral' }] : []),
    ],
    itemLabel: `${row.questionCount ?? 0} questions`,
    updatedLabel: formatUpdatedDate(row.archivedAt),
    actions: [
      {
        key: 'preview-part',
        label: 'Preview',
        variant: 'secondary',
        iconKind: 'view',
        slot: 1,
        disabled: busy || !row.currentVersionId,
        onSelect: () => onPreview({
          materialId: row.materialId,
          versionId: row.currentVersionId,
          title: row.title,
        }),
      },
      {
        key: 'restore-part',
        label: 'Restore',
        variant: 'primary',
        iconKind: 'restore',
        slot: 2,
        disabled: busy,
        onSelect: () => onRestore(row),
      },
    ],
  };
}

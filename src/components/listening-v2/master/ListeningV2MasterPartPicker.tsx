import React, { useMemo, useState } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { SelectableListeningV2Part } from '../../../services/listening-v2/listeningV2MasterComposition.service';

export interface ListeningV2MasterPartPickerProps {
  readonly mode: 'add' | 'swap';
  readonly targetSlot?: ListeningV2PartNumber;
  readonly parts: readonly SelectableListeningV2Part[];
  readonly currentTeacherId: string;
  readonly selectedPartIds: readonly string[];
  readonly loading?: boolean;
  readonly busy?: boolean;
  readonly onSelectPart: (part: SelectableListeningV2Part) => void;
  readonly onClose: () => void;
}

type PartFilterValue = 'all' | ListeningV2PartNumber;

const FILTER_OPTIONS: readonly { readonly value: PartFilterValue; readonly label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 1, label: 'Part 1' },
  { value: 2, label: 'Part 2' },
  { value: 3, label: 'Part 3' },
  { value: 4, label: 'Part 4' },
];

export const IELTS_PART_TYPE_LABELS: Readonly<Record<ListeningV2PartNumber, string>> = {
  1: 'Everyday Conversation',
  2: 'Everyday Monologue',
  3: 'Academic Discussion',
  4: 'Academic Lecture',
};

export const ListeningV2MasterPartPicker: React.FC<ListeningV2MasterPartPickerProps> = ({
  mode,
  targetSlot,
  parts,
  currentTeacherId,
  selectedPartIds,
  loading = false,
  busy = false,
  onSelectPart,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState<PartFilterValue>('all');
  const [duplicateNotice, setDuplicateNotice] = useState('');

  const selectedSet = useMemo(() => new Set(selectedPartIds), [selectedPartIds]);

  const filteredParts = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return parts.filter((part) => part.partMaterialId && part.versionId &&
      (part.ownerId === currentTeacherId || part.visibility === 'public') &&
      (partFilter === 'all' || part.ieltsPartType === partFilter) &&
      part.title.toLowerCase().includes(needle));
  }, [currentTeacherId, partFilter, parts, search]);

  const heading =
    mode === 'swap' && targetSlot
      ? `Swap Part ${targetSlot} from Library`
      : 'Add Listening Part from Library';

  return (
    <section
      className="listening-v2-master-picker"
      aria-label="Published Listening Parts picker"
      data-testid="listening-master-part-picker"
    >
      <div className="listening-v2-master-picker__header">
        <h3>{heading}</h3>
        <button type="button" disabled={busy} onClick={onClose}>
          Close picker
        </button>
      </div>

      <div className="listening-v2-master-picker__controls">
        <input
          type="search"
          className="listening-v2-master-picker__search"
          aria-label="Search Listening Parts"
          placeholder="Search published Listening Parts..."
          value={search}
          disabled={busy}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div
          className="listening-v2-master-picker__chips"
          role="group"
          aria-label="Filter library parts by IELTS Part"
        >
          {FILTER_OPTIONS.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              className={partFilter === option.value ? 'listening-v2-master-picker__chip--active' : undefined}
              aria-pressed={partFilter === option.value}
              disabled={busy}
              onClick={() => setPartFilter(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p role="status">Loading published Listening Parts...</p>
      ) : filteredParts.length === 0 ? (
        <p>No published, unarchived Listening Parts match this filter.</p>
      ) : (
        <div className="listening-v2-master-picker__list" role="list">
          {filteredParts.map((part) => {
            const alreadyInMaster = selectedSet.has(part.partMaterialId);
            const ownerLabel = part.ownerId === currentTeacherId ? 'Owned' : 'Public';
            const typeLabel = part.ieltsPartType ? IELTS_PART_TYPE_LABELS[part.ieltsPartType] : null;
            return (
              <article
                key={part.partMaterialId}
                className="listening-v2-master-picker__row"
                data-testid={`listening-master-picker-row-${part.partMaterialId}`}
                role="listitem"
              >
                <div>
                  <h4>{part.title}</h4>
                  <p>
                    {ownerLabel}
                    {typeLabel ? ` · ${typeLabel}` : ''}
                    {` · ${part.questionCount} ${part.questionCount === 1 ? 'question' : 'questions'}`}
                  </p>
                </div>
                <button
                  type="button"
                  aria-disabled={alreadyInMaster}
                  disabled={busy}
                  onClick={() => {
                    if (alreadyInMaster) {
                      setDuplicateNotice('This Listening Part is already in the Master.');
                      return;
                    }
                    setDuplicateNotice('');
                    onSelectPart(part);
                  }}
                >
                  {alreadyInMaster
                    ? 'Already in master'
                    : mode === 'swap'
                      ? 'Use as replacement'
                      : 'Add Part'}
                </button>
              </article>
            );
          })}
        </div>
      )}

      {duplicateNotice && <p role="status">{duplicateNotice}</p>}
    </section>
  );
};

export default ListeningV2MasterPartPicker;

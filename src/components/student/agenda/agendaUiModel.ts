import type {
  AgendaEditScope,
  AgendaEventType,
  LinkedMaterialRefKind,
  OccurrenceStatus,
  RecurrenceFrequency,
  RecurrenceRule,
  ReminderLeadMinutes,
} from '../../../services/studentAgenda.service';
import type { StudentMaterialSearchItem } from '../../../services/studentMaterialSearch.service';

export interface EventTypeMeta {
  readonly value: AgendaEventType;
  readonly label: string;
  readonly shortLabel: string;
  readonly toneClass: string;
}

export const AGENDA_EVENT_TYPE_OPTIONS: readonly EventTypeMeta[] = [
  { value: 'study', label: 'Study session', shortLabel: 'Study session', toneClass: 'agenda-tone--apricot' },
  { value: 'class', label: 'My class', shortLabel: 'My class', toneClass: 'agenda-tone--sage' },
  { value: 'practice', label: 'Practice', shortLabel: 'Practice', toneClass: 'agenda-tone--lavender' },
  { value: 'review', label: 'Review', shortLabel: 'Review', toneClass: 'agenda-tone--honey' },
  { value: 'exam_prep', label: 'Exam prep', shortLabel: 'Exam prep', toneClass: 'agenda-tone--rose' },
  { value: 'other', label: 'Other', shortLabel: 'Other', toneClass: 'agenda-tone--neutral' },
];

export function getEventTypeMeta(eventType: AgendaEventType): EventTypeMeta {
  return (
    AGENDA_EVENT_TYPE_OPTIONS.find((item) => item.value === eventType)
    ?? AGENDA_EVENT_TYPE_OPTIONS[0]
  );
}

export const DURATION_PRESET_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 45, label: '45 minutes' },
  { value: 60, label: '60 minutes' },
  { value: 90, label: '90 minutes' },
  { value: 120, label: '2 hours' },
];

export const RECURRENCE_FREQUENCY_OPTIONS: ReadonlyArray<{
  readonly value: RecurrenceFrequency;
  readonly label: string;
}> = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'weekdays', label: 'Selected weekdays' },
];

/** Ordered Mon..Sun to match event-repeat-375.png (JS weekday numbers: 1..6, 0). */
export const WEEKDAY_CHIPS: ReadonlyArray<{
  readonly dayIndex: number;
  readonly shortLabel: string;
  readonly fullLabel: string;
}> = [
  { dayIndex: 1, shortLabel: 'Mon', fullLabel: 'Monday' },
  { dayIndex: 2, shortLabel: 'Tue', fullLabel: 'Tuesday' },
  { dayIndex: 3, shortLabel: 'Wed', fullLabel: 'Wednesday' },
  { dayIndex: 4, shortLabel: 'Thu', fullLabel: 'Thursday' },
  { dayIndex: 5, shortLabel: 'Fri', fullLabel: 'Friday' },
  { dayIndex: 6, shortLabel: 'Sat', fullLabel: 'Saturday' },
  { dayIndex: 0, shortLabel: 'Sun', fullLabel: 'Sunday' },
];

export const REMINDER_LEAD_OPTIONS: ReadonlyArray<{
  readonly value: ReminderLeadMinutes | null;
  readonly label: string;
}> = [
  { value: null, label: 'None' },
  { value: 0, label: 'At time' },
  { value: 5, label: '5 minutes before' },
  { value: 15, label: '15 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
];

export function formatReminderLeadLabel(leadMinutes: ReminderLeadMinutes | null): string {
  const found = REMINDER_LEAD_OPTIONS.find((opt) => opt.value === leadMinutes);
  return found ? found.label : 'None';
}

export const EDIT_SCOPE_OPTIONS: ReadonlyArray<{
  readonly value: AgendaEditScope;
  readonly label: string;
  readonly description: string;
}> = [
  {
    value: 'this_occurrence',
    label: 'This occurrence only',
    description: 'Change only this date.',
  },
  {
    value: 'this_and_future',
    label: 'This and future',
    description: 'Change this date and all later dates in the series.',
  },
  {
    value: 'all_upcoming',
    label: 'All upcoming',
    description: 'Change every upcoming date in this series.',
  },
];

export const OCCURRENCE_STATUS_OPTIONS: ReadonlyArray<{
  readonly value: OccurrenceStatus;
  readonly label: string;
}> = [
  { value: 'planned', label: 'Planned' },
  { value: 'done', label: 'Done' },
  { value: 'skipped', label: 'Skipped' },
];

export function formatRecurrenceSummary(recurrence: RecurrenceRule): string {
  if (recurrence.frequency === 'none') return 'Does not repeat';
  let base = 'Repeats';
  if (recurrence.frequency === 'daily') {
    base = 'Daily';
  } else if (recurrence.frequency === 'weekly') {
    base = 'Weekly';
  } else if (recurrence.frequency === 'weekdays') {
    const names = WEEKDAY_CHIPS
      .filter((chip) => (recurrence.weekdays ?? [1, 2, 3, 4, 5]).includes(chip.dayIndex))
      .map((chip) => chip.shortLabel);
    base = names.length > 0 ? `Every ${names.join(', ')}` : 'Selected weekdays';
  }
  if (recurrence.endDate) {
    return `${base} · until ${recurrence.endDate}`;
  }
  if (recurrence.maxOccurrences) {
    return `${base} · ${recurrence.maxOccurrences} ${recurrence.maxOccurrences === 1 ? 'time' : 'times'}`;
  }
  return base;
}

const VALID_MATERIAL_REF_KINDS = new Set<string>([
  'full-test',
  'reading-passage',
  'book',
  'listening-part',
  'listening-v2-full-test',
  'listening-v2-part',
  'writing-prompt',
  'vocabulary-set',
  'grammar-worksheet',
  'interactive-activity',
  'video',
  'file-attachment',
  'thcs-thpt-test',
  'reading-v2',
  'listening-v2',
  'thcs-test',
  'legacy-test',
  'homework',
]);

export function mapSearchItemToMaterialRefKind(
  item: StudentMaterialSearchItem,
): LinkedMaterialRefKind {
  if (VALID_MATERIAL_REF_KINDS.has(item.materialKind)) {
    return item.materialKind as LinkedMaterialRefKind;
  }
  return 'full-test';
}

import type { ReadingV2Interaction, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import { BLANK_MARKER_PATTERN } from './readingV2EditorHelpers';

export interface SummaryListLayout {
  readonly kind: 'summary-list' | 'summary-text';
  readonly segments: readonly string[];
}

export interface NoteCompletionLayout {
  readonly subheading: string;
  readonly sections: readonly {
    readonly heading: string;
    readonly questionNumbers: readonly number[];
  }[];
}

export const splitPromptBlank = (value: string | undefined): { readonly before: string; readonly after: string } => {
  const source = value ?? '';
  const match = source.match(BLANK_MARKER_PATTERN);
  if (!match || match.index === undefined) return { before: source, after: '' };
  return {
    before: source.slice(0, match.index).trimEnd(),
    after: source.slice(match.index + match[0].length).trimStart(),
  };
};

export const joinPromptBlank = (before: string, after: string): string =>
  [before.trim(), '[blank]', after.trim()].filter(Boolean).join(' ');

export const getSummaryLayoutKind = (taskGroup: ReadingV2TaskGroup): SummaryListLayout['kind'] =>
  taskGroup.officialTaskType === 'summary-completion-text' ? 'summary-text' : 'summary-list';

const joinSummarySegments = (left: string | undefined, right: string | undefined): string =>
  [left?.trim(), right?.trim()].filter(Boolean).join(' ');

const deriveSummarySegmentsFromInteractions = (interactions: readonly ReadingV2Interaction[]): readonly string[] => {
  if (interactions.length === 0) return [''];
  const segments: string[] = [];
  interactions.forEach((interaction, index) => {
    const parts = splitPromptBlank(interaction.promptText);
    if (index === 0) {
      segments.push(parts.before);
    } else {
      segments[index] = joinSummarySegments(segments[index], parts.before);
    }
    segments[index + 1] = joinSummarySegments(segments[index + 1], parts.after);
  });
  return segments;
};

export const normalizeSummaryListSegments = (
  segments: readonly string[] | undefined,
  interactions: readonly ReadingV2Interaction[],
): readonly string[] => {
  const fallback = deriveSummarySegmentsFromInteractions(interactions);
  return Array.from({ length: interactions.length + 1 }, (_, index) => (segments?.[index] ?? fallback[index] ?? '').trim());
};

export interface SummaryBodyParseResult {
  readonly segments: readonly string[] | null;
  readonly error?: string;
}

export const parseSummaryBodySegments = (
  bodyText: string,
  interactions: readonly ReadingV2Interaction[],
  expectedNumbers?: readonly number[],
): SummaryBodyParseResult => {
  const explicitMatches = [...bodyText.matchAll(/\[(\d+)\]/g)];
  const matches = explicitMatches.length > 0
    ? explicitMatches
    : [...bodyText.matchAll(/(\[blank\]|_{3,}|\bblank\b)/gi)];

  if (matches.length !== interactions.length) {
    return {
      segments: null,
      error: `Expected ${interactions.length} blank marker${interactions.length === 1 ? '' : 's'}, found ${matches.length}.`,
    };
  }

  if (explicitMatches.length > 0 && expectedNumbers && expectedNumbers.length === interactions.length) {
    const foundNumbers = explicitMatches.map((m) => Number(m[1]));
    const orderMatches = foundNumbers.every((num, idx) => num === expectedNumbers[idx]);
    if (!orderMatches) {
      return {
        segments: null,
        error: `Keep blank markers in order: ${expectedNumbers.map((n) => `[${n}]`).join(', ')}.`,
      };
    }
  }

  const segments = Array.from({ length: interactions.length + 1 }, (_, segmentIndex) => {
    const prev = matches[segmentIndex - 1];
    const next = matches[segmentIndex];
    const start = prev?.index !== undefined ? prev.index + prev[0].length : 0;
    const end = next?.index ?? bodyText.length;
    return bodyText.slice(start, end).trim();
  });

  return { segments };
};

export const removeSummaryBlankSegment = (
  taskGroup: ReadingV2TaskGroup,
  interactions: readonly ReadingV2Interaction[],
  removedIndex: number,
): string => {
  const layout = parseSummaryListLayout(taskGroup, interactions);
  if (removedIndex < 0 || removedIndex >= interactions.length) {
    return stringifySummaryListLayout(layout);
  }
  const merged = joinSummarySegments(layout.segments[removedIndex], layout.segments[removedIndex + 1]);
  const nextSegments = [
    ...layout.segments.slice(0, removedIndex),
    merged,
    ...layout.segments.slice(removedIndex + 2),
  ];
  return stringifySummaryListLayout({ kind: layout.kind, segments: nextSegments });
};

export const parseSummaryListLayout = (
  taskGroup: ReadingV2TaskGroup,
  interactions: readonly ReadingV2Interaction[],
): SummaryListLayout => {
  const kind = getSummaryLayoutKind(taskGroup);
  if (!taskGroup.layoutHint) {
    return { kind, segments: normalizeSummaryListSegments(undefined, interactions) };
  }

  try {
    const parsed = JSON.parse(taskGroup.layoutHint) as Partial<SummaryListLayout> & { readonly kind?: string };
    if ((parsed.kind === 'summary-list' || parsed.kind === 'summary-text') && Array.isArray(parsed.segments)) {
      return { kind, segments: normalizeSummaryListSegments(parsed.segments, interactions) };
    }
  } catch {
    // Keep old drafts editable even if a prior layout hint was malformed.
  }

  return { kind, segments: normalizeSummaryListSegments(undefined, interactions) };
};

export const stringifySummaryListLayout = (layout: SummaryListLayout): string =>
  JSON.stringify({ kind: layout.kind, segments: layout.segments });

export const formatSummaryBodyText = (
  taskGroup: ReadingV2TaskGroup,
  interactions: readonly ReadingV2Interaction[],
  numberByInteractionId: ReadonlyMap<string, number>,
): string => {
  const layout = parseSummaryListLayout(taskGroup, interactions);
  const parts: string[] = [];

  interactions.forEach((interaction, index) => {
    const qNum = numberByInteractionId.get(interaction.interactionId) ?? index + 1;
    const before = layout.segments[index]?.trim();
    if (before) parts.push(before);
    parts.push(`[${qNum}]`);
  });

  const last = layout.segments[interactions.length]?.trim();
  if (last) parts.push(last);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
};

export const updateSummaryListBodyFromText = (
  bodyText: string,
  taskGroup: ReadingV2TaskGroup,
  interactions: readonly ReadingV2Interaction[],
  onTaskGroupChange: (taskGroup: ReadingV2TaskGroup) => void,
  onInteractionChange: (interaction: ReadingV2Interaction) => void,
  expectedNumbers?: readonly number[],
): string | null => {
  const { segments, error } = parseSummaryBodySegments(bodyText, interactions, expectedNumbers);
  if (!segments) return error ?? 'Summary blank markers do not match the blanks.';
  const normalized = normalizeSummaryListSegments(segments, interactions);
  const currentLayout = parseSummaryListLayout(taskGroup, interactions);
  const nextLayout: SummaryListLayout = { kind: getSummaryLayoutKind(taskGroup), segments: normalized };

  if (JSON.stringify(currentLayout.segments) !== JSON.stringify(nextLayout.segments)) {
    onTaskGroupChange({ ...taskGroup, layoutHint: stringifySummaryListLayout(nextLayout) });
  }

  interactions.forEach((interaction, index) => {
    const nextPromptText = joinPromptBlank(normalized[index] ?? '', normalized[index + 1] ?? '');
    if (nextPromptText !== interaction.promptText) {
      onInteractionChange({ ...interaction, promptText: nextPromptText });
    }
  });
  return null;
};

export const parseNoteCompletionLayout = (taskGroup: ReadingV2TaskGroup): NoteCompletionLayout => {
  if (!taskGroup.layoutHint) return { subheading: '', sections: [] };
  try {
    const parsed = JSON.parse(taskGroup.layoutHint) as Partial<NoteCompletionLayout> & { readonly kind?: string };
    if (parsed.kind === 'note-completion-layout') {
      return {
        subheading: typeof parsed.subheading === 'string' ? parsed.subheading : '',
        sections: Array.isArray(parsed.sections)
          ? parsed.sections
              .map((section) => ({
                heading: typeof section.heading === 'string' ? section.heading : '',
                questionNumbers: Array.isArray(section.questionNumbers)
                  ? section.questionNumbers.filter((v: unknown): v is number => typeof v === 'number' && Number.isFinite(v))
                  : [],
              }))
              .filter((section) => section.heading.trim().length > 0 && section.questionNumbers.length > 0)
          : [],
      };
    }
  } catch {
    return { subheading: '', sections: [] };
  }
  return { subheading: '', sections: [] };
};

export const stringifyNoteCompletionLayout = (layout: NoteCompletionLayout): string =>
  JSON.stringify({
    kind: 'note-completion-layout',
    subheading: layout.subheading,
    sections: layout.sections.length > 0 ? layout.sections : undefined,
  });

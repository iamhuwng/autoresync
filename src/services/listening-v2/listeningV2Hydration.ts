import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2Part,
  ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import type {
  ListeningV2StudentPart,
  ListeningV2StudentProjection,
} from './listeningV2Projection.service';
import { MAX_LISTENING_V2_TABLE_ROWS } from './listeningV2TableValidation';

function toArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => (value as Record<string, T>)[k]!);
  }
  return [];
}

const CANONICAL_ROW_KEY_RE = /^(?:0|[1-9]\d*)$/;

function hydrateTableRowCells(rawRow: unknown, rowIndex: number): unknown[] {
  const rawCells = toArray<unknown>(rawRow);
  return Array.from({ length: rawCells.length }, (_, colIndex) => {
    const cell = rawCells[colIndex];
    if (
      cell !== null
      && typeof cell === 'object'
      && !Array.isArray(cell)
      && typeof (cell as { cellId?: unknown }).cellId === 'string'
      && (cell as { cellId: string }).cellId.length > 0
      && typeof (cell as { template?: unknown }).template === 'string'
    ) {
      return cell;
    }
    return {
      cellId: `__malformed_r${rowIndex}_c${colIndex}`,
      role: 'body',
      rowSpan: 0,
      colSpan: 0,
      template: '',
    };
  });
}

function hydrateTableRows(rawRows: unknown): unknown[][] {
  let rows: unknown[][];
  let exceededMaxRows = false;
  if (Array.isArray(rawRows)) {
    exceededMaxRows = rawRows.length > MAX_LISTENING_V2_TABLE_ROWS;
    const safeLength = Math.min(rawRows.length, MAX_LISTENING_V2_TABLE_ROWS);
    rows = Array.from({ length: safeLength }, (_, idx) =>
      rawRows[idx] ? hydrateTableRowCells(rawRows[idx], idx) : [],
    );
  } else if (rawRows && typeof rawRows === 'object') {
    const record = rawRows as Record<string, unknown>;
    const canonicalKeys = Object.keys(record).filter((k) => CANONICAL_ROW_KEY_RE.test(k));
    if (canonicalKeys.length === 0) return [];
    const boundedKeys: number[] = [];
    for (const key of canonicalKeys) {
      if (key.length > 6) {
        exceededMaxRows = true;
        continue;
      }
      const n = Number(key);
      if (!Number.isSafeInteger(n) || n >= MAX_LISTENING_V2_TABLE_ROWS) {
        exceededMaxRows = true;
      } else {
        boundedKeys.push(n);
      }
    }
    const maxKey = boundedKeys.length > 0 ? Math.max(...boundedKeys) : -1;
    rows = Array.from({ length: maxKey + 1 }, (_, idx) =>
      Object.prototype.hasOwnProperty.call(record, String(idx))
        ? hydrateTableRowCells(record[String(idx)], idx)
        : [],
    );
  } else {
    return [];
  }

  let requiredRows = rows.length;
  for (let r = 0; r < rows.length; r += 1) {
    for (const rawCell of rows[r]!) {
      const rawSpan =
        rawCell && typeof rawCell === 'object' ? (rawCell as { rowSpan?: unknown }).rowSpan : 1;
      const span =
        typeof rawSpan === 'number' && Number.isFinite(rawSpan) && rawSpan >= 1
          ? Math.min(MAX_LISTENING_V2_TABLE_ROWS, Math.floor(rawSpan))
          : 1;
      const targetRows = Math.min(MAX_LISTENING_V2_TABLE_ROWS, r + span);
      if (targetRows > requiredRows) requiredRows = targetRows;
    }
  }
  while (rows.length < requiredRows) {
    rows.push([]);
  }
  if (exceededMaxRows) {
    while (rows.length < MAX_LISTENING_V2_TABLE_ROWS) {
      rows.push([]);
    }
    rows.push([
      {
        cellId: '__overflow_rows_truncated',
        role: 'body',
        rowSpan: 0,
        colSpan: 0,
        template: '',
      },
    ]);
  }
  return rows;
}

function hydrateTaskGroup(group: ListeningV2TaskGroup): ListeningV2TaskGroup {
  const base: Record<string, unknown> = {
    ...group,
    interactionIds: toArray<string>((group as { interactionIds?: unknown }).interactionIds),
  };
  if ('items' in group && group.items !== undefined) {
    base.items = toArray(group.items);
  }
  if ('rows' in group && group.rows !== undefined) {
    base.rows =
      group.taskType === 'table-completion'
        ? hydrateTableRows(group.rows)
        : toArray(group.rows);
  }
  if ('steps' in group && group.steps !== undefined) {
    base.steps = toArray(group.steps);
  }
  if ('blocks' in group && group.blocks !== undefined) {
    base.blocks = toArray(group.blocks);
  }
  if ('paragraphs' in group) {
    base.paragraphs = toArray<string>((group as { paragraphs?: unknown }).paragraphs);
  }
  if ('hotspots' in group && group.hotspots !== undefined) {
    base.hotspots = toArray(group.hotspots);
  }
  if ('table' in group && group.table && typeof group.table === 'object') {
    const tbl = group.table as { rows?: unknown };
    base.table = {
      ...tbl,
      rows: toArray<Record<string, unknown>>(tbl.rows).map((row) => ({
        ...row,
        cells: toArray(row?.cells),
      })),
    };
  }
  return base as unknown as ListeningV2TaskGroup;
}

function hydrateOptionSet(set: ListeningV2OptionSet): ListeningV2OptionSet {
  return {
    ...set,
    items: toArray(set.items),
  };
}

function hydrateInteraction(interaction: ListeningV2Interaction): ListeningV2Interaction {
  const rule = interaction.scoringRule;
  if (!rule) {
    return {
      ...interaction,
      scoringRule: {
        acceptedAnswers: [],
      },
    };
  }
  const acceptedAnswers = toArray<string>(rule.acceptedAnswers);
  const acceptedAnswerGroups =
    rule.acceptedAnswerGroups !== undefined
      ? toArray<unknown>(rule.acceptedAnswerGroups).map((g) => toArray<string>(g))
      : undefined;
  const excludedAutoVariants =
    rule.excludedAutoVariants !== undefined
      ? toArray<unknown>(rule.excludedAutoVariants)
          .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      : undefined;
  const { excludedAutoVariants: _rawExcluded, ...restRule } = rule;
  return {
    ...interaction,
    scoringRule: {
      ...restRule,
      acceptedAnswers,
      ...(acceptedAnswerGroups !== undefined ? { acceptedAnswerGroups } : {}),
      ...(excludedAutoVariants !== undefined && excludedAutoVariants.length > 0
        ? { excludedAutoVariants }
        : {}),
    },
  };
}

/**
 * Firebase RTDB strips empty arrays and empty objects on write.
 * Re-hydrates a raw RTDB-read `ListeningV2Document` so all collections
 * (e.g. `part.taskGroupIds`, `group.interactionIds`, `taskGroups`, `optionSets`,
 * `interactions`, `tags`, `transcript`) are always iterable arrays/records.
 */
export function hydrateListeningV2Document(raw: ListeningV2Document): ListeningV2Document {
  const rawParts = toArray<ListeningV2Part>(raw.parts);
  const parts = rawParts.map((part) => ({
    ...part,
    taskGroupIds: toArray<string>((part as { taskGroupIds?: unknown }).taskGroupIds),
    ...(part.transcript !== undefined ? { transcript: toArray(part.transcript) } : {}),
  }));

  const rawGroups = (raw.taskGroups ?? {}) as Record<string, ListeningV2TaskGroup>;
  const taskGroups: Record<string, ListeningV2TaskGroup> = {};
  for (const [id, group] of Object.entries(rawGroups)) {
    if (group) taskGroups[id] = hydrateTaskGroup(group);
  }

  const rawOptionSets = (raw.optionSets ?? {}) as Record<string, ListeningV2OptionSet>;
  const optionSets: Record<string, ListeningV2OptionSet> = {};
  for (const [id, set] of Object.entries(rawOptionSets)) {
    if (set) optionSets[id] = hydrateOptionSet(set);
  }

  const rawInteractions = (raw.interactions ?? {}) as Record<string, ListeningV2Interaction>;
  const interactions: Record<string, ListeningV2Interaction> = {};
  for (const [id, interaction] of Object.entries(rawInteractions)) {
    if (interaction) interactions[id] = hydrateInteraction(interaction);
  }

  return {
    ...raw,
    parts: parts as unknown as ListeningV2Document['parts'],
    taskGroups,
    optionSets,
    interactions,
    tags: toArray<string>(raw.tags),
  };
}

/**
 * Re-hydrates a raw RTDB-read `ListeningV2StudentProjection` so empty arrays/maps
 * stripped by RTDB (like Parts 2–4 with `taskGroupIds: []`, `numbering.byPartId[p].numbers: []`, etc.)
 * are always defined and iterable in the Student Runtime.
 */
export function hydrateListeningV2StudentProjection(
  raw: ListeningV2StudentProjection,
): ListeningV2StudentProjection {
  const parts = toArray<ListeningV2StudentPart>(raw.parts).map((part) => ({
    ...part,
    taskGroupIds: toArray<string>((part as { taskGroupIds?: unknown }).taskGroupIds),
    ...(part.transcript !== undefined ? { transcript: toArray(part.transcript) } : {}),
  }));

  const rawGroups = (raw.taskGroups ?? {}) as Record<string, ListeningV2TaskGroup>;
  const taskGroups: Record<string, ListeningV2TaskGroup> = {};
  for (const [id, group] of Object.entries(rawGroups)) {
    if (group) taskGroups[id] = hydrateTaskGroup(group);
  }

  const rawOptionSets = (raw.optionSets ?? {}) as Record<string, ListeningV2OptionSet>;
  const optionSets: Record<string, ListeningV2OptionSet> = {};
  for (const [id, set] of Object.entries(rawOptionSets)) {
    if (set) optionSets[id] = hydrateOptionSet(set);
  }

  const numbering = raw.numbering ?? {
    totalQuestions: raw.totalQuestions ?? 0,
    byInteractionId: {},
    byTaskGroupId: {},
    byPartId: {},
    orderedInteractions: [],
  };

  const hydratedByPartId: Record<string, ListeningV2StudentProjection['numbering']['byPartId'][string]> = {};
  for (const [pid, entry] of Object.entries(numbering.byPartId ?? {})) {
    if (entry) {
      hydratedByPartId[pid] = {
        ...entry,
        questionNumbers: toArray<number>(entry.questionNumbers),
      };
    }
  }
  for (const part of parts) {
    if (!hydratedByPartId[part.partId]) {
      hydratedByPartId[part.partId] = {
        partId: part.partId,
        partNumber: part.partNumber,
        questionNumbers: [],
        start: null,
        end: null,
        count: 0,
      };
    }
  }

  const hydratedByInteractionId: Record<string, ListeningV2StudentProjection['numbering']['byInteractionId'][string]> = {};
  for (const [iid, entry] of Object.entries(numbering.byInteractionId ?? {})) {
    if (entry) {
      hydratedByInteractionId[iid] = {
        ...entry,
        numbers: toArray<number>(entry.numbers),
      };
    }
  }

  const hydratedOrdered = toArray<ListeningV2StudentProjection['numbering']['orderedInteractions'][number]>(
    numbering.orderedInteractions,
  ).map((entry) => ({
    ...entry,
    numbers: toArray<number>(entry.numbers),
  }));

  return {
    ...raw,
    parts: parts as unknown as ListeningV2StudentProjection['parts'],
    taskGroups,
    optionSets,
    interactions: raw.interactions ?? {},
    tags: toArray<string>(raw.tags),
    numbering: {
      ...numbering,
      byInteractionId: hydratedByInteractionId,
      byTaskGroupId: numbering.byTaskGroupId ?? {},
      byPartId: hydratedByPartId,
      orderedInteractions: hydratedOrdered,
    },
  };
}

import {
  createEmptyListeningV2Document,
  type ListeningV2Document,
  type ListeningV2Interaction,
  type ListeningV2OptionSet,
  type ListeningV2Part,
  type ListeningV2PartNumber,
  type ListeningV2TaskGroup,
} from '../../types/listeningV2.types';

export interface ListeningV2PartRef {
  readonly slot: ListeningV2PartNumber;
  readonly partMaterialId: string;
  readonly versionId: string;
}

const DEFAULT_PART_DURATION_MINUTES = 8;
const GENERIC_PART_TITLE_RE = /^(?:ielts\s+)?(?:listening\s+)?(?:part|section)\s*[1-4]?$/iu;
const LEADING_PART_PREFIX_RE = /^(?:(?:ielts\s+)?(?:listening\s+)?(?:part|section)\s*[1-4]\s*[:\-–—]+\s*)+/iu;

export function isGenericListeningPartTitle(raw: string | undefined): boolean {
  const trimmed = raw?.trim() ?? '';
  return !trimmed || GENERIC_PART_TITLE_RE.test(trimmed);
}

/** Strips generic placeholders ("Part 1") and redundant leading "Part N:" prefixes from authored subtitles. */
export function cleanAuthoredListeningPartSubtitle(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || GENERIC_PART_TITLE_RE.test(trimmed)) return '';
  const stripped = trimmed.replace(LEADING_PART_PREFIX_RE, '').trim();
  return !stripped || GENERIC_PART_TITLE_RE.test(stripped) ? '' : stripped;
}

export function buildCanonicalDerivedPartTitle(
  masterTitle: string,
  slot: ListeningV2PartNumber,
  rawSubtitle?: string,
): string {
  const base = `${masterTitle.trim() || 'Listening Test'} — Part ${slot}`;
  const subtitle = cleanAuthoredListeningPartSubtitle(rawSubtitle);
  return subtitle ? `${base}: ${subtitle}` : base;
}

export function resolveListeningV2PartDurationMinutes(
  part: ListeningV2Part,
  fallbackMinutes = DEFAULT_PART_DURATION_MINUTES,
): number {
  const seconds = (part.audio?.durationSeconds ?? 0) + (part.audio?.waitTimeBefore ?? 0);
  return seconds > 0 ? Math.ceil(seconds / 60) + 1 : fallbackMinutes;
}

export interface ExtractListeningV2PartPackageOptions {
  readonly canonicalTitle?: string;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly durationMinutes?: number;
}

/** Builds the same canonical shape used by validation, projection and grading. */
export function extractListeningV2PartPackage(
  source: ListeningV2Document,
  part: ListeningV2Part,
  materialId: string,
  options?: ExtractListeningV2PartPackageOptions,
): ListeningV2Document {
  const taskGroups = part.taskGroupIds.map((id) => source.taskGroups[id]!);
  const interactions = taskGroups.flatMap((group) =>
    group.interactionIds.map((id) => source.interactions[id]!));
  const optionSetIds = new Set<string>();
  for (const interaction of interactions) {
    if (interaction.optionSetId) optionSetIds.add(interaction.optionSetId);
  }
  for (const group of taskGroups) {
    if ('optionSetId' in group && group.optionSetId) optionSetIds.add(group.optionSetId);
    if (group.taskType === 'multiple-choice') {
      for (const item of group.items) optionSetIds.add(item.optionSetId);
    }
  }

  const authoredSubtitle = cleanAuthoredListeningPartSubtitle(part.title);
  const canonicalTitle =
    options?.canonicalTitle?.trim() ||
    authoredSubtitle ||
    source.title.trim() ||
    'Listening Part';
  const empty = createEmptyListeningV2Document({
    documentId: materialId,
    title: canonicalTitle,
    description: source.description,
    difficulty: source.difficulty,
    tags: source.tags,
    ...(source.targetBand !== undefined ? { targetBand: source.targetBand } : {}),
    ieltsPartType: options?.ieltsPartType ?? source.ieltsPartType ?? part.partNumber,
    durationMinutes: options?.durationMinutes ?? resolveListeningV2PartDurationMinutes(part),
  });
  // Internal identifiers remain stable; slot and global numbering belong to the full test.
  // `part.title` stores ONLY the authored subtitle (never canonical "Master — Part N" prefixes).
  const { libraryPin: _pin, ...partWithoutPin } = part;
  const standalonePart: ListeningV2Part = {
    ...partWithoutPin,
    title: authoredSubtitle,
    partNumber: 1 as const,
  };
  const placeholders = empty.parts.slice(1).map((slot) => ({
    ...slot, partId: `${materialId}_empty_${slot.partNumber}`,
  }));
  return {
    ...empty,
    parts: [standalonePart, placeholders[0]!, placeholders[1]!, placeholders[2]!],
    taskGroups: Object.fromEntries(taskGroups.map((group) => [group.taskGroupId, group])),
    interactions: Object.fromEntries(interactions.map((interaction) => [interaction.interactionId, interaction])),
    optionSets: Object.fromEntries([...optionSetIds].map((id) => {
      const optionSet = source.optionSets[id];
      if (!optionSet) throw new Error(`Listening Part references missing option set "${id}".`);
      return [id, optionSet];
    })),
  };
}

/** Normalizes a 1-Part draft or standalone Listening Part draft into canonical standalone shape. */
export function normalizeStandaloneListeningV2PartDocument(
  draftDoc: ListeningV2Document,
  materialId: string,
  options?: { readonly isFirstPublish?: boolean },
): ListeningV2Document {
  const populated = draftDoc.parts.filter((part) => part.taskGroupIds.length > 0);
  const part = populated[0] ?? draftDoc.parts[0];
  if (!part) throw new Error('Listening Part draft is missing Part 1.');
  const ieltsPartType = draftDoc.ieltsPartType ?? part.partNumber;
  const untouchedDefaultDuration =
    options?.isFirstPublish === true &&
    (draftDoc.durationMinutes === 30 || draftDoc.durationMinutes === 32);
  const durationMinutes = untouchedDefaultDuration
    ? resolveListeningV2PartDurationMinutes(part)
    : draftDoc.durationMinutes;
  const canonicalTitle = draftDoc.title.trim() || cleanAuthoredListeningPartSubtitle(part.title) || 'Listening Part';
  return extractListeningV2PartPackage(draftDoc, part, materialId, {
    canonicalTitle,
    ieltsPartType,
    durationMinutes,
  });
}

export function composeListeningV2PublishedPackage(
  source: ListeningV2Document,
  pinnedParts: ReadonlyMap<ListeningV2PartNumber, ListeningV2Document>,
): ListeningV2Document {
  const parts = source.parts.map((slot) => {
    const part = pinnedParts.get(slot.partNumber)?.parts[0];
    return part
      ? { ...part, partNumber: slot.partNumber }
      : { ...slot, taskGroupIds: [] };
  });
  const documents = [...pinnedParts.values()];
  return {
    ...source,
    parts: [parts[0]!, parts[1]!, parts[2]!, parts[3]!],
    taskGroups: Object.assign({}, ...documents.map((document) => document.taskGroups)),
    interactions: Object.assign({}, ...documents.map((document) => document.interactions)),
    optionSets: Object.assign({}, ...documents.map((document) => document.optionSets)),
  };
}

export function collectListeningV2GroupOptionSetIds(group: ListeningV2TaskGroup): string[] {
  const ids: string[] = [];
  if ('optionSetId' in group && group.optionSetId) ids.push(group.optionSetId);
  if (group.taskType === 'multiple-choice') {
    for (const item of group.items) ids.push(item.optionSetId);
  }
  return ids;
}

function replaceTemplateIds(template: string, map: ReadonlyMap<string, string>): string {
  return template.replace(/\{\{([^}]+)\}\}/gu, (full, id: string) => {
    const next = map.get(id.trim());
    return next ? `{{${next}}}` : full;
  });
}

export function remapListeningV2TaskGroup(
  group: ListeningV2TaskGroup,
  partId: string,
  groupMap: ReadonlyMap<string, string>,
  intMap: ReadonlyMap<string, string>,
  optMap: ReadonlyMap<string, string>,
): ListeningV2TaskGroup {
  const base = {
    ...group,
    partId,
    taskGroupId: groupMap.get(group.taskGroupId) ?? group.taskGroupId,
    interactionIds: group.interactionIds.map((id) => intMap.get(id) ?? id),
  };
  switch (base.taskType) {
    case 'form-completion':
      return { ...base, rows: base.rows.map((r) => ({ ...r, label: replaceTemplateIds(r.label, intMap), template: replaceTemplateIds(r.template, intMap) })) };
    case 'note-completion':
      return { ...base, blocks: base.blocks.map((b) => ({ ...b, template: replaceTemplateIds(b.template, intMap) })) };
    case 'table-completion':
      return { ...base, rows: base.rows.map((row) => row.map((c) => ({ ...c, template: replaceTemplateIds(c.template, intMap) }))) };
    case 'sentence-completion':
      return { ...base, items: base.items.map((it) => ({ ...it, interactionId: intMap.get(it.interactionId) ?? it.interactionId, template: replaceTemplateIds(it.template, intMap) })) };
    case 'summary-completion-text':
      return { ...base, paragraphs: base.paragraphs.map((p) => replaceTemplateIds(p, intMap)) };
    case 'summary-completion-list':
      return { ...base, optionSetId: optMap.get(base.optionSetId) ?? base.optionSetId, paragraphs: base.paragraphs.map((p) => replaceTemplateIds(p, intMap)) };
    case 'flowchart-completion-text':
      return { ...base, steps: base.steps.map((s) => ({ ...s, template: replaceTemplateIds(s.template, intMap) })) };
    case 'flowchart-completion-list':
      return { ...base, optionSetId: optMap.get(base.optionSetId) ?? base.optionSetId, steps: base.steps.map((s) => ({ ...s, template: replaceTemplateIds(s.template, intMap) })) };
    case 'multiple-choice':
      return { ...base, items: base.items.map((it) => ({ ...it, interactionId: intMap.get(it.interactionId) ?? it.interactionId, optionSetId: optMap.get(it.optionSetId) ?? it.optionSetId })) };
    case 'multiple-select':
      return { ...base, interactionId: intMap.get(base.interactionId) ?? base.interactionId, optionSetId: optMap.get(base.optionSetId) ?? base.optionSetId };
    case 'matching':
      return { ...base, optionSetId: optMap.get(base.optionSetId) ?? base.optionSetId, items: base.items.map((it) => ({ ...it, interactionId: intMap.get(it.interactionId) ?? it.interactionId })) };
    case 'visual-labelling':
      return { ...base, ...(base.optionSetId ? { optionSetId: optMap.get(base.optionSetId) ?? base.optionSetId } : {}), items: base.items.map((it) => ({ ...it, interactionId: intMap.get(it.interactionId) ?? it.interactionId })) };
    case 'short-answer':
      return { ...base, items: base.items.map((it) => ({ ...it, interactionId: intMap.get(it.interactionId) ?? it.interactionId })) };
  }
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (Array.isArray(entry)) return entry.length ? entry : undefined;
    if (entry && typeof entry === 'object') {
      const entries = Object.entries(entry).sort(([left], [right]) => left.localeCompare(right));
      return entries.length ? Object.fromEntries(entries) : undefined;
    }
    return entry;
  });
}

/** RTDB can omit empty collections and reorder object keys on readback. */
export function listeningV2PartPackageKey(document: ListeningV2Document): string {
  return canonicalJson(document);
}

/** ID- and wrapper-independent Part content fingerprint for reuse and conflict checks. */
export function listeningV2PartContentFingerprint(document: ListeningV2Document): string {
  const part = document.parts[0];
  if (!part) return '';
  const groupMap = new Map<string, string>();
  const intMap = new Map<string, string>();
  const optMap = new Map<string, string>();
  for (const gid of part.taskGroupIds) {
    if (!groupMap.has(gid)) groupMap.set(gid, `g${groupMap.size}`);
    const group = document.taskGroups[gid];
    if (!group) continue;
    for (const oid of collectListeningV2GroupOptionSetIds(group)) {
      if (!optMap.has(oid)) optMap.set(oid, `o${optMap.size}`);
    }
    for (const iid of group.interactionIds) {
      if (!intMap.has(iid)) intMap.set(iid, `i${intMap.size}`);
      const interaction = document.interactions[iid];
      if (interaction?.optionSetId && !optMap.has(interaction.optionSetId)) {
        optMap.set(interaction.optionSetId, `o${optMap.size}`);
      }
    }
  }
  const taskGroups: Record<string, ListeningV2TaskGroup> = {};
  const interactions: Record<string, ListeningV2Interaction> = {};
  const optionSets: Record<string, ListeningV2OptionSet> = {};
  for (const gid of part.taskGroupIds) {
    const group = document.taskGroups[gid];
    if (!group) continue;
    const remapped = remapListeningV2TaskGroup(group, 'p0', groupMap, intMap, optMap);
    taskGroups[remapped.taskGroupId] = remapped;
    for (const iid of group.interactionIds) {
      const interaction = document.interactions[iid];
      if (!interaction) continue;
      const nextId = intMap.get(iid) ?? iid;
      interactions[nextId] = {
        ...interaction,
        interactionId: nextId,
        taskGroupId: remapped.taskGroupId,
        partId: 'p0',
        ...(interaction.optionSetId ? { optionSetId: optMap.get(interaction.optionSetId) ?? interaction.optionSetId } : {}),
      };
    }
  }
  for (const [oldOptId, newOptId] of optMap.entries()) {
    const opt = document.optionSets[oldOptId];
    if (opt) optionSets[newOptId] = { ...opt, optionSetId: newOptId };
  }
  const normalizedAudio = part.audio
    ? (part.audio.assetId || part.audio.externalAudio
      ? { ...part.audio, streamUrl: undefined }
      : part.audio)
    : undefined;
  return canonicalJson({
    title: cleanAuthoredListeningPartSubtitle(part.title),
    audio: normalizedAudio,
    transcript: part.transcript,
    taskGroupIds: part.taskGroupIds.map((gid) => groupMap.get(gid) ?? gid),
    taskGroups,
    interactions,
    optionSets,
  });
}

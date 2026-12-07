import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2SentenceCompletionGroup,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { hasCanonicalRichMarkup, parseRichTemplate, serializeRichTemplate } from '../../../../services/listening-v2/listeningV2RichText';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';

/** Aligned with `extractTemplateInteractionIds` in `listeningV2TextNormalization.ts`. */
const TEMPLATE_TOKEN_REGEX = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;

export type TemplateSegment =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'blank'; readonly interactionId: string };

export interface ReconcileTemplateEditOptions {
  readonly taskGroupId: string;
  readonly fieldKind: string;
  readonly nextTemplate: string;
  readonly applyTemplate: (
    group: ListeningV2TaskGroup,
    nextTemplate: string,
  ) => ListeningV2TaskGroup;
  readonly createInteraction?: (
    interactionId: string,
    group: ListeningV2TaskGroup,
  ) => ListeningV2Interaction;
  readonly pruneOrphans?: boolean;
}

export interface ReconcileTemplateEditResult {
  readonly doc: ListeningV2Document;
  readonly addedInteractionIds: readonly string[];
  readonly removedInteractionIds: readonly string[];
  readonly removedQuestionNumbers: readonly number[];
}

/**
 * Neutralizes raw `{{` / `}}` delimiters in plain text so pasted or typed
 * literal text can never masquerade as a persisted `{{interactionId}}` token.
 */
export function sanitizeTemplatePlainText(text: string): string {
  let result = text;
  while (result.includes('{{')) {
    result = result.replace(/\{\{/g, '{');
  }
  while (result.includes('}}')) {
    result = result.replace(/\}\}/g, '}');
  }
  return result;
}

function pushTextSegment(segments: TemplateSegment[], text: string): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === 'text') {
    segments[segments.length - 1] = { type: 'text', text: `${last.text}${text}` };
    return;
  }
  segments.push({ type: 'text', text });
}

/**
 * Parses a persisted template string (e.g. `"Arrive at {{i1}} before {{i2}}."`)
 * into ordered text and blank segments, aligned with `extractTemplateInteractionIds`.
 *
 * When `knownInteractionIds` is provided, any `{{token}}` whose ID is not in
 * `knownInteractionIds` is preserved literally as text.
 */
export function parseTemplateToSegments(
  template: string,
  knownInteractionIds?: ReadonlySet<string>,
): TemplateSegment[] {
  if (!template) return [];

  const segments: TemplateSegment[] = [];
  let lastIndex = 0;

  for (const match of template.matchAll(TEMPLATE_TOKEN_REGEX)) {
    const matchIndex = match.index ?? 0;
    const rawToken = match[0];
    const interactionId = match[1] ?? '';

    if (matchIndex > lastIndex) {
      pushTextSegment(segments, template.slice(lastIndex, matchIndex));
    }

    const isKnown = !knownInteractionIds || knownInteractionIds.has(interactionId);
    if (interactionId && isKnown) {
      segments.push({ type: 'blank', interactionId });
    } else {
      pushTextSegment(segments, rawToken);
    }

    lastIndex = matchIndex + rawToken.length;
  }

  if (lastIndex < template.length) {
    pushTextSegment(segments, template.slice(lastIndex));
  }

  return segments;
}

/**
 * Serializes a single paragraph of segments or multiple paragraph segment arrays
 * back into a persisted template string (`{{interactionId}}` tokens).
 *
 * Enforces cross-paragraph `interactionId` uniqueness across the entire document
 * and sanitizes plain text segments so literal text never creates duplicate tokens.
 */
export function serializeTemplateDoc(
  input: readonly TemplateSegment[] | readonly (readonly TemplateSegment[])[],
): string {
  if (input.length === 0) return '';

  const seenBlanks = new Set<string>();
  const first = input[0];
  if (Array.isArray(first)) {
    const paragraphs = input as readonly (readonly TemplateSegment[])[];
    return paragraphs.map((para) => serializeParagraphSegments(para, seenBlanks)).join('\n');
  }

  return serializeParagraphSegments(input as readonly TemplateSegment[], seenBlanks);
}

function serializeParagraphSegments(
  segments: readonly TemplateSegment[],
  seenBlanks: Set<string>,
): string {
  let out = '';
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.type === 'text') {
      out += sanitizeTemplatePlainText(seg.text);
    } else if (seg.interactionId && !seenBlanks.has(seg.interactionId)) {
      seenBlanks.add(seg.interactionId);
      out += `{{${seg.interactionId}}}`;
    }
  }
  return out;
}

/**
 * Collects all template strings belonging to a template-bearing task group
 * in visual reading order.
 */
export function collectGroupTemplates(group: ListeningV2TaskGroup): readonly string[] | null {
  switch (group.taskType) {
    case 'form-completion':
      return group.rows.flatMap((row) => [row.label, row.template]);
    case 'note-completion':
      return group.blocks.map((block) => block.template);
    case 'table-completion':
      return group.rows.flatMap((row) => row.map((cell) => cell.template));
    case 'sentence-completion':
      return group.items.map((item) => item.template);
    case 'summary-completion-text':
    case 'summary-completion-list':
      return group.paragraphs;
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return group.steps.map((step) => step.template);
    default:
      return null;
  }
}

function mapGroupTemplates(
  group: ListeningV2TaskGroup,
  transform: (template: string) => string,
): ListeningV2TaskGroup {
  switch (group.taskType) {
    case 'form-completion':
      return {
        ...group,
        rows: group.rows.map((row) => ({
          ...row,
          label: transform(row.label),
          template: transform(row.template),
        })),
      };
    case 'note-completion':
      return {
        ...group,
        blocks: group.blocks.map((block) => ({ ...block, template: transform(block.template) })),
      };
    case 'table-completion':
      return {
        ...group,
        rows: group.rows.map((row) =>
          row.map((cell) => ({ ...cell, template: transform(cell.template) })),
        ),
      };
    case 'sentence-completion':
      return {
        ...group,
        items: group.items.map((item) => ({ ...item, template: transform(item.template) })),
      };
    case 'summary-completion-text':
    case 'summary-completion-list':
      return {
        ...group,
        paragraphs: group.paragraphs.map((para) => transform(para)),
      };
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return {
        ...group,
        steps: group.steps.map((step) => ({ ...step, template: transform(step.template) })),
      };
    default:
      return group;
  }
}

/**
 * Strips extra template tokens beyond the first from a single `sentence-completion`
 * item template, looping until stable so nested braces cannot reform a second token.
 */
function keepOnlyFirstTemplateToken(template: string): string {
  if (hasCanonicalRichMarkup(template) && extractTemplateInteractionIds(template).length > 1) {
    let foundBlank = false;
    return serializeRichTemplate(parseRichTemplate(template).map((paragraph) => ({
      ...paragraph,
      segments: paragraph.segments.filter((segment) => {
        if (segment.type === 'text') return true;
        if (foundBlank) return false;
        foundBlank = true;
        return true;
      }),
    })));
  }
  let current = template;
  for (;;) {
    let seenFirst = false;
    let changed = false;
    const next = current.replace(TEMPLATE_TOKEN_REGEX, (rawToken) => {
      if (!seenFirst) {
        seenFirst = true;
        return rawToken;
      }
      changed = true;
      return '';
    });
    current = next;
    if (!changed) {
      return current;
    }
  }
}

/**
 * Keeps `sentence-completion` items' `interactionId` synchronized with the single
 * allowed token in each item's template:
 * - Extra tokens in the same sentence item are stripped (keeping only the first).
 * - Replacing `{{i1}}` with `{{i2}}` updates `item.interactionId` atomically.
 * - Deleting an item's sole blank prunes the item (when `pruneOrphans` is true) so
 *   `group.items` and `group.interactionIds` never drift out of sync.
 */
function syncSentenceCompletionItems(
  prevGroup: ListeningV2SentenceCompletionGroup,
  group: ListeningV2SentenceCompletionGroup,
  pruneOrphans: boolean,
): {
  readonly group: ListeningV2SentenceCompletionGroup;
  readonly preservedItemIds: ReadonlySet<string>;
} {
  const prevByInteractionId = new Map(
    prevGroup.items.map((item) => [item.interactionId, item]),
  );
  const prevDeclaredIds = new Set(prevGroup.interactionIds);
  const preservedItemIds = new Set<string>();
  const nextItems: ListeningV2SentenceCompletionGroup['items'][number][] = [];

  for (const item of group.items) {
    const prevItem = prevByInteractionId.get(item.interactionId);
    // Do not rewrite untouched sibling items (e.g. a malformed sibling referencing an
    // unregistered token) when editing a different sentence in the same group.
    if (prevItem && prevItem.template === item.template) {
      if (item.interactionId && prevDeclaredIds.has(item.interactionId)) {
        preservedItemIds.add(item.interactionId);
      }
      nextItems.push(item);
      continue;
    }

    const normalizedTemplate = keepOnlyFirstTemplateToken(item.template);
    const tokens = extractTemplateInteractionIds(normalizedTemplate);
    if (tokens.length > 0) {
      const nextId = tokens[0]!;
      if (nextId === item.interactionId && normalizedTemplate === item.template) {
        nextItems.push(item);
      } else {
        nextItems.push({ ...item, interactionId: nextId, template: normalizedTemplate });
      }
      continue;
    }

    if (!pruneOrphans) {
      if (item.interactionId) {
        preservedItemIds.add(item.interactionId);
      }
      nextItems.push(
        normalizedTemplate === item.template ? item : { ...item, template: normalizedTemplate },
      );
    }
  }

  return {
    group: { ...group, items: nextItems },
    preservedItemIds,
  };
}

/**
 * Removes duplicate or foreign-group `{{interactionId}}` tokens from a template string,
 * stripping all braces from rejected tokens and looping until stable so surrounding
 * literal braces (e.g. `{{{foreignId}}}`) can never reconstitute a token.
 */
function sanitizeTemplateGroupTokens(
  template: string,
  doc: ListeningV2Document,
  taskGroupId: string,
  groupSeenIds: Set<string>,
): string {
  let current = template;
  for (;;) {
    const localSeen = new Set<string>(groupSeenIds);
    let changed = false;
    const next = current.replace(TEMPLATE_TOKEN_REGEX, (rawToken, id: string) => {
      const existing = doc.interactions[id];
      const isForeign = Boolean(existing && existing.taskGroupId !== taskGroupId);
      if (isForeign || localSeen.has(id)) {
        changed = true;
        return rawToken.replace(/[{}]/g, '');
      }
      localSeen.add(id);
      return rawToken;
    });
    current = next;
    if (!changed) {
      for (const id of localSeen) {
        groupSeenIds.add(id);
      }
      return current;
    }
  }
}

function createDefaultInteractionForGroup(
  interactionId: string,
  group: ListeningV2TaskGroup,
): ListeningV2Interaction {
  const optionSetId =
    'optionSetId' in group && typeof group.optionSetId === 'string' && group.optionSetId
      ? group.optionSetId
      : undefined;

  if (optionSetId) {
    return {
      interactionId,
      taskGroupId: group.taskGroupId,
      partId: group.partId,
      optionSetId,
      scoringRule: {
        acceptedAnswers: [],
      },
    };
  }

  return {
    interactionId,
    taskGroupId: group.taskGroupId,
    partId: group.partId,
    scoringRule: {
      acceptedAnswers: [''],
      caseSensitive: false,
      allowThousandsNormalization: true,
    },
  };
}

/**
 * Purely updates a template field on `taskGroupId`, strips duplicate or foreign-group
 * `{{interactionId}}` placeholders across the group, synchronizes `sentence-completion`
 * item IDs, reconciles `interactionIds` in visual reading order, prunes orphaned
 * interactions owned by this group (unless `pruneOrphans === false`), and reports
 * `removedQuestionNumbers` from `doc`.
 */
export function reconcileTemplateEdit(
  doc: ListeningV2Document,
  options: ReconcileTemplateEditOptions,
): ReconcileTemplateEditResult {
  const {
    taskGroupId,
    nextTemplate,
    applyTemplate,
    createInteraction,
    pruneOrphans = true,
  } = options;

  const group = doc.taskGroups[taskGroupId];
  if (!group) {
    return {
      doc,
      addedInteractionIds: [],
      removedInteractionIds: [],
      removedQuestionNumbers: [],
    };
  }

  const prevNumbering = deriveListeningV2Numbers(doc);
  const prevGroupIdSet = new Set(group.interactionIds);
  const prevUnregisteredIds = new Set<string>();
  for (const tpl of collectGroupTemplates(group) ?? []) {
    for (const id of extractTemplateInteractionIds(tpl)) {
      if (!prevGroupIdSet.has(id) && !doc.interactions[id]) {
        prevUnregisteredIds.add(id);
      }
    }
  }

  const rawUpdatedGroup = applyTemplate(group, nextTemplate);
  const rawTemplates = collectGroupTemplates(rawUpdatedGroup);

  if (!rawTemplates) {
    return {
      doc: {
        ...doc,
        taskGroups: {
          ...doc.taskGroups,
          [taskGroupId]: rawUpdatedGroup,
        },
      },
      addedInteractionIds: [],
      removedInteractionIds: [],
      removedQuestionNumbers: [],
    };
  }

  // Keep the first valid non-foreign occurrence of each interactionId across the group
  // and strip braces from duplicate or foreign-group tokens until stable.
  const seenIds = new Set<string>();
  let sanitizedGroup = mapGroupTemplates(rawUpdatedGroup, (template) =>
    sanitizeTemplateGroupTokens(template, doc, taskGroupId, seenIds),
  );

  let preservedSentenceItemIds: ReadonlySet<string> = new Set();
  if (sanitizedGroup.taskType === 'sentence-completion' && group.taskType === 'sentence-completion') {
    const synced = syncSentenceCompletionItems(group, sanitizedGroup, pruneOrphans);
    sanitizedGroup = synced.group;
    preservedSentenceItemIds = synced.preservedItemIds;
  }

  const orderedReferencedIds: string[] = [];
  const referencedSet = new Set<string>();
  for (const tpl of collectGroupTemplates(sanitizedGroup) ?? []) {
    for (const id of extractTemplateInteractionIds(tpl)) {
      if (prevUnregisteredIds.has(id)) continue;
      if (!referencedSet.has(id)) {
        referencedSet.add(id);
        orderedReferencedIds.push(id);
      }
    }
  }
  for (const preservedId of preservedSentenceItemIds) {
    if (!referencedSet.has(preservedId)) {
      referencedSet.add(preservedId);
      orderedReferencedIds.push(preservedId);
    }
  }

  const prevGroupIds = new Set(group.interactionIds);
  const addedInteractionIds = orderedReferencedIds.filter((id) => !prevGroupIds.has(id));

  const removedInteractionIds = pruneOrphans
    ? group.interactionIds.filter((id) => !referencedSet.has(id))
    : [];

  const removedQuestionNumbers = removedInteractionIds
    .flatMap((id) => prevNumbering.byInteractionId[id]?.numbers ?? [])
    .sort((a, b) => a - b);

  const nextInteractionIds = pruneOrphans
    ? orderedReferencedIds
    : [
        ...orderedReferencedIds,
        ...group.interactionIds.filter((id) => !referencedSet.has(id)),
      ];

  const nextInteractions: Record<string, ListeningV2Interaction> = { ...doc.interactions };
  for (const removedId of removedInteractionIds) {
    if (nextInteractions[removedId]?.taskGroupId === taskGroupId) {
      delete nextInteractions[removedId];
    }
  }
  for (const id of orderedReferencedIds) {
    if (!nextInteractions[id]) {
      nextInteractions[id] = createInteraction
        ? createInteraction(id, sanitizedGroup)
        : createDefaultInteractionForGroup(id, sanitizedGroup);
    }
  }

  const reconciledGroup: ListeningV2TaskGroup = {
    ...sanitizedGroup,
    interactionIds: nextInteractionIds,
  };

  return {
    doc: {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [taskGroupId]: reconciledGroup,
      },
      interactions: nextInteractions,
    },
    addedInteractionIds,
    removedInteractionIds,
    removedQuestionNumbers,
  };
}

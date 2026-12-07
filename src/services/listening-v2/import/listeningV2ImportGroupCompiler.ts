import type {
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2PartNumber,
  ListeningV2ScoringRule,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import type { ListeningV2WordLimitRule } from '../../../types/listeningV2Taxonomy';
import type { ListeningV2ImportAnswerOwner } from './listeningV2ImportAnswerCompiler';
import type {
  ListeningV2ImportGroup,
  ListeningV2ImportOptionItem,
} from './listeningV2Import.types';

const NUMBER_TOKEN_PATTERN = /\{\{\s*(?:[Qq]\s*)?([1-9]\d*)\s*\}\}/g;

const toLabelSet = (opts: readonly ListeningV2ImportOptionItem[]) =>
  new Set(opts.map((o) => o.label.trim().toUpperCase()));

function pushTemplateOwners(
  tmpl: string,
  path: string,
  groupPath: string,
  taskType: ListeningV2ImportGroup['taskType'],
  kind: 'text-single' | 'option-single',
  owners: ListeningV2ImportAnswerOwner[],
  extra?: {
    readonly optionLabels?: ReadonlySet<string>;
    readonly allowReuse?: boolean;
    readonly wordLimitRule?: ListeningV2WordLimitRule;
  },
): void {
  for (const m of tmpl.matchAll(NUMBER_TOKEN_PATTERN)) {
    const q = Number(m[1]);
    owners.push({
      ownerKey: `q:${q}`,
      path,
      groupPath,
      taskType,
      questionNumbers: [q],
      kind,
      optionLabels: extra?.optionLabels,
      allowReuse: extra?.allowReuse,
      wordLimitRule: extra?.wordLimitRule,
    });
  }
}

function collectCompletionOwners(
  group: ListeningV2ImportGroup,
  groupPath: string,
  owners: ListeningV2ImportAnswerOwner[],
): boolean {
  switch (group.taskType) {
    case 'form-completion':
      group.rows.forEach((r, i) => [r.label, r.template].forEach((tmpl) => pushTemplateOwners(tmpl, `${groupPath}.rows[${i}]`, groupPath, group.taskType, 'text-single', owners, { wordLimitRule: group.wordLimitRule })));
      return true;
    case 'note-completion':
      group.blocks.forEach((b, i) => pushTemplateOwners(b.template, `${groupPath}.blocks[${i}]`, groupPath, group.taskType, 'text-single', owners, { wordLimitRule: group.wordLimitRule }));
      return true;
    case 'table-completion':
      group.rows.forEach((r, ri) => r.forEach((c, ci) => pushTemplateOwners(c.template, `${groupPath}.rows[${ri}][${ci}]`, groupPath, group.taskType, 'text-single', owners, { wordLimitRule: group.wordLimitRule })));
      return true;
    case 'sentence-completion':
      group.items.forEach((it, i) =>
        owners.push({ ownerKey: `q:${it.questionNumber}`, path: `${groupPath}.items[${i}]`, groupPath, taskType: group.taskType, questionNumbers: [it.questionNumber], kind: 'text-single', wordLimitRule: group.wordLimitRule }),
      );
      return true;
    case 'summary-completion-text':
      group.paragraphs.forEach((p, i) => pushTemplateOwners(p, `${groupPath}.paragraphs[${i}]`, groupPath, group.taskType, 'text-single', owners, { wordLimitRule: group.wordLimitRule }));
      return true;
    case 'summary-completion-list': {
      const labels = toLabelSet(group.options);
      group.paragraphs.forEach((p, i) => pushTemplateOwners(p, `${groupPath}.paragraphs[${i}]`, groupPath, group.taskType, 'option-single', owners, { optionLabels: labels, allowReuse: group.allowReuse }));
      return true;
    }
    case 'flowchart-completion-text':
      group.steps.forEach((s, i) => pushTemplateOwners(s.template, `${groupPath}.steps[${i}]`, groupPath, group.taskType, 'text-single', owners, { wordLimitRule: group.wordLimitRule }));
      return true;
    case 'flowchart-completion-list': {
      const labels = toLabelSet(group.options);
      group.steps.forEach((s, i) => pushTemplateOwners(s.template, `${groupPath}.steps[${i}]`, groupPath, group.taskType, 'option-single', owners, { optionLabels: labels, allowReuse: group.allowReuse }));
      return true;
    }
    default:
      return false;
  }
}

export function collectListeningV2ImportGroupOwners(
  group: ListeningV2ImportGroup,
  groupPath: string,
  owners: ListeningV2ImportAnswerOwner[],
): void {
  if (collectCompletionOwners(group, groupPath, owners)) return;
  switch (group.taskType) {
    case 'multiple-choice':
      group.items.forEach((it, i) =>
        owners.push({ ownerKey: `q:${it.questionNumber}`, path: `${groupPath}.items[${i}]`, groupPath, taskType: group.taskType, questionNumbers: [it.questionNumber], kind: 'option-single', optionLabels: toLabelSet(it.options) }),
      );
      return;
    case 'multiple-select':
      owners.push({ ownerKey: `q:${group.questionNumbers.join('-')}`, path: groupPath, groupPath, taskType: group.taskType, questionNumbers: group.questionNumbers, kind: 'option-multi-select', optionLabels: toLabelSet(group.options), selectionLimit: group.selectionLimit });
      return;
    case 'matching': {
      const labels = toLabelSet(group.options);
      group.items.forEach((it, i) =>
        owners.push({ ownerKey: `q:${it.questionNumber}`, path: `${groupPath}.items[${i}]`, groupPath, taskType: group.taskType, questionNumbers: [it.questionNumber], kind: 'option-single', optionLabels: labels, allowReuse: group.allowReuse }),
      );
      return;
    }
    case 'visual-labelling': {
      const isText = group.presentation === 'text-entry';
      const labels = !isText && group.options ? toLabelSet(group.options) : undefined;
      group.items.forEach((it, i) =>
        owners.push({ ownerKey: `q:${it.questionNumber}`, path: `${groupPath}.items[${i}]`, groupPath, taskType: group.taskType, questionNumbers: [it.questionNumber], kind: isText ? 'text-single' : 'option-single', optionLabels: labels, allowReuse: isText ? undefined : (group.allowReuse ?? false), wordLimitRule: isText ? group.wordLimitRule : undefined }),
      );
      return;
    }
    case 'short-answer':
      group.items.forEach((it, i) =>
        owners.push({ ownerKey: `q:${it.questionNumbers.join('-')}`, path: `${groupPath}.items[${i}]`, groupPath, taskType: group.taskType, questionNumbers: it.questionNumbers, kind: it.questionNumbers.length > 1 ? 'text-multi-slot' : 'text-single', wordLimitRule: group.wordLimitRule }),
      );
  }
}

export interface CompiledOwnerLocation {
  readonly partNumber: ListeningV2PartNumber;
  readonly taskGroupId: string;
  readonly interactionId: string;
}

export interface CompileGroupContext {
  readonly partId: string;
  readonly slot: ListeningV2PartNumber;
  readonly nextId: (prefix: string) => string;
  readonly rules: Readonly<Record<string, ListeningV2ScoringRule>>;
  readonly outGroups: Record<string, ListeningV2TaskGroup>;
  readonly outInteractions: Record<string, ListeningV2Interaction>;
  readonly outOptionSets: Record<string, ListeningV2OptionSet>;
  readonly outOwnerLocations?: Map<string, CompiledOwnerLocation>;
  readonly outQuestionLocations?: Map<number, CompiledOwnerLocation>;
}

interface GroupBuilder {
  readonly taskGroupId: string;
  readonly partId: string;
  readonly interactionIds: string[];
  readonly nextId: (prefix: string) => string;
  readonly createInteraction: (ownerKey: string, extra?: { prompt?: string; optionSetId?: string }) => string;
  readonly createOptionSet: (items: readonly ListeningV2ImportOptionItem[], title?: string) => string;
  readonly rewriteTemplate: (tmpl: string, optionSetId?: string) => string;
}

function compileCompletionTaskGroup(group: ListeningV2ImportGroup, b: GroupBuilder): ListeningV2TaskGroup | null {
  const { taskGroupId, partId, interactionIds, nextId, createInteraction, createOptionSet, rewriteTemplate } = b;
  switch (group.taskType) {
    case 'form-completion':
      return {
        taskGroupId, partId, taskType: 'form-completion', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}), formTitle: group.formTitle,
        ...(group.exampleRow ? { exampleRow: group.exampleRow } : {}),
        rows: group.rows.map((r) => ({ rowId: nextId('imp_row'), label: rewriteTemplate(r.label), template: rewriteTemplate(r.template) })), interactionIds,
      };
    case 'note-completion':
      return {
        taskGroupId, partId, taskType: 'note-completion', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}), notesTitle: group.notesTitle,
        blocks: group.blocks.map((bl) => ({ blockId: nextId('imp_blk'), kind: bl.kind, indent: bl.indent, template: rewriteTemplate(bl.template) })), interactionIds,
      };
    case 'table-completion':
      return {
        taskGroupId, partId, taskType: 'table-completion', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}), tableTitle: group.tableTitle,
        rows: group.rows.map((row) => row.map((cell) => ({ cellId: nextId('imp_cell'), role: cell.role, rowSpan: cell.rowSpan ?? 1, colSpan: cell.colSpan ?? 1, template: rewriteTemplate(cell.template) }))), interactionIds,
      };
    case 'sentence-completion':
      return {
        taskGroupId, partId, taskType: 'sentence-completion', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}),
        items: group.items.map((it) => {
          const interactionId = createInteraction(`q:${it.questionNumber}`);
          return { interactionId, template: it.template.replace(NUMBER_TOKEN_PATTERN, `{{${interactionId}}}`) };
        }), interactionIds,
      };
    case 'summary-completion-text':
      return {
        taskGroupId, partId, taskType: 'summary-completion-text', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}), summaryTitle: group.summaryTitle,
        paragraphs: group.paragraphs.map((p) => rewriteTemplate(p)), interactionIds,
      };
    case 'summary-completion-list': {
      const optionSetId = createOptionSet(group.options);
      return {
        taskGroupId, partId, taskType: 'summary-completion-list', instructions: group.instructions,
        summaryTitle: group.summaryTitle, paragraphs: group.paragraphs.map((p) => rewriteTemplate(p, optionSetId)),
        optionSetId, allowReuse: group.allowReuse, interactionIds,
      };
    }
    case 'flowchart-completion-text':
      return {
        taskGroupId, partId, taskType: 'flowchart-completion-text', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}), flowchartTitle: group.flowchartTitle,
        steps: group.steps.map((s) => ({ stepId: nextId('imp_step'), isContextOnly: s.isContextOnly, template: s.isContextOnly ? s.template : rewriteTemplate(s.template) })), interactionIds,
      };
    case 'flowchart-completion-list': {
      const optionSetId = createOptionSet(group.options);
      return {
        taskGroupId, partId, taskType: 'flowchart-completion-list', instructions: group.instructions,
        flowchartTitle: group.flowchartTitle,
        steps: group.steps.map((s) => ({ stepId: nextId('imp_step'), isContextOnly: s.isContextOnly, template: s.isContextOnly ? s.template : rewriteTemplate(s.template, optionSetId) })),
        optionSetId, allowReuse: group.allowReuse, interactionIds,
      };
    }
    default:
      return null;
  }
}

function compileChoiceVisualTaskGroup(group: ListeningV2ImportGroup, b: GroupBuilder): ListeningV2TaskGroup {
  const { taskGroupId, partId, interactionIds, createInteraction, createOptionSet } = b;
  switch (group.taskType) {
    case 'multiple-choice':
      return {
        taskGroupId, partId, taskType: 'multiple-choice', instructions: group.instructions,
        items: group.items.map((it) => {
          const optionSetId = createOptionSet(it.options);
          const interactionId = createInteraction(`q:${it.questionNumber}`, { prompt: it.prompt, optionSetId });
          return { interactionId, prompt: it.prompt, optionSetId };
        }), interactionIds,
      };
    case 'multiple-select': {
      const optionSetId = createOptionSet(group.options);
      const interactionId = createInteraction(`q:${group.questionNumbers.join('-')}`, { prompt: group.prompt, optionSetId });
      return {
        taskGroupId, partId, taskType: 'multiple-select', instructions: group.instructions,
        prompt: group.prompt, interactionId, optionSetId, selectionLimit: group.selectionLimit, interactionIds,
      };
    }
    case 'matching': {
      const optionSetId = createOptionSet(group.options, group.optionBankTitle);
      return {
        taskGroupId, partId, taskType: 'matching', instructions: group.instructions,
        layout: group.layout, allowReuse: group.allowReuse, optionSetId, optionBankTitle: group.optionBankTitle,
        items: group.items.map((it) => ({ interactionId: createInteraction(`q:${it.questionNumber}`, { prompt: it.prompt, optionSetId }), prompt: it.prompt })), interactionIds,
      };
    }
    case 'visual-labelling': {
      const isText = group.presentation === 'text-entry';
      const optionSetId = !isText && group.options ? createOptionSet(group.options) : undefined;
      return {
        taskGroupId, partId, taskType: 'visual-labelling', instructions: group.instructions,
        visualKind: group.visualKind, presentation: group.presentation, imageUrl: '', imageAlt: group.imageAlt,
        ...(isText && group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}),
        ...(!isText ? { allowReuse: group.allowReuse ?? false, optionSetId } : {}),
        items: group.items.map((it) => ({ interactionId: createInteraction(`q:${it.questionNumber}`, { prompt: it.label, optionSetId }), label: it.label })), interactionIds,
      };
    }
    case 'short-answer': {
      const compiledItems = group.items.map((it) => ({
        interactionId: createInteraction(`q:${it.questionNumbers.join('-')}`, { prompt: it.prompt }),
        prompt: it.prompt,
        slotCount: it.questionNumbers.length as 1 | 2 | 3,
      }));
      return {
        taskGroupId, partId, taskType: 'short-answer', instructions: group.instructions,
        ...(group.wordLimitRule ? { wordLimitRule: group.wordLimitRule } : {}),
        mode: compiledItems.some((it) => it.slotCount > 1) ? 'multi-slot' : 'single',
        items: compiledItems, interactionIds,
      };
    }
    default:
      throw new Error(`Unhandled group taskType: ${group.taskType}`);
  }
}

export function compileListeningV2ImportGroup(group: ListeningV2ImportGroup, ctx: CompileGroupContext): string {
  const { partId, slot, nextId, rules, outGroups, outInteractions, outOptionSets, outOwnerLocations, outQuestionLocations } = ctx;
  const taskGroupId = nextId(`imp_tg_p${slot}`);
  const interactionIds: string[] = [];

  const createInteraction = (ownerKey: string, extra?: { prompt?: string; optionSetId?: string }): string => {
    const interactionId = nextId(`imp_int_p${slot}`);
    interactionIds.push(interactionId);
    outInteractions[interactionId] = {
      interactionId, taskGroupId, partId,
      ...(extra?.prompt ? { prompt: extra.prompt } : {}),
      ...(extra?.optionSetId ? { optionSetId: extra.optionSetId } : {}),
      scoringRule: rules[ownerKey] ?? { acceptedAnswers: [] },
    };
    const loc: CompiledOwnerLocation = { partNumber: slot, taskGroupId, interactionId };
    outOwnerLocations?.set(ownerKey, loc);
    if (outQuestionLocations && ownerKey.startsWith('q:')) {
      for (const piece of ownerKey.slice(2).split('-')) {
        const q = Number(piece);
        if (Number.isInteger(q) && q >= 1) outQuestionLocations.set(q, loc);
      }
    }
    return interactionId;
  };
  const createOptionSet = (items: readonly ListeningV2ImportOptionItem[], title?: string): string => {
    const optionSetId = nextId(`imp_opt_p${slot}`);
    outOptionSets[optionSetId] = {
      optionSetId, ...(title ? { title } : {}),
      items: items.map((o) => ({ label: o.label.trim().toUpperCase(), text: o.text.trim() })),
    };
    return optionSetId;
  };
  const rewriteTemplate = (tmpl: string, optionSetId?: string): string =>
    tmpl.replace(NUMBER_TOKEN_PATTERN, (_m, qStr: string) =>
      `{{${createInteraction(`q:${qStr}`, optionSetId ? { optionSetId } : undefined)}}}`,
    );

  const builder: GroupBuilder = { taskGroupId, partId, interactionIds, nextId, createInteraction, createOptionSet, rewriteTemplate };
  outGroups[taskGroupId] = compileCompletionTaskGroup(group, builder) ?? compileChoiceVisualTaskGroup(group, builder);
  return taskGroupId;
}

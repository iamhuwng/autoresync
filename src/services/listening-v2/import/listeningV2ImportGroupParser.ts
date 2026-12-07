import type { ListeningV2WordLimitRule } from '../../../types/listeningV2Taxonomy';
import type {
  ListeningV2ImportGroup,
  ListeningV2ImportIssue,
  ListeningV2ImportOptionItem,
  ListeningV2ImportTableCell,
} from './listeningV2Import.types';
import {
  addImportError,
  claimQuestionNumber,
  extractTemplateQuestions,
  isPosInt,
  isRecord,
  parseOptions,
  parseWordLimit,
} from './listeningV2ImportParserHelpers';
import { normalizeStudentTemplateMarkup } from './listeningV2ImportTextHygiene';

interface GroupParseCtx {
  readonly raw: Record<string, unknown>;
  readonly path: string;
  readonly instructions: string;
  readonly owners: Map<number, string>;
  readonly partQuestions: number[];
  readonly errors: ListeningV2ImportIssue[];
}

function reqStr(ctx: GroupParseCtx, field: string): string {
  const v = typeof ctx.raw[field] === 'string' ? (ctx.raw[field] as string).trim() : '';
  if (!v) addImportError(ctx.errors, `${ctx.path}.${field}`, 'missing_field', `"${field}" is required.`);
  return v;
}

function reqBool(ctx: GroupParseCtx, field: string): boolean {
  if (typeof ctx.raw[field] !== 'boolean') {
    addImportError(ctx.errors, `${ctx.path}.${field}`, 'invalid_boolean', `"${field}" must be an explicit boolean.`);
    return false;
  }
  return ctx.raw[field] as boolean;
}

function readVisibleTemplateQuestions(template: string, path: string, errors: ListeningV2ImportIssue[]): number[] {
  const visible = extractTemplateQuestions(normalizeStudentTemplateMarkup(template), path, errors);
  const hidden = extractTemplateQuestions(template, path, []).filter((number) => !visible.includes(number));
  if (hidden.length > 0) {
    addImportError(errors, path, 'hidden_template_blank', 'Put each scored {{N}} blank in visible template text.');
  }
  return visible;
}

function claimTemplate(ctx: GroupParseCtx, tmpl: unknown, p: string, allowBlanks = true): string {
  if (typeof tmpl !== 'string') {
    addImportError(ctx.errors, p, 'invalid_template', 'Template must be a string.');
    return '';
  }
  const questions = readVisibleTemplateQuestions(tmpl, p, ctx.errors);
  if (!allowBlanks && questions.length > 0) {
    addImportError(ctx.errors, p, 'note_heading_has_blank', 'Use a bullet block for note lines with scored blanks.');
    return tmpl;
  }
  for (const q of questions) {
    claimQuestionNumber(q, p, ctx.owners, ctx.partQuestions, ctx.errors);
  }
  return tmpl;
}

function parseFormNoteTableGroup(ctx: GroupParseCtx, taskType: string): ListeningV2ImportGroup | null {
  const { raw, path, instructions, errors } = ctx;
  switch (taskType) {
    case 'form-completion': {
      const formTitle = reqStr(ctx, 'formTitle');
      const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
      let exampleRow: { label: string; value: string } | undefined;
      if (raw.exampleRow !== undefined && raw.exampleRow !== null) {
        if (!isRecord(raw.exampleRow) || typeof raw.exampleRow.label !== 'string' || typeof raw.exampleRow.value !== 'string') {
          addImportError(errors, `${path}.exampleRow`, 'invalid_example_row', 'exampleRow must have string label and value.');
        } else {
          if (extractTemplateQuestions(raw.exampleRow.value, `${path}.exampleRow.value`, errors).length > 0) {
            addImportError(errors, `${path}.exampleRow.value`, 'scored_example_row', 'exampleRow cannot contain scored {{Q}} tokens.');
          }
          exampleRow = { label: raw.exampleRow.label, value: raw.exampleRow.value };
        }
      }
      const rows = Array.isArray(raw.rows) && raw.rows.length > 0
        ? raw.rows.map((r, i) => {
            if (!isRecord(r) || typeof r.label !== 'string') {
              addImportError(errors, `${path}.rows[${i}]`, 'invalid_form_row', 'Form row requires string label and template.');
              return { label: '', template: '' };
            }
            const label = claimTemplate(ctx, r.label, `${path}.rows[${i}].label`);
            return { label, template: claimTemplate(ctx, r.template, `${path}.rows[${i}].template`) };
          })
        : (addImportError(errors, `${path}.rows`, 'empty_rows', 'Form completion requires at least one row.'), []);
      return { taskType, instructions, formTitle, rows, ...(wordLimitRule ? { wordLimitRule } : {}), ...(exampleRow ? { exampleRow } : {}) };
    }
    case 'note-completion': {
      const notesTitle = reqStr(ctx, 'notesTitle');
      const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
      const blocks = Array.isArray(raw.blocks) && raw.blocks.length > 0
        ? raw.blocks.map((b, i) => {
            const bp = `${path}.blocks[${i}]`;
            if (
              !isRecord(b)
              || (b.kind !== 'heading' && b.kind !== 'subheading' && b.kind !== 'bullet')
              || (b.indent !== 0 && b.indent !== 1 && b.indent !== 2)
            ) {
              addImportError(errors, bp, 'invalid_note_block', 'Note block requires kind (heading|subheading|bullet), indent (0|1|2), and template.');
              return { kind: 'bullet' as const, indent: 0 as const, template: '' };
            }
            return {
              kind: b.kind as 'heading' | 'subheading' | 'bullet',
              indent: b.indent as 0 | 1 | 2,
              template: claimTemplate(ctx, b.template, `${bp}.template`, b.kind === 'bullet'),
            };
          })
        : (addImportError(errors, `${path}.blocks`, 'empty_blocks', 'Note completion requires at least one block.'), []);
      return { taskType, instructions, notesTitle, blocks, ...(wordLimitRule ? { wordLimitRule } : {}) };
    }
    case 'table-completion': {
      const tableTitle = reqStr(ctx, 'tableTitle');
      const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
      const rows: ListeningV2ImportTableCell[][] = Array.isArray(raw.rows) && raw.rows.length > 0
        ? raw.rows.map((r, ri) => {
            if (!Array.isArray(r) || r.length === 0) {
              addImportError(errors, `${path}.rows[${ri}]`, 'empty_table_row', 'Table row must be a non-empty array of cells.');
              return [];
            }
            return r.map((c, ci) => {
              const cp = `${path}.rows[${ri}][${ci}]`;
              if (!isRecord(c) || (c.role !== 'header' && c.role !== 'body')) {
                addImportError(errors, cp, 'invalid_table_cell', 'Table cell requires role ("header"|"body") and template.');
                return { role: 'body' as const, rowSpan: 1, colSpan: 1, template: '' };
              }
              const rowSpan = c.rowSpan === undefined || c.rowSpan === null ? 1 : c.rowSpan;
              const colSpan = c.colSpan === undefined || c.colSpan === null ? 1 : c.colSpan;
              if (!isPosInt(rowSpan)) addImportError(errors, `${cp}.rowSpan`, 'invalid_table_span', 'rowSpan must be a positive integer.');
              if (!isPosInt(colSpan)) addImportError(errors, `${cp}.colSpan`, 'invalid_table_span', 'colSpan must be a positive integer.');
              return { role: c.role, rowSpan: isPosInt(rowSpan) ? rowSpan : 1, colSpan: isPosInt(colSpan) ? colSpan : 1, template: claimTemplate(ctx, c.template, `${cp}.template`) };
            });
          })
        : (addImportError(errors, `${path}.rows`, 'empty_rows', 'Table completion requires at least one row.'), []);
      return { taskType, instructions, tableTitle, rows, ...(wordLimitRule ? { wordLimitRule } : {}) };
    }
    default:
      return null;
  }
}

function parseSentenceSummaryFlowchartGroup(ctx: GroupParseCtx, taskType: string): ListeningV2ImportGroup | null {
  const { raw, path, instructions, owners, partQuestions, errors } = ctx;
  switch (taskType) {
    case 'sentence-completion': {
      const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
      const items = Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items.map((it, i) => {
            const ip = `${path}.items[${i}]`;
            if (!isRecord(it) || !isPosInt(it.questionNumber) || typeof it.template !== 'string') {
              addImportError(errors, ip, 'invalid_sentence_item', 'Sentence item requires positive integer questionNumber and template.');
              return { questionNumber: 0, template: '' };
            }
            const tokens = readVisibleTemplateQuestions(it.template, `${ip}.template`, errors);
            if (tokens.length !== 1 || tokens[0] !== it.questionNumber) {
              addImportError(errors, `${ip}.template`, 'sentence_token_mismatch', `Sentence template must contain exactly {{${it.questionNumber}}}.`);
            } else {
              claimQuestionNumber(it.questionNumber, ip, owners, partQuestions, errors);
            }
            return { questionNumber: it.questionNumber, template: it.template };
          })
        : (addImportError(errors, `${path}.items`, 'empty_items', 'Sentence completion requires at least one item.'), []);
      return { taskType, instructions, items, ...(wordLimitRule ? { wordLimitRule } : {}) };
    }
    case 'summary-completion-text':
    case 'summary-completion-list': {
      const summaryTitle = reqStr(ctx, 'summaryTitle');
      const paragraphs = Array.isArray(raw.paragraphs) && raw.paragraphs.length > 0
        ? raw.paragraphs.map((para, i) => claimTemplate(ctx, para, `${path}.paragraphs[${i}]`))
        : (addImportError(errors, `${path}.paragraphs`, 'empty_paragraphs', 'Summary requires at least one paragraph.'), []);
      if (taskType === 'summary-completion-text') {
        const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
        return { taskType, instructions, summaryTitle, paragraphs, ...(wordLimitRule ? { wordLimitRule } : {}) };
      }
      return { taskType, instructions, summaryTitle, paragraphs, options: parseOptions(raw.options, `${path}.options`, errors), allowReuse: reqBool(ctx, 'allowReuse') };
    }
    case 'flowchart-completion-text':
    case 'flowchart-completion-list': {
      const flowchartTitle = reqStr(ctx, 'flowchartTitle');
      const steps = Array.isArray(raw.steps) && raw.steps.length > 0
        ? raw.steps.map((s, i) => {
            const sp = `${path}.steps[${i}]`;
            if (!isRecord(s) || typeof s.isContextOnly !== 'boolean' || typeof s.template !== 'string') {
              addImportError(errors, sp, 'invalid_flowchart_step', 'Flowchart step requires explicit boolean isContextOnly and string template.');
              return { isContextOnly: true, template: '' };
            }
            const qs = readVisibleTemplateQuestions(s.template, `${sp}.template`, errors);
            if (s.isContextOnly && qs.length > 0) {
              addImportError(errors, `${sp}.template`, 'context_step_has_blank', 'Context-only flowchart step cannot contain {{Q}} tokens.');
            } else {
              for (const q of qs) claimQuestionNumber(q, `${sp}.template`, owners, partQuestions, errors);
            }
            return { isContextOnly: s.isContextOnly, template: s.template };
          })
        : (addImportError(errors, `${path}.steps`, 'empty_steps', 'Flowchart requires at least one step.'), []);
      if (taskType === 'flowchart-completion-text') {
        const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
        return { taskType, instructions, flowchartTitle, steps, ...(wordLimitRule ? { wordLimitRule } : {}) };
      }
      return { taskType, instructions, flowchartTitle, steps, options: parseOptions(raw.options, `${path}.options`, errors), allowReuse: reqBool(ctx, 'allowReuse') };
    }
    default:
      return null;
  }
}

function parseChoiceMatchingVisualGroup(ctx: GroupParseCtx, taskType: string): ListeningV2ImportGroup | null {
  const { raw, path, instructions, owners, partQuestions, errors } = ctx;
  switch (taskType) {
    case 'multiple-choice': {
      const items = Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items.map((it, i) => {
            const ip = `${path}.items[${i}]`;
            if (!isRecord(it) || !isPosInt(it.questionNumber) || typeof it.prompt !== 'string' || !it.prompt.trim()) {
              addImportError(errors, ip, 'invalid_mc_item', 'Multiple-choice item requires questionNumber, non-empty prompt, and options.');
              return { questionNumber: 0, prompt: '', options: [] };
            }
            claimQuestionNumber(it.questionNumber, ip, owners, partQuestions, errors);
            return { questionNumber: it.questionNumber, prompt: it.prompt.trim(), options: parseOptions(it.options, `${ip}.options`, errors) };
          })
        : (addImportError(errors, `${path}.items`, 'empty_items', 'Multiple-choice group requires at least one item.'), []);
      return { taskType, instructions, items };
    }
    case 'multiple-select': {
      const selectionLimit = raw.selectionLimit === 2 || raw.selectionLimit === 3 ? raw.selectionLimit : null;
      if (!selectionLimit) addImportError(errors, `${path}.selectionLimit`, 'invalid_selection_limit', 'selectionLimit must be 2 or 3.');
      const prompt = reqStr(ctx, 'prompt');
      const options = parseOptions(raw.options, `${path}.options`, errors);
      const qNums = Array.isArray(raw.questionNumbers) && raw.questionNumbers.every(isPosInt) ? (raw.questionNumbers as number[]) : [];
      if (!selectionLimit || qNums.length !== selectionLimit) {
        addImportError(errors, `${path}.questionNumbers`, 'selection_limit_mismatch', 'questionNumbers length must equal selectionLimit (2 or 3).');
      } else {
        for (let i = 1; i < qNums.length; i += 1) {
          if (qNums[i]! !== qNums[i - 1]! + 1) {
            addImportError(errors, `${path}.questionNumbers`, 'non_contiguous_multislot', 'multiple-select questionNumbers must be strictly consecutive.');
          }
        }
        for (const q of qNums) claimQuestionNumber(q, `${path}.questionNumbers`, owners, partQuestions, errors);
      }
      if (selectionLimit && options.length < selectionLimit) {
        addImportError(errors, `${path}.options`, 'insufficient_options', `multiple-select requires at least ${selectionLimit} options.`);
      }
      return {
        taskType, instructions, prompt, options, selectionLimit: selectionLimit ?? 2,
        questionNumbers: (qNums.length === 3 ? [qNums[0]!, qNums[1]!, qNums[2]!] : [qNums[0] ?? 1, qNums[1] ?? 2]) as [number, number] | [number, number, number],
      };
    }
    case 'matching': {
      const layout = raw.layout === 'drag-bank' || raw.layout === 'radio-matrix' ? raw.layout : null;
      if (!layout) addImportError(errors, `${path}.layout`, 'invalid_matching_layout', 'Matching layout must be "drag-bank" or "radio-matrix".');
      const allowReuse = reqBool(ctx, 'allowReuse');
      const optionBankTitle = reqStr(ctx, 'optionBankTitle');
      const options = parseOptions(raw.options, `${path}.options`, errors);
      const items = Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items.map((it, i) => {
            const ip = `${path}.items[${i}]`;
            if (!isRecord(it) || !isPosInt(it.questionNumber) || typeof it.prompt !== 'string' || !it.prompt.trim()) {
              addImportError(errors, ip, 'invalid_matching_item', 'Matching item requires questionNumber and non-empty prompt.');
              return { questionNumber: 0, prompt: '' };
            }
            claimQuestionNumber(it.questionNumber, ip, owners, partQuestions, errors);
            return { questionNumber: it.questionNumber, prompt: it.prompt.trim() };
          })
        : (addImportError(errors, `${path}.items`, 'empty_items', 'Matching group requires at least one item.'), []);
      return { taskType, instructions, layout: layout ?? 'drag-bank', allowReuse, optionBankTitle, options, items };
    }
    case 'visual-labelling': {
      const visualKind = raw.visualKind === 'map' || raw.visualKind === 'plan' || raw.visualKind === 'diagram' ? raw.visualKind : null;
      const presentation = raw.presentation === 'split-matrix' || raw.presentation === 'hotspot-drag' || raw.presentation === 'text-entry' ? raw.presentation : null;
      if (!visualKind) addImportError(errors, `${path}.visualKind`, 'invalid_visual_kind', 'visualKind must be "map", "plan", or "diagram".');
      if (!presentation) addImportError(errors, `${path}.presentation`, 'invalid_presentation', 'presentation must be "split-matrix", "hotspot-drag", or "text-entry".');
      const imageAlt = reqStr(ctx, 'imageAlt');
      let wordLimitRule: ListeningV2WordLimitRule | undefined;
      let options: ListeningV2ImportOptionItem[] | undefined;
      let allowReuse: boolean | undefined;
      if (presentation === 'text-entry') {
        wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
        const hasOptions = raw.options !== undefined && raw.options !== null && !(Array.isArray(raw.options) && raw.options.length === 0);
        if (hasOptions) addImportError(errors, `${path}.options`, 'unexpected_options', 'visual-labelling (text-entry) must not define options.');
      } else if (presentation) {
        if (raw.wordLimitRule !== undefined && raw.wordLimitRule !== null && raw.wordLimitRule !== '') addImportError(errors, `${path}.wordLimitRule`, 'unexpected_word_limit', `visual-labelling (${presentation}) must not define wordLimitRule.`);
        options = parseOptions(raw.options, `${path}.options`, errors);
        allowReuse = raw.allowReuse === undefined || raw.allowReuse === null ? false : reqBool(ctx, 'allowReuse');
      }
      const items = Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items.map((it, i) => {
            const ip = `${path}.items[${i}]`;
            if (!isRecord(it) || !isPosInt(it.questionNumber) || typeof it.label !== 'string' || !it.label.trim()) {
              addImportError(errors, ip, 'invalid_visual_item', 'Visual labelling item requires questionNumber and non-empty label.');
              return { questionNumber: 0, label: '' };
            }
            claimQuestionNumber(it.questionNumber, ip, owners, partQuestions, errors);
            return { questionNumber: it.questionNumber, label: it.label.trim() };
          })
        : (addImportError(errors, `${path}.items`, 'empty_items', 'Visual labelling requires at least one item.'), []);
      return {
        taskType, instructions, visualKind: visualKind ?? 'map', presentation: presentation ?? 'split-matrix', imageAlt, items,
        ...(wordLimitRule ? { wordLimitRule } : {}), ...(options ? { options } : {}), ...(allowReuse !== undefined ? { allowReuse } : {}),
      };
    }
    case 'short-answer': {
      const wordLimitRule = parseWordLimit(raw.wordLimitRule, `${path}.wordLimitRule`, errors);
      const items = Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items.map((it, i) => {
            const ip = `${path}.items[${i}]`;
            const qNums = isRecord(it) && Array.isArray(it.questionNumbers) && it.questionNumbers.every(isPosInt) ? (it.questionNumbers as number[]) : [];
            if (!isRecord(it) || typeof it.prompt !== 'string' || !it.prompt.trim() || qNums.length < 1 || qNums.length > 3) {
              addImportError(errors, ip, 'invalid_short_answer_item', 'Short-answer item requires 1..3 questionNumbers and non-empty prompt.');
              return { questionNumbers: [0], prompt: '' };
            }
            for (let k = 1; k < qNums.length; k += 1) {
              if (qNums[k]! !== qNums[k - 1]! + 1) {
                addImportError(errors, `${ip}.questionNumbers`, 'non_contiguous_multislot', 'Short-answer questionNumbers must be strictly consecutive.');
              }
            }
            for (const q of qNums) claimQuestionNumber(q, ip, owners, partQuestions, errors);
            return { questionNumbers: qNums, prompt: it.prompt.trim() };
          })
        : (addImportError(errors, `${path}.items`, 'empty_items', 'Short-answer group requires at least one item.'), []);
      return { taskType, instructions, items, ...(wordLimitRule ? { wordLimitRule } : {}) };
    }
    default:
      return null;
  }
}

export function parseListeningV2ImportGroup(
  raw: unknown,
  path: string,
  owners: Map<number, string>,
  partQuestions: number[],
  errors: ListeningV2ImportIssue[],
): ListeningV2ImportGroup | null {
  if (!isRecord(raw)) {
    addImportError(errors, path, 'invalid_group', 'Task group must be an object.');
    return null;
  }
  const taskType = raw.taskType;
  if (typeof taskType !== 'string') {
    addImportError(errors, `${path}.taskType`, 'missing_task_type', 'Task group must specify taskType.');
    return null;
  }
  const instructions = typeof raw.instructions === 'string' ? raw.instructions.trim() : '';
  if (!instructions) addImportError(errors, `${path}.instructions`, 'missing_instructions', 'Task group instructions are required.');

  const startCount = partQuestions.length;
  const ctx: GroupParseCtx = { raw, path, instructions, owners, partQuestions, errors };
  const parsed =
    parseFormNoteTableGroup(ctx, taskType)
    ?? parseSentenceSummaryFlowchartGroup(ctx, taskType)
    ?? parseChoiceMatchingVisualGroup(ctx, taskType);
  if (!parsed) {
    addImportError(errors, `${path}.taskType`, 'unknown_task_type', `Unsupported taskType "${taskType}".`);
    return null;
  }
  if (partQuestions.length === startCount) {
    addImportError(errors, path, 'empty_group_questions', 'Task group must own at least one scored question number.');
  }
  return parsed;
}

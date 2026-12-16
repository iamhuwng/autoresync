import { isRecord, parseTolerantJsonObject } from './listeningV2ImportParserHelpers';

export interface ListeningV2AutoHealResult {
  readonly healedJson: string;
  readonly repairs: readonly string[];
}

const BLANK_RE = /\{\{\s*(?:[Qq]\s*)?[1-9]\d*\s*\}\}/;

function normalizeKind(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const key = value.trim().toLowerCase();
  if (['heading', 'title', 'header', 'main-heading'].includes(key)) return 'heading';
  if (['subheading', 'sub-heading', 'sub_heading', 'subtitle', 'section', 'section-heading'].includes(key)) return 'subheading';
  if (['bullet', 'item', 'point', 'note', 'line', 'text', 'sub-bullet', 'sub_bullet', 'subbullet'].includes(key)) return 'bullet';
  return undefined;
}

export function tryAutoHealListeningV2RawJson(rawText: string): ListeningV2AutoHealResult | null {
  const errors: never[] = [];
  const parsed = parseTolerantJsonObject(rawText, errors);
  if (!parsed || !Array.isArray(parsed.parts)) return null;
  const obj = JSON.parse(JSON.stringify(parsed)) as Record<string, unknown>;
  const repairs: string[] = [];
  const parts = obj.parts as unknown[];
  parts.forEach((part) => {
    if (!isRecord(part) || !Array.isArray(part.groups)) return;
    (part.groups as unknown[]).forEach((group) => {
      if (!isRecord(group) || typeof group.taskType !== 'string') return;
      if (group.taskType === 'note-completion' && Array.isArray(group.blocks)) {
        (group.blocks as unknown[]).forEach((block) => {
          if (!isRecord(block)) return;
          const kind = normalizeKind(block.kind);
          if (kind && kind !== block.kind) { block.kind = kind; repairs.push('Normalized note block kind.'); }
          if (block.indent === undefined) { block.indent = 0; repairs.push('Added missing note block indent.'); }
          else if (typeof block.indent === 'string' && /^\s*[0-9]+\s*$/.test(block.indent)) {
            const value = Math.min(2, Math.max(0, Number.parseInt(block.indent, 10)));
            block.indent = value; repairs.push('Normalized note block indent.');
          } else if (typeof block.indent === 'number' && Number.isInteger(block.indent) && (block.indent < 0 || block.indent > 2)) {
            block.indent = Math.min(2, Math.max(0, block.indent)); repairs.push('Clamped note block indent.');
          }
          if (typeof block.template !== 'string' && (typeof block.text === 'string' || typeof block.content === 'string')) {
            block.template = typeof block.text === 'string' ? block.text : block.content;
            repairs.push('Copied note block text into template.');
          }
          if ((block.kind === 'heading' || block.kind === 'subheading') && typeof block.template === 'string' && BLANK_RE.test(block.template)) {
            block.kind = 'bullet'; repairs.push('Promoted a note heading containing a scored blank to bullet.');
          }
        });
      } else if (group.taskType === 'table-completion' && Array.isArray(group.rows)) {
        (group.rows as unknown[]).forEach((row, rowIdx) => {
          if (!Array.isArray(row)) return;
          const hasHeader = row.some((cell) => isRecord(cell) && typeof cell.role === 'string' && cell.role.trim().toLowerCase() === 'header');
          row.forEach((cell) => {
            if (!isRecord(cell)) return;
            if (cell.role === undefined) { cell.role = rowIdx === 0 && hasHeader ? 'header' : 'body'; repairs.push('Added missing table cell role.'); }
            else if (typeof cell.role === 'string' && (cell.role.trim().toLowerCase() === 'header' || cell.role.trim().toLowerCase() === 'body')) { const role = cell.role.trim().toLowerCase(); if (role !== cell.role) { cell.role = role; repairs.push('Normalized table cell role.'); } }
            if (typeof cell.template !== 'string' && typeof cell.text === 'string') { cell.template = cell.text; repairs.push('Copied table cell text into template.'); }
          });
        });
      } else if ((group.taskType === 'flowchart-completion-text' || group.taskType === 'flowchart-completion-list') && Array.isArray(group.steps)) {
        (group.steps as unknown[]).forEach((step) => { if (isRecord(step) && step.isContextOnly === undefined && typeof step.template === 'string') { step.isContextOnly = !BLANK_RE.test(step.template); repairs.push('Inferred flowchart context status.'); } });
      } else if (group.taskType === 'form-completion' && Array.isArray(group.rows)) {
        (group.rows as unknown[]).forEach((row) => { if (isRecord(row) && typeof row.template !== 'string' && (typeof row.value === 'string' || typeof row.text === 'string')) { row.template = typeof row.value === 'string' ? row.value : row.text; repairs.push('Copied form row value into template.'); } });
      }
    });
  });
  return repairs.length === 0 ? null : { healedJson: JSON.stringify(obj), repairs };
}

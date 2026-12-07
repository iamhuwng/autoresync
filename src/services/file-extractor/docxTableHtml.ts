function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCharCode(Number(dec)));
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?(?:p|div|li|h[1-6])[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DocxStructuredTextOptions {
  readonly preserveInlineFormatting?: boolean;
}

const DOCX_INLINE_MARKS = new Map([
  ['b', 'strong'], ['strong', 'strong'], ['em', 'em'], ['i', 'em'],
  ['u', 'u'], ['s', 's'], ['del', 's'],
]);

function readFormattedDocxText(node: Node): string {
  if (node.nodeType === 3) {
    return (node.textContent ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  if (node.nodeType !== 1) return '';
  const tag = (node as Element).tagName.toLowerCase();
  if (tag === 'br') return ' ';
  if (tag === 'script' || tag === 'style') return '';
  const text = Array.from(node.childNodes, readFormattedDocxText).join('');
  if (tag === 'p') return text + ' ';
  const mark = DOCX_INLINE_MARKS.get(tag);
  return mark && text.trim() ? `<${mark}>${text}</${mark}>` : text;
}

function readBlockText(node: Node, preserveInlineFormatting: boolean): string {
  const text = preserveInlineFormatting ? readFormattedDocxText(node) : node.textContent ?? '';
  return text.replace(/\s+/g, ' ').trim();
}

function serializeHtmlTableToMarkdown(table: Element, preserveInlineFormatting: boolean): string {
  const trList: Element[] = [];
  for (const child of Array.from(table.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'tr') trList.push(child);
    else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      for (const row of Array.from(child.children)) {
        if (row.tagName.toLowerCase() === 'tr') trList.push(row);
      }
    }
  }
  if (trList.length === 0) return '';

  // Track occupied grid slots for rowspan/colspan so following cells stay column-aligned
  const grid: string[][] = [];
  const occupied: boolean[][] = [];
  let maxCols = 0;

  trList.forEach((tr, rIdx) => {
    if (!grid[rIdx]) grid[rIdx] = [];
    if (!occupied[rIdx]) occupied[rIdx] = [];
    let cIdx = 0;
    const cells = Array.from(tr.children).filter((el) => {
      const t = el.tagName.toLowerCase();
      return t === 'td' || t === 'th';
    });
    for (const cell of cells) {
      while (occupied[rIdx]![cIdx]) cIdx += 1;
      const rowSpan = Math.max(1, Number.parseInt(cell.getAttribute('rowspan') || '1', 10) || 1);
      const colSpan = Math.max(1, Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1);
      const cellText = readBlockText(cell, preserveInlineFormatting).replace(/\|/g, '\\|');
      for (let dr = 0; dr < rowSpan; dr += 1) {
        const rr = rIdx + dr;
        if (!grid[rr]) grid[rr] = [];
        if (!occupied[rr]) occupied[rr] = [];
        for (let dc = 0; dc < colSpan; dc += 1) {
          occupied[rr]![cIdx + dc] = true;
          grid[rr]![cIdx + dc] = dr === 0 && dc === 0 ? cellText : '';
        }
      }
      cIdx += colSpan;
      if (cIdx > maxCols) maxCols = cIdx;
    }
  });

  if (grid.length === 0 || maxCols === 0) return '';
  const padRow = (r: string[]) => Array.from({ length: maxCols }, (_, i) => r[i] ?? '');
  const header = padRow(grid[0]!);
  const sep = Array.from({ length: maxCols }, () => '---');
  return [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...grid.slice(1).map((r) => `| ${padRow(r).join(' | ')} |`),
  ].join('\n');
}

export function convertDocxHtmlToStructuredText(html: string, options?: DocxStructuredTextOptions): string {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const preserveInlineFormatting = options?.preserveInlineFormatting === true;
    const blocks: string[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        const txt = readBlockText(node, preserveInlineFormatting);
        if (txt) blocks.push(txt);
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === 'table') {
        const md = serializeHtmlTableToMarkdown(el, preserveInlineFormatting);
        if (md) blocks.push(md);
        return;
      }
      if (tag === 'li') {
        const txt = readBlockText(el, preserveInlineFormatting);
        if (txt) blocks.push(`- ${txt}`);
        return;
      }
      if (tag === 'p' || /^h[1-6]$/.test(tag)) {
        const txt = readBlockText(el, preserveInlineFormatting);
        if (txt) blocks.push(txt);
        return;
      }
      for (const child of Array.from(el.childNodes)) walk(child);
    };
    walk(doc.body);
    return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // Fallback for non-DOM environments
  const tablePlaceholders: string[] = [];
  const withPlaceholders = html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_full, inner: string) => {
    const rowMatches = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    const rows: string[][] = [];
    for (const rowMatch of rowMatches) {
      const cells = [...rowMatch[1]!.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)].map((cm) =>
        stripTagsToText(cm[1]!).replace(/\|/g, '\\|'),
      );
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length === 0) return '\n';
    const colCount = Math.max(...rows.map((r) => r.length));
    const padRow = (r: string[]) => [...r, ...Array.from({ length: Math.max(0, colCount - r.length) }, () => '')];
    const lines = [
      `| ${padRow(rows[0]!).join(' | ')} |`,
      `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
      ...rows.slice(1).map((r) => `| ${padRow(r).join(' | ')} |`),
    ];
    const token = `__DOCX_PIPE_TABLE_${tablePlaceholders.length}__`;
    tablePlaceholders.push(lines.join('\n'));
    return `\n\n${token}\n\n`;
  });
  let plain = decodeHtmlEntities(
    withPlaceholders.replace(/<br\s*\/?>/gi, '\n').replace(/<li\b[^>]*>/gi, '- ').replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]+>/g, ''),
  ).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  tablePlaceholders.forEach((tableMd, idx) => { plain = plain.replace(`__DOCX_PIPE_TABLE_${idx}__`, tableMd); });
  return plain;
}

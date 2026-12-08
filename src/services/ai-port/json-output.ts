export type JsonParseOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly truncatedJson: boolean; readonly reason: string };

/**
 * Extract a JSON or unlabelled Markdown fence, including one after leading prose.
 * An unfinished fence keeps its contents available for truncation detection.
 */
export function stripCodeFences(rawText: string): string {
  const openingFence = /(?<!`)```(?:json)?[ \t]*\r?\n/iu.exec(rawText);
  if (!openingFence) return rawText.trim();

  const inner = rawText.slice(openingFence.index + openingFence[0].length);
  const closingFence = /^[ \t]*```[ \t]*\r?$/mu.exec(inner);
  return (closingFence ? inner.slice(0, closingFence.index) : inner).trim();
}

interface StructuralScanResult {
  readonly endIndex: number;
  readonly truncated: boolean;
}

/**
 * Lightweight single-pass JSON structural scanner starting at the first outer `{` or `[`.
 * Never closes brackets or repairs JSON. Detects unclosed string, brace, or bracket
 * structurally without relying on engine-specific JSON.parse error messages.
 */
function scanOuterJsonStructure(text: string, startIndex: number): StructuralScanResult {
  const stack: Array<'{' | '['> = [];
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      continue;
    }
    if (ch === '}' || ch === ']') {
      const top = stack[stack.length - 1];
      const matches = (ch === '}' && top === '{') || (ch === ']' && top === '[');
      if (!matches) {
        // Structural delimiter mismatch — malformed syntax, not simple truncation.
        return { endIndex: i, truncated: false };
      }
      stack.pop();
      if (stack.length === 0) {
        return { endIndex: i, truncated: false };
      }
    }
  }

  // Reached end of text with an unclosed string, brace, or bracket.
  return {
    endIndex: text.length - 1,
    truncated: inString || stack.length > 0,
  };
}

/**
 * Parse JSON output from `/ai/run` in JSON mode:
 * - strips code fences
 * - trims to the outer JSON value
 * - parses strictly with JSON.parse (NEVER repairs or closes brackets)
 * - reports structural truncation (`truncatedJson: true`) when unclosed string/brace/bracket is detected
 */
export function parseStrictJsonOutput(rawText: string): JsonParseOutcome {
  const unfenced = stripCodeFences(rawText);
  if (!unfenced) {
    return { ok: false, truncatedJson: false, reason: 'Empty JSON response' };
  }

  try {
    return { ok: true, value: JSON.parse(unfenced) };
  } catch {
    // The provider may have surrounded the JSON with prose.
  }

  if (unfenced.startsWith('"') && !/^"(?:\\[\s\S]|[^"\\])*"/u.test(unfenced)) {
    return { ok: false, truncatedJson: true, reason: 'Truncated JSON output (unclosed string)' };
  }

  const openers = /[[{]/gu;
  let numericReference: JsonParseOutcome | undefined;
  let outerArray: JsonParseOutcome | undefined;
  for (let opener = openers.exec(unfenced); opener; opener = openers.exec(unfenced)) {
    const scan = scanOuterJsonStructure(unfenced, opener.index);
    if (scan.truncated) {
      return {
        ok: false,
        truncatedJson: true,
        reason: 'Truncated JSON output (unclosed string, brace, or bracket)',
      };
    }

    const candidate = unfenced.slice(opener.index, scan.endIndex + 1);
    try {
      const value: unknown = JSON.parse(candidate);
      const parsed: JsonParseOutcome = { ok: true, value };
      if (!Array.isArray(value)) return parsed;

      // A prose citation can look like an array. Scan for a later payload before accepting it.
      if (/^\[\s*\d+\s*\]$/u.test(candidate)) numericReference ??= parsed;
      else outerArray ??= parsed;
    } catch {
      if (!outerArray) return { ok: false, truncatedJson: false, reason: 'Malformed JSON output' };
    }
    openers.lastIndex = scan.endIndex + 1;
  }

  return outerArray ?? numericReference ?? {
    ok: false,
    truncatedJson: false,
    reason: 'No outer JSON value found',
  };
}

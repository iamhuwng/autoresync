export interface TagChipStyle {
  background: string;
  border: string;
  text: string;
}

const FALLBACK = '#64748b';

function parseHexColor(input: string): [number, number, number] | null {
  const value = input.trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (!match) return null;
  const hex = match[1].length === 3
    ? match[1].split('').map((part) => part + part).join('')
    : match[1];
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

export function normalizeTagAccentColor(color?: string | null): string {
  return parseHexColor(color ?? '') ? color!.trim() : FALLBACK;
}

export function resolveTagChipStyle(color?: string | null, active = false): TagChipStyle {
  const accent = normalizeTagAccentColor(color);
  const rgb = parseHexColor(accent)!;
  const rgba = (alpha: number) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  return active
    ? { background: accent, border: accent, text: '#ffffff' }
    : { background: rgba(0.08), border: rgba(0.2), text: accent };
}

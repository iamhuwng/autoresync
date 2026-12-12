/**
 * Student Workspace Design System Tokens — PRD 0064 (Phase 0 / Task 0.6)
 *
 * Scoped strictly to `.student-view-root` (never `:root`, Teacher, Admin,
 * or protected test/book runtimes).
 *
 * Foundations and additive warm accents follow:
 * - documentation/design/student-experience-design-system.md (Q163, Q173)
 * - documentation/tasks/PRD0064/technical-requirements-and-readiness-audit.md (§5.1)
 */

export const STUDENT_VIEW_ROOT_SELECTOR = '.student-view-root' as const;

/**
 * Single canonical responsive breakpoint for the student workspace (SH-9, Q187).
 * - `< 768px`: phone layout
 * - `>= 768px`: desktop layout
 */
export const STUDENT_MOBILE_BREAKPOINT_PX = 768 as const;

/** CSS media query matching phone viewports strictly below 768px. */
export const STUDENT_MOBILE_MEDIA_QUERY = '(max-width: 767.98px)' as const;

/** Pure helper for `< 768` phone vs `>= 768` desktop classification. */
export function isStudentMobileViewport(widthPx: number): boolean {
  return widthPx < STUDENT_MOBILE_BREAKPOINT_PX;
}

/**
 * Protected foundation tokens from Warm Ambient Editorial Minimalism.
 * Note: `inkSecondary` (#756F64) passes WCAG AA (>= 4.5:1) on `surface` (#FFFDF7)
 * at ~4.85:1, while falling marginally below 4.5:1 (~4.45:1) directly on `paper`
 * (#F6F2E9). Use `inkSecondaryOnPaper` (#656056) for normal-sized secondary copy
 * placed directly on `paper` or `sage` surfaces.
 */
export const STUDENT_FOUNDATION_TOKENS = {
  paper: '#F6F2E9',
  surface: '#FFFDF7',
  sage: '#DCE5D5',
  accent: '#4C6547',
  accentInkOnAccent: '#FFFDF7',
  ink: '#333C32',
  inkHeading: '#3F523A',
  inkSecondary: '#756F64',
  inkSecondaryOnPaper: '#656056',
  borderQuiet: '#E1DBCF',
  borderControl: '#858074',
  lavender: '#C5BFD8',
  lavenderWash: '#EAE6F3',
  lavenderInk: '#4A3F5C',
  errorSurface: '#E9D3C7',
  errorInk: '#6E3524',
  errorBorder: '#A46450',
} as const;

export interface StudentWarmAccentScale {
  /** Approved student-scoped additive warm accent swatch (Q163, Q173). */
  readonly base: `#${string}`;
  /** Soft tinted surface wash derived from the accent. */
  readonly wash: `#${string}`;
  /** High-contrast ink passing WCAG AA (>= 4.5:1) on `base`, `wash`, `paper`, and `surface`. */
  readonly ink: `#${string}`;
  /** Interactive/control border passing WCAG AA non-text contrast (>= 3.0:1) on `paper` and `surface`. */
  readonly border: `#${string}`;
}

/**
 * Approved student-scoped additive warm accents (Q163, Q173) with contrast-verified
 * ink, wash, and control-border pairings.
 */
export const STUDENT_WARM_ACCENT_TOKENS = {
  apricot: {
    base: '#DFC2AD',
    wash: '#F3E7DD',
    ink: '#5A3620',
    border: '#9A6C4F',
  },
  dustyRose: {
    base: '#CFADA8',
    wash: '#F0E3E1',
    ink: '#5E2E29',
    border: '#96625B',
  },
  honey: {
    base: '#DAC69D',
    wash: '#F3ECDC',
    ink: '#533F16',
    border: '#8E7440',
  },
  rosewood: {
    base: '#AC8270',
    wash: '#EFE3DC',
    ink: '#2B160F',
    border: '#895E4C',
  },
} as const satisfies Record<string, StudentWarmAccentScale>;

/**
 * Semantic status surface/ink/border pairings (always paired with text/icon cues;
 * never color-only per RP-9 / HW-6).
 */
export const STUDENT_STATUS_TOKENS = {
  graded: {
    surface: STUDENT_FOUNDATION_TOKENS.sage,
    ink: '#354931',
    border: '#6C8464',
  },
  pending: {
    surface: '#ECE8DE',
    ink: '#555046',
    border: '#847E71',
  },
  urgent: {
    surface: STUDENT_FOUNDATION_TOKENS.errorSurface,
    ink: STUDENT_FOUNDATION_TOKENS.errorInk,
    border: STUDENT_FOUNDATION_TOKENS.errorBorder,
  },
  locked: {
    surface: STUDENT_FOUNDATION_TOKENS.lavenderWash,
    ink: STUDENT_FOUNDATION_TOKENS.lavenderInk,
    border: '#7A6F8E',
  },
} as const;

/**
 * Typography stacks preserving editorial serif headings and readable sans-serif
 * UI copy with full Vietnamese diacritic glyph coverage.
 */
export const STUDENT_TYPOGRAPHY_TOKENS = {
  fontDisplay: "'Noto Serif', 'Times New Roman', Georgia, serif",
  fontBody: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  fontMono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
} as const;

/**
 * Scoped CSS custom property map emitted exclusively inside `.student-view-root`.
 */
export const STUDENT_CSS_VARIABLES: Readonly<Record<`--student-${string}`, string>> = {
  '--student-paper': STUDENT_FOUNDATION_TOKENS.paper,
  '--student-surface': STUDENT_FOUNDATION_TOKENS.surface,
  '--student-sage': STUDENT_FOUNDATION_TOKENS.sage,
  '--student-accent': STUDENT_FOUNDATION_TOKENS.accent,
  '--student-accent-ink': STUDENT_FOUNDATION_TOKENS.accentInkOnAccent,
  '--student-ink': STUDENT_FOUNDATION_TOKENS.ink,
  '--student-ink-heading': STUDENT_FOUNDATION_TOKENS.inkHeading,
  '--student-ink-secondary': STUDENT_FOUNDATION_TOKENS.inkSecondary,
  '--student-ink-secondary-paper': STUDENT_FOUNDATION_TOKENS.inkSecondaryOnPaper,
  '--student-border-quiet': STUDENT_FOUNDATION_TOKENS.borderQuiet,
  '--student-border-control': STUDENT_FOUNDATION_TOKENS.borderControl,
  '--student-lavender': STUDENT_FOUNDATION_TOKENS.lavender,
  '--student-lavender-wash': STUDENT_FOUNDATION_TOKENS.lavenderWash,
  '--student-lavender-ink': STUDENT_FOUNDATION_TOKENS.lavenderInk,
  '--student-error-surface': STUDENT_FOUNDATION_TOKENS.errorSurface,
  '--student-error-ink': STUDENT_FOUNDATION_TOKENS.errorInk,
  '--student-error-border': STUDENT_FOUNDATION_TOKENS.errorBorder,

  '--student-apricot': STUDENT_WARM_ACCENT_TOKENS.apricot.base,
  '--student-apricot-wash': STUDENT_WARM_ACCENT_TOKENS.apricot.wash,
  '--student-apricot-ink': STUDENT_WARM_ACCENT_TOKENS.apricot.ink,
  '--student-apricot-border': STUDENT_WARM_ACCENT_TOKENS.apricot.border,

  '--student-dusty-rose': STUDENT_WARM_ACCENT_TOKENS.dustyRose.base,
  '--student-dusty-rose-wash': STUDENT_WARM_ACCENT_TOKENS.dustyRose.wash,
  '--student-dusty-rose-ink': STUDENT_WARM_ACCENT_TOKENS.dustyRose.ink,
  '--student-dusty-rose-border': STUDENT_WARM_ACCENT_TOKENS.dustyRose.border,

  '--student-honey': STUDENT_WARM_ACCENT_TOKENS.honey.base,
  '--student-honey-wash': STUDENT_WARM_ACCENT_TOKENS.honey.wash,
  '--student-honey-ink': STUDENT_WARM_ACCENT_TOKENS.honey.ink,
  '--student-honey-border': STUDENT_WARM_ACCENT_TOKENS.honey.border,

  '--student-rosewood': STUDENT_WARM_ACCENT_TOKENS.rosewood.base,
  '--student-rosewood-wash': STUDENT_WARM_ACCENT_TOKENS.rosewood.wash,
  '--student-rosewood-ink': STUDENT_WARM_ACCENT_TOKENS.rosewood.ink,
  '--student-rosewood-border': STUDENT_WARM_ACCENT_TOKENS.rosewood.border,

  '--student-status-graded-surface': STUDENT_STATUS_TOKENS.graded.surface,
  '--student-status-graded-ink': STUDENT_STATUS_TOKENS.graded.ink,
  '--student-status-graded-border': STUDENT_STATUS_TOKENS.graded.border,
  '--student-status-pending-surface': STUDENT_STATUS_TOKENS.pending.surface,
  '--student-status-pending-ink': STUDENT_STATUS_TOKENS.pending.ink,
  '--student-status-pending-border': STUDENT_STATUS_TOKENS.pending.border,
  '--student-status-urgent-surface': STUDENT_STATUS_TOKENS.urgent.surface,
  '--student-status-urgent-ink': STUDENT_STATUS_TOKENS.urgent.ink,
  '--student-status-urgent-border': STUDENT_STATUS_TOKENS.urgent.border,
  '--student-status-locked-surface': STUDENT_STATUS_TOKENS.locked.surface,
  '--student-status-locked-ink': STUDENT_STATUS_TOKENS.locked.ink,
  '--student-status-locked-border': STUDENT_STATUS_TOKENS.locked.border,

  '--student-font-display': STUDENT_TYPOGRAPHY_TOKENS.fontDisplay,
  '--student-font-body': STUDENT_TYPOGRAPHY_TOKENS.fontBody,
  '--student-font-mono': STUDENT_TYPOGRAPHY_TOKENS.fontMono,
  '--student-mobile-breakpoint': `${STUDENT_MOBILE_BREAKPOINT_PX}px`,
};

/**
 * Generates the `.student-view-root` scoped CSS variable block.
 */
export function buildStudentWorkspaceCssText(): string {
  const declarations = Object.entries(STUDENT_CSS_VARIABLES)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');
  return `${STUDENT_VIEW_ROOT_SELECTOR} {\n${declarations}\n}`;
}

export interface StudentContrastPairing {
  readonly id: string;
  readonly label: string;
  readonly foreground: `#${string}`;
  readonly background: `#${string}`;
  readonly category: 'normal-text' | 'large-text-or-ui';
  readonly minRatio: 4.5 | 3.0;
}

/**
 * Exhaustive list of student workspace foreground/background pairings verified
 * by WCAG 2.1 AA contrast tests.
 */
export const STUDENT_CONTRAST_PAIRINGS: readonly StudentContrastPairing[] = [
  // Core foundations — normal text (>= 4.5:1)
  {
    id: 'ink-on-paper',
    label: 'Primary ink on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.ink,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'ink-on-surface',
    label: 'Primary ink on Surface',
    foreground: STUDENT_FOUNDATION_TOKENS.ink,
    background: STUDENT_FOUNDATION_TOKENS.surface,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'ink-on-sage',
    label: 'Primary ink on Sage surface',
    foreground: STUDENT_FOUNDATION_TOKENS.ink,
    background: STUDENT_FOUNDATION_TOKENS.sage,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'heading-on-paper',
    label: 'Heading ink on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.inkHeading,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'heading-on-surface',
    label: 'Heading ink on Surface',
    foreground: STUDENT_FOUNDATION_TOKENS.inkHeading,
    background: STUDENT_FOUNDATION_TOKENS.surface,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'secondary-on-surface',
    label: 'Secondary ink (#756F64) on Surface',
    foreground: STUDENT_FOUNDATION_TOKENS.inkSecondary,
    background: STUDENT_FOUNDATION_TOKENS.surface,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'secondary-on-paper-accessible',
    label: 'Paper-safe secondary ink on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.inkSecondaryOnPaper,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'secondary-on-sage-accessible',
    label: 'Paper-safe secondary ink on Sage surface',
    foreground: STUDENT_FOUNDATION_TOKENS.inkSecondaryOnPaper,
    background: STUDENT_FOUNDATION_TOKENS.sage,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-paper',
    label: 'Primary accent (#4C6547) on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.accent,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-surface',
    label: 'Primary accent (#4C6547) on Surface',
    foreground: STUDENT_FOUNDATION_TOKENS.accent,
    background: STUDENT_FOUNDATION_TOKENS.surface,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-sage',
    label: 'Primary accent (#4C6547) on Sage surface',
    foreground: STUDENT_FOUNDATION_TOKENS.accent,
    background: STUDENT_FOUNDATION_TOKENS.sage,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'surface-text-on-accent',
    label: 'Light button text on Primary accent',
    foreground: STUDENT_FOUNDATION_TOKENS.accentInkOnAccent,
    background: STUDENT_FOUNDATION_TOKENS.accent,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'lavender-ink-on-lavender',
    label: 'Lavender ink on Lavender base (#C5BFD8)',
    foreground: STUDENT_FOUNDATION_TOKENS.lavenderInk,
    background: STUDENT_FOUNDATION_TOKENS.lavender,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'lavender-ink-on-lavender-wash',
    label: 'Lavender ink on Lavender wash',
    foreground: STUDENT_FOUNDATION_TOKENS.lavenderInk,
    background: STUDENT_FOUNDATION_TOKENS.lavenderWash,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'error-ink-on-error-surface',
    label: 'Error ink on Muted warm error surface (#E9D3C7)',
    foreground: STUDENT_FOUNDATION_TOKENS.errorInk,
    background: STUDENT_FOUNDATION_TOKENS.errorSurface,
    category: 'normal-text',
    minRatio: 4.5,
  },
  {
    id: 'error-ink-on-surface',
    label: 'Error ink on Surface',
    foreground: STUDENT_FOUNDATION_TOKENS.errorInk,
    background: STUDENT_FOUNDATION_TOKENS.surface,
    category: 'normal-text',
    minRatio: 4.5,
  },

  // Additive warm accents — normal text (>= 4.5:1) on base, wash, paper, and surface
  ...(['apricot', 'dustyRose', 'honey', 'rosewood'] as const).flatMap((key) => {
    const scale = STUDENT_WARM_ACCENT_TOKENS[key];
    return [
      {
        id: `${key}-ink-on-base`,
        label: `${key} ink on ${key} base (${scale.base})`,
        foreground: scale.ink,
        background: scale.base,
        category: 'normal-text' as const,
        minRatio: 4.5 as const,
      },
      {
        id: `${key}-ink-on-wash`,
        label: `${key} ink on ${key} wash (${scale.wash})`,
        foreground: scale.ink,
        background: scale.wash,
        category: 'normal-text' as const,
        minRatio: 4.5 as const,
      },
      {
        id: `${key}-ink-on-paper`,
        label: `${key} ink on Paper canvas`,
        foreground: scale.ink,
        background: STUDENT_FOUNDATION_TOKENS.paper,
        category: 'normal-text' as const,
        minRatio: 4.5 as const,
      },
      {
        id: `${key}-ink-on-surface`,
        label: `${key} ink on Surface`,
        foreground: scale.ink,
        background: STUDENT_FOUNDATION_TOKENS.surface,
        category: 'normal-text' as const,
        minRatio: 4.5 as const,
      },
      {
        id: `${key}-border-on-paper`,
        label: `${key} control border on Paper canvas`,
        foreground: scale.border,
        background: STUDENT_FOUNDATION_TOKENS.paper,
        category: 'large-text-or-ui' as const,
        minRatio: 3.0 as const,
      },
      {
        id: `${key}-border-on-surface`,
        label: `${key} control border on Surface`,
        foreground: scale.border,
        background: STUDENT_FOUNDATION_TOKENS.surface,
        category: 'large-text-or-ui' as const,
        minRatio: 3.0 as const,
      },
    ];
  }),

  // Semantic status badges — normal text (>= 4.5:1) + border (>= 3.0:1)
  ...(['graded', 'pending', 'urgent', 'locked'] as const).flatMap((key) => {
    const status = STUDENT_STATUS_TOKENS[key];
    return [
      {
        id: `status-${key}-ink`,
        label: `Status ${key} ink on ${key} surface`,
        foreground: status.ink,
        background: status.surface,
        category: 'normal-text' as const,
        minRatio: 4.5 as const,
      },
      {
        id: `status-${key}-border-on-surface`,
        label: `Status ${key} border on Surface`,
        foreground: status.border,
        background: STUDENT_FOUNDATION_TOKENS.surface,
        category: 'large-text-or-ui' as const,
        minRatio: 3.0 as const,
      },
    ];
  }),

  // Non-text UI controls & large-text pairings (>= 3.0:1)
  {
    id: 'control-border-on-paper',
    label: 'Control border on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.borderControl,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'large-text-or-ui',
    minRatio: 3.0,
  },
  {
    id: 'control-border-on-surface',
    label: 'Control border on Surface',
    foreground: STUDENT_FOUNDATION_TOKENS.borderControl,
    background: STUDENT_FOUNDATION_TOKENS.surface,
    category: 'large-text-or-ui',
    minRatio: 3.0,
  },
  {
    id: 'error-border-on-paper',
    label: 'Error control border on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.errorBorder,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'large-text-or-ui',
    minRatio: 3.0,
  },
  {
    id: 'secondary-large-on-paper',
    label: 'Secondary ink (#756F64) large text / UI icon on Paper canvas',
    foreground: STUDENT_FOUNDATION_TOKENS.inkSecondary,
    background: STUDENT_FOUNDATION_TOKENS.paper,
    category: 'large-text-or-ui',
    minRatio: 3.0,
  },
];

# Student View Design System & Tokens

Canonical visual, typography, spacing, contrast, and isolation standard for the PRD 0064 student workspace (**Warm Ambient Editorial Minimalism**).

**Source of truth in code:**
- [`src/styles/studentWorkspaceTokens.ts`](../../src/styles/studentWorkspaceTokens.ts)
- [`src/styles/studentWorkspace.css`](../../src/styles/studentWorkspace.css)
- [`src/styles/studentWorkspaceTokens.test.ts`](../../src/styles/studentWorkspaceTokens.test.ts) (enforces WCAG 2.1 AA contrast ratios across all pairings)

---

## 1. Strict Scoping & Non-Student Isolation

- Every student workspace custom property (`--student-*`) and visual override MUST be scoped strictly inside **`.student-view-root`** (`STUDENT_VIEW_ROOT_SELECTOR`).
- **Never** leak `--student-*` variables, warm paper backgrounds, serif display headings, or student shell rules onto `:root`, `body`, Teacher Lobby (`/lobby`, `/teacher/*`), Admin (`/admin/*`), live exam/test-taking runtimes, grading editors, or Book PDF reader shells.
- **No `@mantine/*` imports (Rule 15):** Mantine is strictly banned across the student workspace and enforced in CI by `scripts/check-mantine-boundary.mjs`. Use native semantic HTML, shared primitives under `src/components/student/ui/`, and `src/components/modern/`.
- **TavrixUI consultation:** Before adding nontrivial new student interaction patterns, consult [`documentation/architecture/tavrixui.md`](../architecture/tavrixui.md) and adapt selectively to `.student-view-root` tokens and accessibility rules rather than overriding the design system.

---

## 2. Color Foundations & Approved Warm Accents

### Foundation Tokens (`STUDENT_FOUNDATION_TOKENS`)

| Token | CSS Variable | Hex | Usage |
|---|---|---|---|
| Paper | `--student-paper` | `#F6F2E9` | Warm paper page canvas |
| Surface | `--student-surface` | `#FFFDF7` | Quiet editorial card / popover / sheet surface |
| Sage | `--student-sage` | `#DCE5D5` | Calm active selection, graded tint, subtle sage surface |
| Accent | `--student-accent` | `#4C6547` | Primary interactive forest-sage accent & filled CTA |
| Accent Ink | `--student-accent-ink` | `#FFFDF7` | Text on `--student-accent` buttons |
| Ink | `--student-ink` | `#333C32` | Primary body copy |
| Heading Ink | `--student-ink-heading` | `#3F523A` | Editorial serif headings |
| Secondary Ink (on Surface) | `--student-ink-secondary` | `#756F64` | Secondary text on `#FFFDF7` (~4.85:1 AA) and large UI icons |
| Secondary Ink (on Paper/Sage) | `--student-ink-secondary-paper` | `#656056` | Normal-sized secondary copy placed directly on `#F6F2E9` or `#DCE5D5` (>= 4.5:1 AA) |
| Quiet Border | `--student-border-quiet` | `#E1DBCF` | Hairlines, dividers, quiet card borders |
| Control Border | `--student-border-control` | `#858074` | Interactive input/button borders (>= 3.0:1 non-text AA) |
| Lavender / Wash / Ink | `--student-lavender` / `-wash` / `-ink` | `#C5BFD8` / `#EAE6F3` / `#4A3F5C` | Locked/restricted states & subtle editorial highlights |
| Error Surface / Ink / Border | `--student-error-surface` / `-ink` / `-border` | `#E9D3C7` / `#6E3524` / `#A46450` | Muted terracotta error & overdue/urgent semantics |

### Additive Warm Accents (`STUDENT_WARM_ACCENT_TOKENS`)

Each accent provides contrast-verified `base`, `wash`, `ink` (>= 4.5:1 on `base`, `wash`, `paper`, `surface`), and `border` (>= 3.0:1):

| Scale | Base | Wash | Ink | Border |
|---|---|---|---|---|
| `apricot` | `#DFC2AD` | `#F3E7DD` | `#5A3620` | `#9A6C4F` |
| `dustyRose` | `#CFADA8` | `#F0E3E1` | `#5E2E29` | `#96625B` |
| `honey` | `#DAC69D` | `#F3ECDC` | `#533F16` | `#8E7440` |
| `rosewood` | `#AC8270` | `#EFE3DC` | `#2B160F` | `#895E4C` |

### Semantic Status Pairings (`STUDENT_STATUS_TOKENS`)

Always pair status colors with explicit text or icon cues (never color-only):

- **Graded:** surface `#DCE5D5`, ink `#354931`, border `#6C8464`
- **Pending:** surface `#ECE8DE`, ink `#555046`, border `#847E71`
- **Urgent / Overdue:** surface `#E9D3C7`, ink `#6E3524`, border `#A46450`
- **Locked / Released-gated:** surface `#EAE6F3`, ink `#4A3F5C`, border `#7A6F8E`

---

## 3. Typography & Editorial Hierarchy

Fonts are loaded in [`index.html`](../../index.html) with full Vietnamese diacritic support:

- **Display / Headings (`--student-font-display`):** `'Noto Serif', 'Times New Roman', Georgia, serif`
- **Body / UI (`--student-font-body`):** `'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif`
- **Monospace (`--student-font-mono`):** `ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace`

Use `StudentMarkedHeading` (`src/components/student/ui/StudentMarkedHeading.tsx`) for section/page headings that carry the calm editorial marker rhythm. Avoid loud all-caps badges, heavy drop shadows, neon gradients, or dense KPI dashboards.

---

## 4. Responsive Breakpoint, Layout & Touch Invariants

- **Single canonical breakpoint (`STUDENT_MOBILE_BREAKPOINT_PX = 768`):**
  - `< 768px` (`(max-width: 767.98px)`): phone layout
  - `>= 768px`: desktop layout
  - In React components, read `{ isMobile }` from `useScreenSize()` (`src/core/platform/hooks/useScreenSize.ts`), never raw `window.innerWidth` or `window.matchMedia()` (Rule 22).
- **Zero horizontal overflow:** Every student route MUST maintain `document.documentElement.scrollWidth <= window.innerWidth` (`0px` overflow) across `1440×900`, `1366×768`, `1366×650`, `1024×768`, `768×1024`, `375×812`, and `320×812`.
- **Touch targets:** Every interactive control (buttons, tabs, day selectors, dock items, overlay triggers, close buttons) MUST have a `>= 44px × 44px` hit target on touch/mobile viewports.
- **Reduced motion:** Respect `prefers-reduced-motion: reduce` for overlay transitions, slide panels, and floating bar minimization.
- **Text primitives:** Never render block-expected labels/values with inline `<span>` wrappers (which causes adjacent label/value text runs and drops vertical margins).

---

## 5. Verification

- Run `npx vitest run src/styles/studentWorkspaceTokens.test.ts` whenever modifying any token hex or contrast pair.
- Run `node scripts/check-mantine-boundary.mjs` to ensure zero Mantine re-introduction.

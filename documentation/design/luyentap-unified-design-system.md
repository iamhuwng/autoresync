---
title: LuyenTap Unified Product Design System
createdAt: '2026-12-09'
updatedAt: '2026-12-09'
description: >-
  Product-level design system unifying Student Warm Ambient Editorial Minimalism,
  Teacher Brighter Warm Sage-Eucalyptus, and Listening/Reading V2 Authoring Studios.
tags:
  - design-system
  - unified
  - teacher
  - student
  - studios
---

# LuyenTap Unified Product Design System

> **Status: Active product design foundations (reconciled 2026-12-16).**
> Unifies **Student Workspace** ([`documentation/student-view/design-system-and-tokens.md`](../student-view/design-system-and-tokens.md)), **Teacher Workspace** ([`documentation/teacher-view/README.md`](../teacher-view/README.md) & [`design-system-and-principles.md`](../teacher-view/design-system-and-principles.md)), and the **Listening V2 & Reading V2 Authoring Studios**. Teacher Global Search (`#425`), Teacher Schedule with read-only Student Agenda projection (`#426`), Teacher findings sweep (`#447`), and full `@mantine/*` retirement (`#443`) are all shipped on `main`. **Live exam/test-taking runtimes remain isolated under their own architecture docs.**

---

## 1. Product Philosophy

LuyenTap is a single composed academic workspace shared by teachers and students: **warm, bright, calm, editorial, and operationally sharp**.

- **Shared DNA, role-appropriate ergonomics:** Student and Teacher workspaces share paper warmth, editorial serif headings, whisper hairlines, floating navigation chrome, and progressive disclosure—while adapting information density, navigation orientation, and action efficiency to each role's actual work.
- **No legacy SaaS drift:** Retire rainbow pastel gradients, purple/violet glass buttons (`#8b5cf6` / `#4d44e3`), Mantine `AppShell` / `@mantine/*`, emoji navigation icons, and native `window.confirm()` / `alert()` / `prompt()`.
- **100% capability honesty:** Never hide or drop existing features to chase minimalism; organize density through clear visual hierarchy, inline disclosures, anchored popovers, and right-side slide-over inspectors.
- **Self-evident UI:** explanatory page subtitles, orientation paragraphs and redundant workflow descriptions are banned. Purpose and operation must be clear from layout, hierarchy, labels and affordances. Keep state labels concise. Home has no greeting subtitle or attention-card descriptions; its date sits below Search and its breadcrumb is centered in the floating box.
- **Preserve meaningful visual distinctions:** harmonizing surfaces does not erase successful control identities or semantic signals. Materials' individual Test Type artwork, raised attached collection tabs, and type/status color strips with matching icons are the faithful baseline. Deliberate replacement explorations are welcome, including the user's TavrixUI Cover Flow / Model Wheel / Logo Cluster suggestions; compare them visibly before approval. Preserve category recognition, efficient access and behavior. Use the existing semantic owner for row markers; do not choose colors by row order or recolor every category sage.

---

## 2. Unified Token Architecture (Role-Tuned Siblings)

All three surfaces share one semantic token vocabulary so switching between Student View, Teacher Workspace, and V2 Authoring Studios feels unmistakably like one product:

| Semantic Role | Student Workspace (Forest Sage) | Teacher Workspace (Brighter Sage-Eucalyptus) | Listening V2 & Reading V2 Studios (`origin/main`) |
|---|---|---|---|
| **Page Canvas** | `#F6F2E9` Warm Ivory | `#FAF8F3` Brighter Luminous Paper | `#F4F3EF` Warm Alabaster (+ Dark `#181A1B` opt-in) |
| **Ambient Wash** | Radial warm sage `#E6E9DB` | Radial bright sage `rgba(222,235,217,0.48)` + warm sand | 3-point sage, sand, mist radial washes |
| **Primary Surface** | `#FFFDF7` Warm White | `#FFFEFA` / `#FFFFFF` Crisp Warm White | `rgba(255,255,255,0.94–0.95)` Editorial Sheet |
| **Soft Tonal Wash** | `#DCE5D5` Sage Soft | `#E7F0E4` Fresh Sage Wash / `#F2F7F0` Whisper | `rgba(15,118,110,0.085)` Accent Wash |
| **Primary Accent** | `#4C6547` Forest Sage | `#3F6A58` Fresh Sage-Eucalyptus (hover `#345849`) | `#0F766E` Calm Deep Academic Teal |
| **Heading Ink** | `#41543B` Forest Editorial | `#384A3B` Botanical Charcoal | `#1E2522` Editorial Ink |
| **Body / Secondary / Muted** | `#333C32` / `#756F64` | `#2F3831` / `#63685E` / `#858278` | `#1E2522` / `#48524D` / `#626E68` |
| **Quiet Hairline** | `#E1DBCF` | `#E7E3D8` (internal `#EFECE3`, input `#D7D3C6`) | `rgba(28,36,33,0.08–0.14)` |
| **Warning / Due** | `#E9D3C7` / `#783E31` | `#F4E4D8` / `#8C4A2F` | `rgba(180,120,12,0.11)` / `#946200` |
| **Blocker / Danger** | `#E9D3C7` / `#9E3F4E` | `#F5E2DF` / `#9A3D34` | `rgba(184,50,39,0.095)` / `#B83227` |
| **Secondary Meta / Book** | `#C5BFD8` Lavender | `#ECE9F5` / `#584E73` Quiet Lavender | `rgba(28,36,33,0.048)` Neutral |

### Dark-Mode & Glass Restraint Rules (`T-Q3`)
- **Primary baseline:** Warm Light across Student and Teacher workspaces.
- **Glass restraint:** Restrict subtle frosted glass (`backdrop-filter: blur(16–22px)`) strictly to **genuinely floating surfaces** (floating nav box, anchored popovers, floating toolbars, collapsible Studio rails). Keep data tables, material lists, and forms crisp and opaque.
- **Dark-mode readiness:** Structure Teacher semantic CSS custom properties to pair cleanly with V2 Studios' opt-in Calm Evening Dark (`#181A1B`) when dark mode is enabled later.

---

## 3. Shared Typography Scale

**Teacher density tokens (`src/styles/teacher-workspace.css`):** Migrated teacher workspaces use one container-responsive density token set chosen from available viewport dimensions. Spacious / Standard / Compact use title `40 / 36 / 30px`, section `26 / 24 / 20px`, body `14.5 / 14 / 13px`, and metadata `12.5 / 12 / 12px` at the default browser font size (with natural `75%` desktop root font sizing on fine-pointer desktop viewports; never CSS `zoom:`). Values use `rem`, respect user text settings, and include `56 / 44 / 28px` vertical clearance and safe areas. Home uses Overview / Your work views in compact windows and `src/assets/teacher-ink-trail*.svg` separators.

- **Editorial Display Serif (`Georgia, 'Iowan Old Style', 'New York', serif`):**
  - Always **`font-weight: 400`** (regular weight) on page titles (`clamp(30px, 3.2vw, 40px)`), section titles (`20–24px`), and modal/inspector headings (`22–24px`) — airy, refined, never heavy bold Georgia.
  - Verify Vietnamese diacritics, fallback fonts, zoom and long labels on target browsers before claiming typography qualification; this document contains no such verification evidence.
- **Functional UI Sans (`-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', system-ui, sans-serif`):**
  - Body `14.5px / 1.55`, controls & table rows `13–14px`, compact metadata `12–12.5px`, uppercase micro-labels `10.5–11px` (`letter-spacing: 0.08–0.11em`).
  - Enforce **`font-variant-numeric: tabular-nums`** on all counts, deadlines, timestamps, question ranges, and scores.

---

## 4. Floating Navigation Shell & Top-Band Composition

| Role | Top-Left | Top-Center | Top-Right | Tablet & Mobile |
|---|---|---|---|---|
| **Student** | Floating box (Hamburger + Avatar + Class code) | Translucent Search pill | Understated greeting + date | Phone: top-left trigger → auto-fading temporary bottom dock (`Q164–Q172`) |
| **Teacher** (`PR #447 F01–F08`) | **Inline Global Search combobox** (`Ctrl/Cmd+K`, direct typing + instant Quick Finder) | **Centered Georgia `<h1>` Page Title** (no subtitle) | **Floating Box** (`Menu \| Persistent Bell \| Avatar ▾` + Row 2 TavrixUI middle-folding **Breadcrumb**; popovers open inward via `position-area: block-end span-inline-start`) | **Tablet first-class:** Landscape (`>= 861px`) keeps 3-zone top band; Portrait (`<= 860px`) drops page title cleanly below floating top row. **Mobile (`<= 680px`):** safe minimal fallback with zero overflow. |

### Zero-Overlap & Scroll-Collapse Contract

**Workspace Search (`TeacherGlobalSearch.tsx` / `TeacherSearchPage.tsx`):** The top-left inline Search combobox finds permitted Materials, Homework, Classes, Courses, and Students across the workspace. Typing opens `TeacherQuickFinder` above the current page; pressing Enter or choosing "View all" opens full results on `/teacher/search`. Matching covers titles, names, codes, email, descriptions, tags, and summary metadata, prioritizing active working records and excluding archived materials. Page-level searches/filters retain their local scope.
- Floating controls measure their own bounding box (`ResizeObserver`) to reserve explicit local top/side clearance — **the floating box must never obscure page headings, controls, or content**.
- On downward scroll past threshold (clamping `scrollY` against rubber-band overscroll), the floating box collapses to its corner trigger; **`:focus-within` always keeps it expanded while keyboard-focused**.
- **Locked feature convention (`T-Q9`):** `Sessions` remains visibly present in the Teacher navigation popover with a quiet `Locked` pill (showing a calm non-blocking status toast on click); Live Monitor and Session Results stay excluded/locked behind it.

---

## 5. Shared Interaction Grammar & TavrixUI Integration

Follow `documentation/architecture/tavrixui.md`: reuse existing shared primitives first, selectively inspect and adapt MIT-licensed `@tavrixui` patterns into `src/components/ui/tavrixui/` without overriding global styles.

- **Inspected & Applied Patterns (verified live 2026-12-09):**
  - `@tavrixui/breadcrumb`: single-line trail, quiet separators, automatic middle-folding `…` popover on 3+ level routes, full-title tooltips.
  - `@tavrixui/filter-menu`: collapsible checkbox facet groups, removable prefixed chips (`Class: IELTS 6.5 ×`), `Clear all`, keyboard support.
  - `@tavrixui/profile-menu`: clean account popover card with quiet hairline dividers.
- **Overlay Selection Matrix:**
  - **Inline `<details>` disclosure:** Secondary history (`Closed & archived`), nested options, audit keys.
  - **Anchored `popover="auto"`:** Navigation, Notifications, Profile, Breadcrumb overflow, Filter Menu, compact settings (`@supports (position-area: block-end)` gated with explicit fallback).
  - **Centered `<dialog>` modal:** Focused edits (`Edit profile details`, `Schedule event`) and consequential confirmations (replacing all `window.confirm()` / `alert()` / `prompt()`).
  - **Right-side Slide-Over `<dialog>`:** Contextual inspection without losing roster scroll (`Homework Student Inspector`, `ResultSlidePanel` preserving its established 350ms/250ms motion).
- **Announcements (`documentation/rules/announcements.md`):** Shared bottom-right rectangular toast (`role="status"` / `role="alert"`), retiring all `@mantine/notifications` calls.
- **Motion & Accessibility:** Gate spatial transitions inside `@media (prefers-reduced-motion: no-preference)`, keep color/hover transitions active, maintain visible `2px` focus rings and `44px` coarse-pointer touch targets.

---

## 6. Authoritative Reference Map

| Surface | Design Authority | Code Ownership |
|---|---|---|
| **Student Workspace** | [Student Design System & Tokens](../student-view/design-system-and-tokens.md) · [Student View Hub](../student-view/README.md) | `src/styles/studentWorkspace.css`, `src/styles/studentWorkspaceTokens.ts`, `src/components/layout/StudentLayout.tsx` |
| **Teacher Workspace & Shell** | [Teacher View Hub](../teacher-view/README.md) · [Design System & Principles](../teacher-view/design-system-and-principles.md) | `src/styles/teacher-workspace.css`, `src/routes/TeacherShellRoute.tsx`, `src/components/teacher-ui/*`, `src/components/assignment/NativeDialog.tsx` |
| **Authoring Studios (North Stars)** | [Reading V2 & Listening Unification](../architecture/ielts-reading-v2-listening-unification.md) · [Listening V2 Architecture](../architecture/listening-v2-architecture.md) | `src/pages/ReadingV2StudioPage.tsx`, `src/pages/ListeningV2StudioPage.tsx` |

## 7. Verification & Authority Index

Use [`DESIGN.md`](../../DESIGN.md) as the app-level authority index. Shared tokens, teacher legacy-residue enforcement (`npm run check:teacher-legacy`), and live browser viewport checks govern every visual change.

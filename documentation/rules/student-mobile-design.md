# Student Mobile Design Rule

> **Reconciled with PRD 0064 (2026-12-09):** [Student Experience Design System](../design/student-experience-design-system.md) is the active canonical design system for the student workspace. The fixed 3-column shell, permanent sidebar, permanent right rail, and `<= 1024px` drawer branch have been retired in favor of the single adaptable floating `StudentLayout` shell (`>= 768px` desktop, `< 768px` phone).

Use this rule for every change that touches student shell layout, responsive styles, headers, tabs, cards, bottom sheets, floating controls, routed shell placement, or any mobile-specific fix on Home, Agenda, Homework, Courses, Library, All Books, Academic Record, Result History, Profile, Settings, Class Detail, Course Detail, or other student shell pages.

The goal is deliberate phone composition of the same shared student routes and data owners, never phone-only routes or a second student shell (`SH-9`, `SH-10`).

Companion docs:
- [`documentation/student-view/README.md`](../student-view/README.md) (canonical PRD 0064 student documentation hub)
- [`documentation/student-view/design-system-and-tokens.md`](../student-view/design-system-and-tokens.md)
- [`documentation/student-view/shell-navigation-and-overlays.md`](../student-view/shell-navigation-and-overlays.md)
- [`documentation/rules/student-data-loading.md`](./student-data-loading.md)
- [`documentation/rules/mobile-portability.md`](./mobile-portability.md)

## 0. Core Principle

Phone student UI is a deliberate narrow-viewport composition of the same shared student routes, data owners, and warm ambient editorial design system.

That means:
- preserve the same shared routes (`/student`, `/student/agenda`, `/student/homework`, `/student/library`, `/student/library/books`, `/student/academic-record`, `/student/academic-record/history`, `/student/settings`, `/profile`) and data owners (`StudentShellDataProvider`) across desktop and phone — zero phone-only routes (`SH-10`)
- enforce one canonical breakpoint: `STUDENT_MOBILE_BREAKPOINT_PX = 768` (`< 768px` phone, `>= 768px` desktop; CSS `max-width: 767.98px`) (`SH-9`)
- desktop (`>= 768px`) uses the adaptable floating top-left nav card (minimizing on scroll while keeping centered Search pill and top-right Bell visible) with zero bounding-box collision over headings or controls
- phone (`< 768px`) uses the compact header (hamburger, wordmark/date, Search, Avatar with unread dot), temporary auto-hiding bottom dock (`~5s` fade, scroll/toggle/selection/Escape dismiss, focus pause, `inert` when closed, reduced motion), and distinct More & Avatar sheets (`SH-1`–`SH-7`)
- preserve the approved deliberate phone compositions: situational Home ordering (Attention-first when urgent, Today-first when clear), neutral phone attempt segments with active highlight, intentional horizontal Bookshelf scroll contained inside its shelf element, and the 3-column phone All Books grid (`/student/library/books`) (`LB-8`, `Q161`)

If a mobile change would create a different product experience from desktop, stop and justify it explicitly.

## 1. Required Before Coding

Every student mobile task must name:
- the desktop source surface being supplemented
- whether the change touches shell structure, a page header, tab/filter rows, cards/lists, the temporary bottom dock, bottom sheets, popovers, routed page placement, or action controls
- the exact breakpoints that matter (`< 768px` phone vs `>= 768px` desktop)
- which shared primitives or tokens will be reused (`studentWorkspaceTokens.ts`, `studentWorkspace.css`, `src/components/student/ui/`)
- the exact live verification routes
- whether desktop at `>= 768px` must remain visually unchanged or whether the task explicitly allows desktop changes

If the change touches a routed student page or shell placement, also name:
- the canonical route path
- any supported legacy alias path
- which route registries/configs must remain synchronized (`routes.ts`, `routeSecurity.ts`, `featureRegistry.ts`)
- the focused regression tests that must be updated

Minimum verification widths:
- `1440×900`, `1366×768`, `1366×650`, `1024×768`, and `768×1024` when the task changes shell composition, floating chrome, routed page placement, or desktop layout
- `375×812` for baseline phone verification
- `320×812` whenever headers, bottom dock, sheets, overlays, or dense controls are touched

## 2. Shared Shell Contract

Student shell work must keep these invariants:
- use the single shared `StudentLayout` shell and `StudentShellDataProvider` for all student shell pages (including student `/profile`, leaving Teacher/Admin `TeacherProfileView` untouched)
- never reintroduce the retired fixed sidebar, retired `StudentRightRail`, or `<= 1024px` drawer branch
- keep phone overlays, temporary bottom dock, More sheet, Avatar sheet, and Search overlay mutually exclusive, keyboard-accessible (`Escape`, visibility-filtered focus trap, focus restore), and `inert` when closed
- preserve the same routes and workflows across desktop and phone; zero phone-only routes or duplicate shell implementations (`SH-10`)
- preserve canonical and legacy student entry URLs (`/profile`, `/student/dashboard`, `/result/:resultId`, `?result=`) and synchronize `routes.ts`, `routeSecurity.ts`, `studentRoutes.tsx`, `featureRegistry.ts`, and route tests atomically when routes change

## 3. Header And Title Contract

Student mobile headers must behave as a compressed desktop header.

Required rules:
- keep the same page title as desktop
- hide or de-emphasize subtitles before renaming, replacing, or removing title content
- visible header buttons must meet the `44px x 44px` minimum target
- title text must truncate safely instead of colliding with edge buttons
- if header controls grow on mobile, re-check title centering, padding, and truncation together

Preferred pattern:
- page title reduced to the mobile shell scale
- subtitle hidden on phones when needed
- utilities remain in the same header family or move into the temporary bottom dock, `More`/`Avatar` bottom sheets, or anchored popovers without changing workflow meaning

## 4. Layout Collapse Rules

Mobile layout changes should compress the desktop layout in a predictable way.

Required rules:
- default to a single-column reading flow on narrow widths
- stack summary strips, metric rows, and card groups vertically before inventing new containers
- convert side-by-side desktop groups into `1fr` mobile layouts
- card, grid, list, metric, and detail surfaces should collapse to a single-column flow by default at `< 768px` (`max-width: 767.98px`) except for PRD-approved compact phone compositions (such as the 3-column All Books grid on `/student/library/books` and the 7-day calendar strip)
- apply the shared student workspace tokens (`.student-view-root.student-workspace-shell`) and responsive helpers before adding page-specific overrides
- only tabs, filter bars, and the intentional Library Bookshelf may scroll horizontally (contained inside their own element, never causing `document.documentElement` horizontal overflow)
- intentional horizontal rows must use hidden scrollbars and keep every option reachable
- tab and filter options in those rows must still satisfy the `44px` touch-target floor
- avoid fixed `repeat(N, 1fr)` or fixed pixel-column grids on student mobile surfaces

Forbidden shapes:
- independent mobile-only card taxonomies
- new boxed widget stacks that do not exist in desktop IA
- horizontal page overflow caused by cards, drawers, or action rows

## 5. Control And CTA Rules

Every visible interactive control inside the student mobile shell must satisfy the shared touch-target contract.

Required rules:
- every visible button, tab, CTA, icon button, bottom-dock item, sheet/modal action, list row action, load-more control, shell header control, and selector trigger must render at least `44px x 44px` at `375px` and `320px` (and under `@media (pointer: coarse)` on touch tablets at `>= 768px`)
- use shared student workspace primitives first (`.student-btn`, `.student-tab-btn`, `.student-mobile-trigger`, `.student-menu-row`, `StudentOverlaySurface` in `src/styles/studentWorkspace.css` and `src/components/layout/student-shell/studentShell.css`) before inventing custom dimensions
- primary narrow-screen actions should become full-width when stacking improves tap accuracy
- if a control is intentionally smaller visually, its interactive box must still satisfy the `44px` floor

## 6. Phone Dock, Sheets & Floating-Control Rules

Student floating controls, bottom dock, and bottom sheets must stay readable without obstructing page content.

Required rules:
- desktop floating controls (`.student-float-card`) must maintain `0px` bounding-box overlap with page headings, back links, and toolbars across `1440×900`, `1366×768`, `1366×650`, `1024×768`, and `768×1024`
- closed phone bottom dock must be `inert` (non-tabbable, zero pointer interception), pause its inactivity timer on focus, and dismiss immediately on scroll/toggle/selection/`Escape`
- bottom sheets and dialogs use `StudentOverlaySurface` with `100dvh` / `max-height: calc(100dvh - ...)` safe scrolling, `env(safe-area-inset-*)` padding, `prefers-reduced-motion: reduce`, and `0px` horizontal overflow at `375px` and `320px`
- legacy right-rail capabilities live in their approved PRD 0064 destinations: Live Now → Home Attention; Upcoming homework → Home + Agenda + Homework; Enrolled classes → desktop nav contextual list & phone More; Pending reviews → Attention + Academic Record; Teacher invitation & external Zalo settings → `/student/settings` (`SH-7`, `ST-2`)

## 7. Overlay And Modal Rules

Student mobile overlays must behave as a constrained extension of the same desktop workflow, not as a new flow.

Required rules:
- long-content or high-decision overlays should use a full-viewport or bottom-sheet presentation on mobile
- the content region must scroll internally with touch-safe scrolling when the viewport is short
- if the content scrolls, the primary action bar should remain sticky at the bottom
- every visible modal action must still satisfy the `44px` touch-target floor
- full-viewport overlays should prefer the repo's proven `100dvh` with `100vh` fallback pattern when viewport height stability matters
- overlays must keep explicit dismiss affordances; backdrop-dismiss and `Escape` support should remain when the desktop contract already supports them

## 8. Approved Student Mobile Primitives

When implementing student mobile work:
- reuse the shared `.student-view-root.student-workspace-shell` tokens (`src/styles/studentWorkspaceTokens.ts`, `src/styles/studentWorkspace.css`) and primitives under `src/components/student/ui/` (`StudentOverlaySurface`, `StudentMarkedHeading`, `StudentSectionState`, `useScrollFade`); do not import retired `studentLayoutStyles.ts` (`studentTokens`, `S`, `mobileStyles`)
- derive breakpoint state through `useScreenSize()` (`STUDENT_MOBILE_BREAKPOINT_PX = 768`, `< 768px` phone vs `>= 768px` desktop; CSS media query `(max-width: 767.98px)`) instead of direct `window.innerWidth` or ad-hoc `matchMedia`
- use `useNavigation('student')` instead of direct router hooks when rewriting or adding student navigation flows
- stay within the existing native HTML/CSS and inline SVG approach used by current student pages (consulting `documentation/architecture/tavrixui.md` selectively for nontrivial new UI patterns)
- do not add new `@mantine/*` imports or alternate mobile-only UI frameworks

This rule complements portability rules. Do not bypass `documentation/rules/mobile-portability.md` when browser APIs, storage, or direct browser measurement are involved.

## 9. Minimum Verification Contract

Before review, prove all relevant items below:
- the mobile surface still reads as the same page as desktop
- desktop layout still behaves correctly when the task changes shared shell/header styles, routed page placement, or other shared student primitives
- there is no unintended horizontal overflow at the required widths
- every visible interactive control on the touched surface meets the `44px` floor
- phone bottom dock, `More` sheet, `Avatar` sheet, Search overlay, and notifications inbox remain mutually exclusive, keyboard-accessible (`Escape`, visibility-filtered focus trap, focus restore), and `inert` when closed
- overlays behave correctly on a short phone viewport (`100dvh` safe scrolling, sticky footer actions, safe-area insets) if the task touched sheet, dialog, popover, or slide-over flows
- focused tests cover the responsive contract when a shared component or repeated surface changed
- focused route regressions are updated when a routed student page or alias path changes placement or shell behavior

Recommended live check sequence on this repo:
1. open `http://localhost:5174/login`
2. click the bottom-right dev quick-login settings button and use `Student` quick-login
3. verify desktop & tablet widths (`1440×900`, `1366×768`, `1366×650`, `1024×768`, `768×1024`) with `0px` floating-box collision
4. verify phone widths (`375×812` and `320×812`) with `0px` document horizontal overflow and `>= 44px` touch targets

Useful overflow assertion when no intentional horizontal row exists:
- `document.documentElement.scrollWidth === document.documentElement.clientWidth`

If routed student page placement changed, also verify:
- canonical student routes still direct-load and refresh
- supported legacy aliases still resolve with the same semantics as before the mobile change

## 10. Review Questions

Before you mark the work ready, answer these:
1. Did mobile preserve the same desktop information architecture, routes, and data owners?
2. Did desktop (`>= 768px`) remain unchanged unless the task explicitly allowed desktop changes?
3. Did any visible control remain below `44px` after the layout change?
4. Did any new horizontal overflow appear at `375px` or `320px`?
5. Did the floating chrome, phone header, temporary bottom dock, `More`/`Avatar` sheets, and `StudentOverlaySurface` overlays stay readable, mutually exclusive, and collision-free after the responsive change?
6. If routing was touched, did canonical and legacy paths keep the same semantics and focused tests?
7. Did the change reuse shared `.student-view-root` primitives (`studentWorkspaceTokens.ts`, `studentWorkspace.css`, `src/components/student/ui/`) instead of retired `studentLayoutStyles.ts` or ad-hoc page overrides?

Any `no` or uncertain answer means the task is not review-complete.

---
status: accepted
date: 2026-12-17
---

# Homework-First Assessment Integrity v2

We replace legacy PRD-0036 Homework anti-cheat with a greenfield **Assessment Integrity v2** architecture scoped to the four active Homework skills (`IELTS Reading V2`, `IELTS Listening V1/V2`, `IELTS Writing`, `THCS-THPT`) while keeping Solo/Course self-study strictly `Open` and leaving parked **Live Sessions** and **Book PDF Activities** outside this migration (preserving their existing hooks, boundaries, queries, and tests, while reserving an `Exam` mode slot for future Live Sessions).

Homework uses two frozen per-Attempt modes—`Open` and `Monitored` (default `Monitored` for new Homework; existing active homework without `integrityMode` defaults to `Open` at rollout)—with silent classroom monitoring (no pre-start banner; platform Privacy Notice plus explicit Vietnam Decree 13 Art. 20 / Law 91/2025 minor-consent sign-off gate before Production launch), zero integrity-triggered auto-submit or attempt nullification across all skills including Listening Workers (preserving `timer_expired` auto-submit separately), teacher-only progressive disclosure (a compact clickable `Clear` / `Notice` / `High` **Integrity Level** chip opening a full **Integrity Report** drawer on click, never front-loaded or sent in Zalo/email), forgiving `< 10s` home notification slips balanced against `>= 10s` Extended Exits and `> 10` total exits (excluding offline resume gaps on untimed homework), external paste/drop blocking paired with non-destructive multi-word bulk/voice detection that never reverts student text or breaks Vietnamese IME, a bubble-phase desktop-mouse/keyboard-only safe right-click menu with in-memory internal Paste (`translate="no"`, `spellcheck="false"`, preserving touch text selection and Reading V2 MCQ option elimination), Screen Wake Lock on audio sections, coarse IELTS Writing Timelines (zero keystrokes/drafts), teacher-set Integrity Accommodations, and 90-day retention expiration of granular timelines (excluded from weekly backups so archives never outlive the 90-day promise).

## Considered Options

- **Patch PRD-0036 in place across all runtimes:** Rejected because per-runtime hook wiring, `HomeworkEditModal` split-brain storage, client-writable scores/integrity fields, fullscreen browser rejections, and punitive auto-nullification create ongoing maintenance debt and classroom false positives.
- **Unify Live Sessions and Books immediately:** Rejected because both surfaces are currently under construction with distinct live-presence and placement-scoped capture contracts; forcing early convergence risks breaking parked tests before those surfaces stabilize.
- **Destructively revert bulk/dictation text on `input` events, or intercept touch `contextmenu`:** Rejected because Windows UniKey/EVKey do not fire `composition` events whereas `Win+H`/macOS dictation do, post-`input` reversion destroys legitimate Vietnamese typing and mobile glide-typing, and cancelling Android touch `contextmenu` breaks native highlight selection handles. Hard-blocking occurs strictly on pre-insertion `paste`/`drop`, while non-paste multi-word bursts are recorded non-destructively into the `Integrity Report`.

## Consequences

- Legacy hooks (`useTestIntegrity`, `useAntiCopyPaste`, `useFullscreenMode`) and `BookRuntimeIntegrityBoundary` remain untouched until Live Sessions and Books exit construction; future engineers must not delete them while replacing Homework integrity.
- Student runtimes under `StudentPracticePageContent` (strictly after the `BookPlacementLaunchPage` early return at `StudentPracticePage.tsx:1657-1663`) mount one shared `IntegrityAttemptProvider` paired with four explicit per-skill lifecycle adapters (`attemptId`, `submitStart`, `submitCommit`, `retry`, `terminalSeal`, plus skill clipboard/audio rules), never inferring lifecycle state from the page wrapper alone.
- `Clear` explicitly denotes "no recorded signals" (and `telemetryIncomplete` surfaces missing/blocked batches); granular event timelines and Writing Timelines live in a separate top-level collection (`homework_integrity_timelines`, excluded from backups) expiring after 90 days while compact `Integrity Summary` records remain attached to teacher-only `homework_integrity_reports` (archived rather than deleted when a teacher resets a sealed submission).

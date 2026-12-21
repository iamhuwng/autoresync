---
status: accepted
date: 2026-12-17
---

# Homework-First Assessment Integrity v2

We replace legacy PRD-0036 Homework anti-cheat with greenfield **Assessment Integrity v2** across the four active Homework skills (`IELTS Reading V2`, `IELTS Listening V1/V2`, `IELTS Writing`, `THCS-THPT`), keeping Solo/Course self-study strictly `Open` and leaving Book PDF Activities on their own runtime boundary.

## Key Architectural Decisions ("Why")

- **Why greenfield instead of patching PRD-0036:** Legacy client-writable integrity/score fields, fullscreen browser rejections, and punitive auto-nullification caused classroom false positives.
- **Zero punitive auto-submit:** Integrity signals never auto-submit or nullify attempts (separate from `timer_expired`); teachers inspect progressive-disclosure `Clear`/`Notice`/`High` reports privately (never exposed to students or external notifications).
- **Pre-insertion `paste`/`drop` block only (never revert `input` or cancel touch `contextmenu`):** Windows UniKey/EVKey do not fire `composition` events whereas dictation does; reverting `input` breaks Vietnamese typing and glide-typing, and blocking touch `contextmenu` breaks Android selection handles.
- **Privacy, minor-consent & 90-day timeline isolation:** Requires the platform `/privacy` notice and Vietnam Decree 13 Art. 20 / Law 91/2025 minor-consent sign-off before enabling; stores only event counts/timestamps and coarse Writing word-count checkpoints (zero keystrokes, zero draft text) in top-level `homework_integrity_timelines` excluded from R2 backups so archives never outlive the 90-day promise.

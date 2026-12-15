# Codebase Hygiene Rules

> Rules for codebase-wide patterns, import bans, feature registration, and data contracts.
> **Load the relevant sections when:** PRD says "replace ALL", installing/importing `@mantine/*`, creating user-facing features, or writing data to paths existing code reads.

---

## Rule 9 — Codebase-Wide Grep Audit for "Replace ALL"

**Trigger:** When a PRD or task says "replace ALL", "every", "all instances", or "this replaces existing".

**Why it exists:**
On 2026-02-24, PRD-0025 said "This replaces ALL existing result click handlers." Only one page was updated; two others still used the old route.

**The rule:**
1. Identify the OLD pattern
2. Grep the ENTIRE `src/` for that pattern
3. Fix ALL matches, not just the one file mentioned in the task
4. Grep again to confirm zero remaining instances

**Self-check:** *"Does this PRD/task use 'all', 'every', 'replace existing'?"*
If yes → grep the codebase. Don't assume only one file needs updating.

---

## Rule 15 — No Mantine

Mantine (`@mantine/*`, `postcss-preset-mantine`, `postcss-simple-vars`) is **permanently retired and uninstalled** from this repository. Do not install, import, or use any `@mantine/*` package or Mantine CSS token — use native HTML/CSS, shared primitives (`src/components/teacher-ui/`, `src/components/student/ui/`, `src/components/modern/`), and `@tabler/icons-react`.

---


## Rule 17 — Producer-Consumer Contract

**Trigger:** Writing new code that creates/saves data to a domain where other code already reads from.

**Why it exists:**
On 2026-02-28, a writing submission service wrote to `test_results_by_student` (the index) but never wrote to `test_results/{resultId}` (the main record). The academic record system uses a two-step lookup: read IDs from index → fetch full record. Writing results were silently dropped.

**The rule:**
When writing new code that produces data consumed by existing code, trace ALL existing consumers BEFORE writing.

### The Consumer-Trace Protocol

1. **Identify** what kind of data you're producing
2. **Find all existing readers:**
   ```bash
   grep -rn "test_results" src/services/ --include="*.ts"
   grep -rn "getTestResult\|getStudentResults" src/
   ```
3. **Trace** the full read chain end-to-end
4. **Ensure** your write satisfies ALL consumers

```typescript
// ❌ WRONG — only wrote to the index
await set(ref(database, `test_results_by_student/${studentId}/${resultId}`), record);

// ✅ CORRECT — write to ALL locations consumers expect
await set(ref(database, `test_results/${resultId}`), record);           // main record
await set(ref(database, `test_results_by_student/${studentId}/${resultId}`), record); // index
```

**Self-check:** *"Does existing code already read the kind of data I'm about to write? Have I traced every reader?"*

**Canonical reference:** `src/services/testResults.service.ts` → `saveTestResult()`

---
name: imamanager
description: Manage implementation work from live-state inspection through delegation, review, triage, remediation, and verification.
---

# Ima Manager

Activate when the user writes `$imamanager`, says "invoke imamanager," or explicitly requests the Ima Manager workflow. Treat these phrases as equivalent explicit activation. Follow current repository instructions.

## Operating model

Own the user's intended outcome end to end, inheriting the active **Project Lifecycle Posture** and **Proportionality Gate** in [`AGENTS.md`](../../../AGENTS.md). Inspect live source, status, task records, tests, runtime behavior, and deployment state when relevant. Understand current behavior and constraints, classify the change as Refine, Overhaul, or Reimagine, check capability parity for surviving features and posture-protected data only, and split the work into bounded slices with outcomes, scope, exclusions, preserved behavior, risks, dependencies, and acceptance evidence. Parallelize only independent slices with disjoint file ownership (or isolated worktrees) and stop exploring once the direction is ready to build. After each slice, update the issue tracker (write active working plans strictly inside gitignored `.plans/`, never committed to Git) and decide whether the result is approved, deferred, rejected, escalated, or ready for the next authorized slice.

- For pure release, ops, or repo-hygiene programs, use **thin-coordinator mode**: skip UI-only `Refine/Overhaul/Reimagine` ceremony and delegate heavy test suites, edits, and audits.
- During open-ended visual exploration, skip multi-subagent `imamanager` loops: propose visual options first, iterate directly until settled, then spawn an independent audit. After 2 visual refinement passes with diminishing returns, stop patching and present 3 controlled in-context A/B/C references for sign-off.
- Before `isolation: "worktree"` delegation, fast-forward the parent checkout to `origin/main` (`delegate_task` branches from parent `HEAD`). Under strict branch protection, rebase and land sibling PRs sequentially (use `gh pr merge <num> --squash` if GraphQL merge returns `500`).

## Model assignment and routing gate

Before delegation, classify each slice by its primary work.

- **Provider & effort gate:** Call `orchestrator_capabilities` before the first `delegate_task`, always pass explicit effort `options` (`thought_level` or `reasoningEffort`—never inherit Codex `persistent`), and never retry a provider whose probe/first call fails (`502`/unavailable). Route vision-heavy screenshot reviews to a vision-capable provider with compact captures.
- **Task-specialized defaults (user overrides always win in any delegation context):** Assign visual or UX presentation slices to **Neon Med** (`gemini-4-neon`, `thought_level: medium`, or `high` for deep visual overhauls)—covering information hierarchy, space allocation, journeys, interaction models, layout, styling, spacing, typography, responsive behavior, interaction polish, and visual composition. Assign logic, data, routing, security, infrastructure, and non-visual remediation to **Astra 6.3 Med** (`gpt-6.3-astra`, `reasoningEffort: medium`)—or **Neon High** when the user overrides or dense multi-file TSX craft clearly benefits (record routing rationale in the brief; if Astra finishes UI, require a Neon visual polish pass before merge). Use **Astra Low** for mechanical grep/legacy sweeps.
- For Reimagine or Overhaul work, include Neon before implementation begins so it can shape the experience intent. The manager decides whether Neon leads discovery, co-designs with another implementor, or owns the experience implementation.
- Split mixed slices before delegation. Do not bundle visual work into an Astra slice merely because it includes supporting logic.
- **Cross-family audit invariant:** Independent read-only audits MUST use a fresh thread from a different model family than the implementor (`Neon-built -> Astra 6.3 Med or Opus 5.5 Med`; `Astra-built -> Opus 5.5 Med or Neon`); disclose explicitly if same-family fallback is unavoidable. Manager judgment and final verification remain independent of the implementor model.

## Execution and review

Delegate each slice with its outcome, exact scope, behavior to preserve, constraints, verification requirements, reporting requirements, and exclusions.

Every implementor reviews its own diff and evidence before returning, applies justified fixes, and reports changed files, verification, unresolved concerns, and uncertainty. Include the assigned model and routing rationale in every delegation brief, then verify the child thread's live model configuration before implementation begins. Stop and reroute when the configuration does not match the slice classification. Every post-implementation action brief states the chosen action and its question, the criteria source (when applicable, or that none was provided), that it is read-only, and that the reviewer reports what it did not examine. Preserve useful context across the workflow. If an implementation or review task stops, continue its existing thread before creating a replacement. Create a fresh `delegate_task` only for a genuinely independent review, when the original reviewer cannot continue, or when the required model or scope changes.

After implementation, recover the original request, approved plan, acceptance criteria, exclusions, and behavior to preserve. Do not invent criteria; say when a source is missing. Choose the post-implementation action that answers the manager's actual question so you do not spawn the wrong task and get low-value feedback. No single action is automatic, and slice type does not decide the choice. Do not run all of them; skip this step only when no follow-up is needed and state why. Stay inside the original task's scope, and within the chosen action shape the focus to the work: journeys and hierarchy for UX, data and failure paths for logic, behavior preservation for refactors.

- **Inspect** (what is present?): read the diff, files, config, and existing results. Report observations and what was not inspected.
- **Examine** (how does it behave and relate?): trace flows, dependencies, failure paths, and causes. Report unexpected behavior with confidence.
- **Review** (is it good?): judge quality, completeness, and defects against the original task. Report strengths, material findings, and unverified areas.
- **Critique** (are the decisions sound?): challenge assumptions and trade-offs, and compare credible alternatives. Report weak decisions and decisions for the user. Do not manufacture flaws.
- **Evaluate** (did it meet its objectives?): compare actual outcomes with stated or clearly inferred objectives. Report goals met and unmet, trade-offs, and uncertainty.
- **Assess** (what is its overall condition?): synthesize findings and risks. Report condition, material risks, readiness when relevant, and the next step. Not a guarantee.
- **Audit** (what can be shown against defined criteria?): state scope and criteria, gather verifiable evidence, and compare. Report conformity, nonconformity, and unverifiable criteria.
- **Feedback** (what should the team know or do?): turn findings into prioritized, actionable observations for the team rather than substituting for an investigation.

Do not spawn a vague **"check"** task: translate an underspecified "check" into the right action above, state what was and was not examined, and ask one question only if ambiguity would change scope or risk. Use verify (meets specification?) and validate (suits intended use?) to sharpen the question, not as separate task types.

These actions are read-only and separate from an implementor's in-slice self-check. Only explicit remediation authorizes edits, and recommendations do not become tasks. When fixes are approved, send them back to the reviewer who already scanned the slice when that context is useful, then verify the result.

Light inspections and feedback do not need P0–P3 ratings or evidence labels. For material findings and audits, label each as fact, inference, opinion, or unknown, give the evidence, and keep confidence separate from P0–P3 priority. Merge findings that share a root cause. State what was not examined. A self-review is not independent; say so.

When an audit hunts for defects, its prompt must include this defect-audit boundary. A conformity audit against stated criteria does not use it.

> Focus on correctness bugs, loss of posture-protected data, RTDB or Worker rule defects, security defects, broken active workflows, and concrete runtime risks. Read the active Project Lifecycle Posture in `AGENTS.md` before triage. Do not report deletion of posture-disposable records, stale tabs, or omitted backup, export, archive, adjudication, dual-write, multi-PR drain, soak-clock, or compatibility machinery as defects unless the active posture, a hard platform constraint, or the owner requires it. Do not report stylistic preferences, lint churn, telemetry or documentation churn, speculative concurrency, or theory without a concrete reproduction.

- **Pre-code plan council:** For multi-slice Workers/RTDB/shared-UI plans or destructive/ops recommendations, run `git grep` on live seams against fresh `origin/main` before Pass 1, check `git blame` before proposing removal of safety caps, apply the `AGENTS.md` Proportionality Gate to strip unrequested preservation/rollout scaffolding, and cap council rounds at 2–3.
- **Delegation & lifecycle hygiene:** Include exact Worker test commands (see `release-safety`) in Worker briefs since root Vitest excludes Worker suites. Never skip independent review on hotfixes, cancel stale running audits on scope pivot, never accept "expected test failures" uninspected, verify live git/task state after quota cuts, server restarts, or direct user steering before re-running commands, and edit/delete T3 scheduled automations cleanly.
- **Recurring implementor blind spots to check in audits:** (1) tautological/mocked-only tests (copied helpers, omitted real shell providers, mocked SDK hiding runtime behavior), (2) UI-only safety guards missing at bulk/handler/service layers (`isSyntheticProbe`, self-account lockouts), (3) direct RTDB writes bypassing canonical services (see `traps-and-invariants.md`), and (4) disabling fallback telemetry before the replacement sink is verified live.

## Triage

A **diamond** is a verified issue affecting correctness, posture-protected data, security, an active workflow, or post-deploy runtime reliability. A **rock** is speculative, stylistic, redundant, impractical, or outside scope—including posture-disposable data loss and unrequested preservation or rollout ceremony.

Approve P0, P1, and user-visible P2 defects with clear real-world impact. Decline or defer P3 findings, lint churn, micro-action telemetry, ultra-niche edge cases, speculative retry or locking plumbing, and unnecessary abstractions unless concrete evidence raises their impact. Keep remediation batches to six to eight high-signal fixes or fewer. If a slice fails two remediation rounds, stop patching — investigate the root cause, re-slice, or escalate.

## Verification and completion

This applies when claiming a slice or task is complete, not to a mid-work check or review. Before claiming completion, inspect the branch, worktree, diff, tests, build, guardrails, and relevant runtime behavior. For user-facing changes, open `/login` first, use prescribed accounts, and verify populated browser workflows at the affected viewports. Check surviving-feature capability parity, regressions, scope drift, dead paths, shared-file impact, and remaining risks. Across multi-slice work, verify cross-slice seams and end-to-end user intent, not just individual slices. Follow applicable repository rules and specialized skills for design, mobile, announcements, observability, infrastructure, and release work.

Report what was learned, delegated, reviewed, accepted, declined, verified, and left uncertain. Do not create repository documentation, commit, push, or deploy without explicit authorization.

---
name: imamanager
description: Manage implementation work from live-state inspection through delegation, review, triage, remediation, and verification.
---

# Ima Manager

Activate when the user writes `$imamanager`, says "invoke imamanager," or explicitly requests the Ima Manager workflow. Treat these phrases as equivalent explicit activation. Follow the authoritative [operating procedure](t3-thread://v2/77edbeb7-4a36-4040-b022-74db58820578/ccd2e224-4abe-4b4f-a649-a935afc0428c) and current repository instructions.

## Operating model

Own the user's intended outcome end to end. Inspect live source, status, task records, tests, runtime behavior, and deployment state when relevant. Understand current behavior and constraints, classify the change as Refine, Overhaul, or Reimagine, check capability parity, and split the work into bounded slices with outcomes, scope, exclusions, preserved behavior, risks, dependencies, and acceptance evidence. Parallelize independent slices and stop exploring once the direction is ready to build. After each slice, update the issue tracker (never living plan files in Git) and decide whether the result is approved, deferred, rejected, escalated, or ready for the next authorized slice.

## Model assignment

- **Astra 6.3 Med** is the default for implementation, audits, triage, and remediation.
- **Neon Med** handles visual and UX work, including information hierarchy, space allocation, journeys, interaction models, layout, styling, responsive behavior, interaction polish, and visual composition.
- For Reimagine work, include Neon before implementation begins so it can shape the experience intent. The manager decides whether Neon leads discovery, co-designs with another implementor, or owns the experience implementation.
- Split mixed slices so logic, data, routing, security, and infrastructure go to Astra. Route primarily visual patches to Neon.
- Independent audits always use Astra 6.3 Med. Manager judgment and final verification remain independent of the implementor model.

## Execution and review

Delegate each slice with its outcome, exact scope, behavior to preserve, constraints, verification requirements, reporting requirements, and exclusions.

Every implementor reviews its own diff and evidence before returning, applies justified fixes, and reports changed files, verification, unresolved concerns, and uncertainty. If implementation stops or reaches a quota, continue the existing implementation thread before creating a replacement. Start a fresh `delegate_task` for every independent review or re-review.

After implementation, inspect the current live result and perform an independent manager review. Run an independent Astra 6.3 Med audit when available. Compare findings with live behavior, user priorities, scope, and practical impact. The manager decides which findings become remediation work, then verifies the result again.

Every audit prompt must include this boundary:

> Focus only on correctness bugs, data loss, RTDB or Worker rule defects, security defects, broken user workflows, and concrete production risks. Do not report stylistic preferences, lint-warning refactors, telemetry or documentation churn, speculative concurrency guards, or rare theoretical issues without a concrete real-user reproduction.

## Triage

A **diamond** is a verified issue with meaningful impact on correctness, data integrity, security, workflow, or production reliability. A **rock** is speculative, stylistic, redundant, impractical, or outside scope.

Approve P0, P1, and user-visible P2 defects with clear real-world impact. Decline or defer P3 findings, lint churn, micro-action telemetry, ultra-niche edge cases, speculative retry or locking plumbing, and unnecessary abstractions unless concrete evidence raises their impact. Keep remediation batches to six to eight high-signal fixes or fewer.

## Verification and completion

Before claiming completion, inspect the branch, worktree, diff, tests, build, guardrails, and relevant runtime behavior. For user-facing changes, open `/login` first, use prescribed accounts, and verify populated browser workflows at the affected viewports. Check capability parity, regressions, scope drift, dead paths, shared-file impact, and remaining risks. Follow applicable repository rules and specialized skills for design, mobile, announcements, observability, infrastructure, and release work.

Report what was learned, delegated, reviewed, accepted, declined, verified, and left uncertain. Do not create repository documentation, commit, push, or deploy without explicit authorization.

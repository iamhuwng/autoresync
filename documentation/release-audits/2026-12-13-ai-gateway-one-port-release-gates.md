# AI Gateway one-port release-gate audit

Date: 13 December 2026 (Asia/Bangkok)
Candidate branch: `feat/ai-gateway-one-port`
Candidate revision observed before this audit commit: `a75d9e087d798c1cf2f594195cdb316499fc14b0`

## Decision

**UNQUALIFIED for production publication.** The app-wide gateway implementation is present in the stacked branch, but the release sequence is still open. This record is evidence of release-gate analysis and local guardrail verification. It is not a deployment receipt and does not claim current production or qualification state.

## Evidence completed

- The release checker now maps changed AI callers to their required named gateway tasks.
- The release checker rejects changed migrated callers that still contain direct provider, browser-key, or cooldown imports.
- The release checker verifies that required gateway task IDs exist in the task registry before a Hosting assessment can pass.
- `node --test scripts/__tests__/release-check.test.mjs` passed all 76 tests in the candidate worktree.
- No Cloudflare Worker, Firebase, Hosting, or qualification mutation was performed by this audit.

## Live pull-request stack observed on 13 December 2026

- PR #383 is open, mergeable, behind `main`, and its seven checks are green.
- PR #384 is open, mergeable, behind `main`, and its seven checks are green.
- PR #385 is open, clean, mergeable, and its nine checks are green.
- PR #386 is open, clean, mergeable, and its nine checks are green.
- PR #392 is open, clean, mergeable, and its nine checks are green.
- PR #394 is merged into `feat/ai-gateway-thcs`. It has not by itself established a production deployment.

## Remaining release gates

1. Merge and verify PR #383, then merge PR #384 in stack order.
2. Apply the one-time `AiQuotaLedger` Durable Object migration floor while deploying the required Worker, and record the rollback floor version ID.
3. Merge and deploy gateway core before dependent callers, then perform authenticated health, switch, and legacy smoke checks.
4. Merge and deploy the answer-key Worker before any Hosting cutover.
5. Merge and deploy the THCS and app-wide Worker changes before Hosting.
6. Measure the maximum-size Vietnamese Reading fixture for Worker CPU and duration.
7. Deploy and read back the qualification gateway before the QA upload signer when authorized.
8. Retire raw provider routes and browser key paths only after rollback-eligible caller-retirement evidence exists.
9. Complete a source-keyed browser acceptance run. The earlier browser delegate did not produce verified evidence because the browser host was unavailable.
10. Record provider readback, artifact digests, rollback commands, and final per-workflow evidence in a follow-up release record before claiming completion.

The Deno relay replacement and its planned shutdown remain part of the migration boundary. Compatibility paths stay in place until the required caller-retirement evidence exists.

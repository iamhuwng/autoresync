# Track A production rollout · 2026-12-15

The rollout operator recorded the following provider readbacks for revision `6287be48647c5518647613be333c0bdc3c8bad2f`. This dated record does not attest to later provider state. Stabilization remains open.

The revision includes AI Gateway One-Port (#382–#404), Teacher View UI/UX Overhaul (#405–#426), release plumbing (#427), `course_materials` indexes and atomic `hardDeleteCourse` (#428), and notification bundle synchronization (#429).

## Snapshots and database rules

Outside the checkout, `C:\Users\Sanctuary\.luyentap\pre-rollout-backups\temp-a1437-2026-12-15\` holds these files. Local SHA-256 verification confirmed both digests.

| File | SHA-256 |
| --- | --- |
| `rtdb-pre-rollout.json` | `3b47232922768f4c063fa7ff508dd00a562ffb223e85135984f713c883f1ea02` |
| `rtdb-repo-check.json` | `2415c8dcd05493cb5a85c2c2086386acae1057128b91eff869ac96d1c36d7edc` |

For `temp-a1437`, RTDB rules moved from `d7fd68ee06c0bcdac3e1bf9b883367e7963f230bda9c6d00a754a400062d1544` (revision `cb4900694165077ef150774550bd952f8aeb8ea8`) to `4e5f5a89cad1b7b26328ead2f51073fc0a2fb0e9c20bf86ed05cae5ff83ccf5b`.

## Worker readbacks

Ellipses indicate supplied SHA-256 prefixes. The prior gateway version is ineligible for rollback.

| Service | Prior version | Live at rollout | Module and probe |
| --- | --- | --- | --- |
| `r2-backup-worker` | `976e9527-f245-425d-b3f8-9c6b64da8ed1` | `00f8ba69-2aed-45d2-ab98-67c9ad285b87` | `index.js` `6dacc416…`, OPTIONS 204 |
| `luyentap-notification-command` | `bbfb7164-3267-4c42-8214-52a92d043388` | `1ae6b0ab-ee18-4ff1-85f9-646a93269e92` | `notification-command-active.mjs` `62086d56…`, `notification-command-entry.js` `19064487…`, OPTIONS 204 |
| `luyentap-teacher-schedule` | `null` (bootstrap) | `d6c90014-0684-4b43-b7fc-8ae36c1a2464` | `teacher-schedule-worker.js` `5d97282c…`, both `secret_text` bindings verified, OPTIONS 204 |
| `r2-upload-signer` | `82e7f50e-cb48-4191-9e8e-4ba287fd5572` | `0c122e5b-26d7-462a-a5d3-e38325343647` | `worker.js` `cadcbd8a…`, OPTIONS 204 |
| `thcs-gemma` | `09d2b77a-03ec-40ff-b0c9-933a9b007325` (pre-migration) | `d4f5167e-c146-4a84-bb92-1dd3d4fad31b` | `4733b5e0…`, migration `v1-ai-quota-ledger`, `AI_QUOTA_LEDGER` → `AiQuotaLedger` |

Teacher Schedule bootstrapped with `teacher-schedule-runtime@temp-a1437.iam.gserviceaccount.com` and roles `studentAgendaRtdb` and `teacherScheduleFirestoreRead`.

## Step 3.4 · Homework result access

`node scripts/repair-homework-result-access.mjs --project temp-a1437` scanned 154 records. The apply created 40 Writing receipts and repaired 35 non-Writing records across 88 paths with zero conflicts. The subsequent dry-run found zero remaining repairs, 102 authorized and 8 unchanged skipped exclusions.

## Step 3.5 · Hosting

CI run `49544935628` published [kahut1](https://kahut1.web.app) from prior version `438a2113ca63f902` (`495efb3e…`) to `projects/temp-a1437/sites/kahut1/versions/b0b211477054bf8f`. The 532-file manifest read back as SHA-256 `d353270a263eb5b4c68323eef17e43fd4b5b67c7ec8a8ec9731adab1b89e3263`.

## Recovery options

Follow [release safety](../system/release-safety.md) with fresh authorization and provider drift checks. **Roll Hosting back first and verify the restored version before any Worker rollback.**

```powershell
firebase hosting:clone temp-a1437:kahut1@438a2113ca63f902 temp-a1437:kahut1:live --project temp-a1437
```

Select only the affected service from the following alternatives. Verify traffic, bindings, module hash and probe after recovery. Teacher Schedule has no prior version. Roll forward from an approved fixed commit with `npm run deploy:worker -- luyentap-teacher-schedule`.

```powershell
node scripts/tooling-where.mjs --exec r2-wrangler versions deploy 976e9527-f245-425d-b3f8-9c6b64da8ed1@100% --config r2-backup-worker/wrangler.toml --message rollback:976e9527-f245-425d-b3f8-9c6b64da8ed1 --yes
node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy bbfb7164-3267-4c42-8214-52a92d043388@100% --config cloudflare/wrangler.notifications.jsonc --message rollback:bbfb7164-3267-4c42-8214-52a92d043388 --yes
node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy 82e7f50e-cb48-4191-9e8e-4ba287fd5572@100% --config cloudflare/wrangler.jsonc --message rollback:82e7f50e-cb48-4191-9e8e-4ba287fd5572 --yes
```

**Never restore the pre-migration gateway version.** The uploaded behaviour-free revision `5a0bd540` retains the migration and provides eligible target `f0148437-f752-45d2-b83d-b797b3c0e827` (`fb3e63a8…`). On return to the gateway run authenticated `POST /ai/keys/reconcile`.

```powershell
node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy f0148437-f752-45d2-b83d-b797b3c0e827@100% --config cloudflare/wrangler.thcs-gemma.jsonc --message rollback:f0148437-f752-45d2-b83d-b797b3c0e827 --yes
```

For rules recovery, use a clean checkout of `cb4900694165077ef150774550bd952f8aeb8ea8`, run `node scripts/deploy-firebase-rules.mjs --only database --allow-non-main` and compare the prior digest. Rules recovery leaves repaired data in place.

## Open stabilization gates

- An authenticated operator must exercise `POST /ai/run` (`answerKey.parse` / `ai.status`) on https://kahut1.web.app and record maximum-size Reading V2 duration and `cpuTime <= 10ms`.
- Defer AI Gateway caller-retirement gates #6–#7 until after bake.

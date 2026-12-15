# Upload And Storage Authority

Status: Active
Last Updated: 2026-12-16
Owner: Frontend Platform

## Decision

All active user-facing platform uploads use Cloudflare R2 (`R2_BUCKET=kahoot-media` for general media and private `LISTENING_AUDIO_BUCKET=luyentap-listening-audio-private` for Listening audio), alongside BYO Backblaze B2 external audio credentials and `luyentap-book-pdf-prod` for Book PDF delivery.

Google Drive is obsolete across all product features. It is not an approved upload, import, streaming, playback, validation, or compatibility path.

Retired-feature authority: `documentation/architecture/retired-features-current-state.md`.

Required product truth:

```text
new uploads -> Cloudflare R2
Google Drive -> obsolete implementation residue
```

## Browser Endpoint Policy

### Listening private storage correction, October 28, 2026

Listening audio uses the dedicated `LISTENING_AUDIO_BUCKET` binding to
`luyentap-listening-audio-private`. Its managed public domain is disabled and
it has no custom domains. The Worker selects this binding once for Listening
authoring, upload-session grants and authorized delivery; a missing binding
fails closed. The shared `R2_BUCKET=kahoot-media` still owns other uploads.

Stored audio URLs identify objects; they are not a public playback contract.
Teacher preview and student playback use asset identity and authorized Worker
delivery. Copy existing Listening objects under their unchanged keys, verify
their bytes, then activate the private binding before removing shared public
copies. Preserve version/asset IDs and retained text. Only `temp/listening/`
expires after one day; durable audio has no bucket expiry. Preserve the provider's
seven-day incomplete multipart-upload cleanup rule.

This correction is deployed; the October 28/29 Listening release audit records
the provider versions and live acceptance. Fresh uploads and committed assets
both receive the existing ten-minute authorized owner preview. After public copies are removed,
rolling back the Worker alone cannot restore playback; recovery must preserve
the private binding and its objects.

Decision date: 2026-07-07

Firebase Hosting serves the static React application. It is not the upload backend and it does not proxy Listening/R2 upload traffic.

Current production frontend:

```text
Firebase project: temp-a1437
Hosting target: kahut1
Hosting URL: https://kahut1.web.app
Custom domain: https://hocthem.net
```

Current upload/listening Worker:

```text
Cloudflare Worker: r2-upload-signer
Worker URL: https://r2-upload-signer.iamhuwng.workers.dev
```

All browser app builds, including local Vite runs and Firebase Hosting builds, must use the deployed Worker URL for R2 upload, Listening authoring, upload-session, live-delivery, solo-delivery, and result-review delivery calls unless an explicit non-local replacement Worker URL is intentionally supplied for a controlled test.

The browser app must not fall back to `http://localhost:8787`. That local Worker URL is obsolete for app/runtime configuration. It may remain only in Worker-local contract tests, e2e fixtures, or manual Worker development notes that are clearly scoped to local Worker testing. Real users opening Firebase Hosting resolve `localhost` to their own computer, so a hosted bundle containing `localhost:8787` would break uploads for them.

The 2026-07-07 teacher-lobby upload incident confirmed the failure mode: the Audio step surfaced `Failed to upload audio file. Please try again.` because the app targeted `http://localhost:8787`, nothing was listening there, and local Wrangler/workerd could not run on this Windows ARM64 machine (`Unsupported platform: win32 arm64 LE`). Remote Worker CORS accepted `http://localhost:5173`, so the approved repair was to use the deployed Worker endpoint everywhere in browser app configuration.

Current app endpoint source owners:

- `src/services/r2WorkerEndpoint.ts` owns `DEFAULT_R2_UPLOAD_WORKER_URL`.
- `src/services/r2UploadClient.ts` resolves `VITE_R2_UPLOAD_WORKER_URL`, then falls back to the deployed Worker.
- `src/features/assessment/listening/authoring/listeningAuthoringWorkflow.ts` resolves `VITE_LISTENING_AUTHORING_WORKER_URL`, then `VITE_R2_UPLOAD_WORKER_URL`, then the deployed Worker.
- Listening upload-session, live-delivery, solo-delivery, and result-review clients must follow the same deployed-default policy.

Required browser env values for local dev and Firebase Hosting builds:

```env
VITE_R2_UPLOAD_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_AUTHORING_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_UPLOAD_SESSION_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_LIVE_DELIVERY_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_SOLO_DELIVERY_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_RESULT_REVIEW_DELIVERY_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
```

See `documentation/architecture/firebase-hosting-worker-endpoint-policy.md` for the shorter operational rule.

## Current Upload Authority

`src/services/r2Storage.ts` is the shared upload service for active audio, image, avatar, book-cover, course-announcement, and editor upload flows.

Image upload methods return only after the Worker has moved the object from `temp/images/` to durable `images/`. Callers persist the returned URL directly. Avatar, book-cover, and announcement intents already write to permanent prefixes; Listening audio keeps its separate upload-session lifecycle.

On 2026-09-29, `r2-upload-signer` version `2f197f52-4cc8-4832-8b07-3f3cce193f5f` became active at 100% to allow the `https://hocthem.net` origin. Firebase Hosting version `baea5acc15ab043d` deployed the shared durable-image service asset. On 2026-09-30, a later Hosting release built from the then-live source baseline deployed the Reading V2, Listening question-image, and legacy diagram picker migrations. Both `https://kahut1.web.app` and `https://hocthem.net` served `index-BNNU63mU.js` after that release. Hosted browser uploads completed through authorize, upload, and move for Writing charts, Listening question images, Reading V2 image blocks, and Reading V2 diagrams.

Listening authoring uploads audio through `r2StorageService.uploadAudioReplacement(...)`. Listening save/publish preserves the R2 temp-to-permanent lifecycle through `src/features/assessment/listening/authoring/listeningAuthoringWorkflow.ts`. Legacy public R2 audio reads and first-edit freezing remain read-only compatibility boundaries; broad migration and private-delivery cutover are deferred to the approved Listening follow-up contracts.

No active UI import of `src/services/googleDrive.js` was found during the 2026-06-19 source audit.

### Deployed Upload Worker & Spark-Tier Backend Routing

Live production Worker deployment versions and active bindings are tracked in the current production rollout audit ([`documentation/release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md`](../release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md)) rather than hardcoded as point-in-time UUIDs here.

Firebase project `temp-a1437` intentionally remains Spark-tier. When a Listening storage or authoring capability needs trusted backend authority that Spark-tier Firebase cannot provide, the approved production alternative is Cloudflare Worker + Firebase RTDB REST + Cloudflare Worker secrets.

| Need | Approved route while Spark-tier is intentional |
| --- | --- |
| Firebase Auth identity | Browser obtains Firebase ID token; Worker verifies it before any trusted mutation. |
| RTDB browser access | Browser reads/writes only where RTDB rules explicitly permit owner-scoped access. |
| Trusted canonical mutation | Cloudflare Worker writes through Firebase RTDB REST using Worker-held service credentials. |
| Backend secrets | Cloudflare Worker secrets/bindings, not Firebase Secret Manager. |
| Object storage | Cloudflare R2 (`R2_BUCKET=kahoot-media`, private `LISTENING_AUDIO_BUCKET=luyentap-listening-audio-private`) and BYO Backblaze B2 external audio. |
| Scheduled/reconciliation work | Cloudflare Worker scheduled/cron-style owner or approved local planner until separately deployed. |

Firebase Functions, Cloud Functions, Firebase Secret Manager, and Blaze-only scheduled backend paths are not production targets unless the product owner explicitly reverses the Spark-tier constraint. Retained `functions/src/**` modules are shared TypeScript core imported by Cloudflare Workers and tests, not Firebase Functions deployment targets.

### Lifecycle Security Invariants

Before adding any durable cleanup or standalone delete capability:

1. preserve the deployed S0 upload/move security contract (Firebase ID token auth, exact CORS origins, opaque HMAC grants, replay ledger, rate limiting, and 50 MB per-file ceiling);
2. require authenticated teacher/service identity for lifecycle operations;
3. validate owner, upload session, asset ID, retained references, allowed prefix, and operation;
4. reject arbitrary client-provided destination/delete keys;
5. scope CORS to approved application origins;
6. add negative tests proving cross-owner upload, move, overwrite, cleanup, and delete are denied;
7. prove cleanup cannot delete referenced audio and can recover safely after rollback/version-pin events.

## Listening Audio Retention Contract

Approved policy:

- keep audio referenced by a successfully saved draft;
- keep audio referenced by a published test, retained revision, or retained result contract;
- delete abandoned, replaced, failed, cancelled, and never-saved uploads;
- delete durable audio only after every retained reference is gone.

Upload alone does not create a retention right. An asset becomes durable only after the owning draft or published record saves successfully.

### Object States

```text
temp -> committing -> committed -> pending-delete -> deleted
```

- `temp`: upload completed, but no durable draft/test reference exists.
- `committing`: server is promoting the object during a save operation.
- `committed`: at least one saved draft, published test, retained revision, or retained result references the asset.
- `pending-delete`: no retained reference remains; object waits through a rollback grace period.
- `deleted`: object and registry tombstone cleanup completed.

### Key Strategy

New audio objects must use opaque immutable asset IDs.

```text
temp/listening/{ownerId}/{uploadSessionId}/{assetId}-{sanitizedFileName}
assessment-assets/listening/{ownerId}/{assetId}/{sanitizedFileName}
```

Rules:

- do not use teacher-provided titles as object identity;
- do not overwrite a committed object before a draft/test save succeeds;
- replacement uploads receive a new `assetId`;
- publish may reuse the same committed asset instead of copying bytes again;
- URLs are derived output, not object identity.

### Save And Commit Sequence

Draft save and publish use an idempotent asset-commit operation:

1. Validate authenticated owner, upload session, asset type, size, MIME type, and temp key.
2. Copy the temp object to its immutable durable key.
3. Verify durable object presence and expected metadata.
4. Write the saved draft/test record and asset reference.
5. Mark the asset `committed`.
6. Delete the temp source after durable state succeeds.

R2 and Firebase cannot provide one cross-system transaction. The asset registry and cleanup reconciler must repair partial states:

- durable object copied but DB save failed -> delete after unreferenced grace period;
- DB record written but finalization response lost -> retry commit idempotently;
- temp deletion failed -> prefix lifecycle rule deletes it later;
- repeated save request -> return the existing committed asset.

### Replacement Safety

Replacing audio must never mutate the currently saved asset before the new save succeeds.

Required sequence:

1. Upload replacement to a new temp key.
2. Keep current draft/test reference unchanged.
3. Commit replacement asset.
4. Save the new asset reference.
5. Remove the old reference only after save success.
6. Mark old asset `pending-delete` only when no other retained reference exists.

Cancelling or failing replacement leaves the saved audio unchanged. Replacement completion returns terminal state so a later replacement can start only after success, failure, or cancellation has resolved.

### Reference Registry

Implementation must maintain trusted asset metadata, either in a dedicated secured node or an equivalent indexed manifest:

```text
media_assets/{assetId}
  ownerId
  key
  kind
  state
  checksum
  size
  mimeType
  createdAt
  committedAt
  lastReferencedAt
  references/
    drafts/{draftId}
    tests/{testId}
    revisions/{revisionId}
    results/{resultId}
```

> Superseded by approved B2 Option B on 2026-06-20: the generic `tests/{testId}` and `revisions/{revisionId}` retained-reference examples above are historical. The binding reference contract is below.

```text
media_assets/{assetId}/references/drafts/{draftId}
media_assets/{assetId}/references/versions/{versionId}
media_assets/{assetId}/references/tests/{testId}
media_assets/{assetId}/references/results/{resultId}
media_assets/{assetId}/references/assignments/{assignmentId}
media_assets/{assetId}/references/sessions/{sessionId}
```

Rules:

1. `references/drafts/{draftId}` covers both `listening_authoring/drafts/{draftId}` and `listening_authoring/revision_drafts/{draftId}`; the reference record identifies the source record type/path.
2. `references/versions/{versionId}` is the canonical retained published-version reference.
3. `references/tests/{testId}` is legacy frozen version-1 compatibility only and is not created for new post-cutover versions.
4. Results, assignments, and sessions retain explicit immutable version authorization; knowing a test or asset ID alone grants no access.

If a new RTDB node or Firestore collection is used, implementation must add ownership rules, backup coverage, restore behavior, and emulator-backed rule tests under `documentation/rules/infrastructure.md`.

### Cleanup Policy

Cleanup uses two independent controls:

1. R2 prefix lifecycle:
   - apply expiration only to `temp/`;
   - default target: one day after upload;
   - never apply temp expiration rules to committed asset prefixes.
2. Metadata-driven durable cleanup:
   - process bounded, checkpointed batches;
   - delete only assets in `pending-delete` with zero retained references;
   - default rollback grace period: seven days;
   - re-check references immediately before deletion;
   - make deletion idempotent;
   - record reason, asset ID, owner ID, key, and timestamps.

Cloudflare documents prefix-scoped R2 object lifecycle rules and day-based expiration at:

- `https://developers.cloudflare.com/r2/buckets/object-lifecycles/`

Lifecycle expiration is a safety net for temp objects. It is not sufficient for durable reference cleanup.

### Required Cleanup Triggers

**Released Listening policy, 2026-10-27:** temporary upload cleanup uses the
existing provider `temp/` one-day object-age rule. Saved audio is verified under
`assessment-assets/listening/` before its canonical reference is committed.
Abandoned, cancelled or late-finishing uploads therefore expire asynchronously;
immediate server-side cancellation/deletion is not a completion guarantee.
Do not port PR #151's writer reservations, restore fencing or scheduled sweep
to provide that optimization. This decision does not enable durable-asset
garbage collection.

- upload abandoned without save -> temp lifecycle expiry;
- Listening upload cancelled -> temp lifecycle expiry; immediate deletion is not guaranteed;
- other uploads cancelled -> best-effort immediate temp delete, then lifecycle fallback;
- upload failed partway -> incomplete upload cleanup/lifecycle;
- replacement cancelled or save failed -> new temp object expires; old committed asset stays;
- draft deleted -> remove draft reference, then schedule deletion if reference count is zero;
- published test deleted or superseded -> remove only that reference; preserve asset while another retained record references it;
- save/publish rollback -> reconcile registry and object state before user-visible success;
- duplicate retry -> do not create duplicate durable objects.

### Security And Observability

- browser code must not receive unrestricted delete authority;
- trusted backend validates owner and canonical asset ID before move/delete;
- delete operations accept asset IDs, not arbitrary client-provided R2 keys;
- upload and move operations also require authentication, ownership validation, and prefix allowlists;
- lifecycle cleanup must preserve the deployed S0 upload/move authorization boundary and add separate trusted delete/cleanup authority;
- cleanup logs must not contain signed URLs, secrets, or raw file contents;
- metrics must include temp object age, commit failures, orphan candidates, deletion failures, reclaimed bytes, and assets blocked by live references.
- Task 4.15 local metrics sink is `media_asset_metrics/{metricEventId}`. Current local schema fields are `schemaVersion`, `metricEventId`, `createdAt`, `ownerScope`, `assetId`, `operation`, `outcome`, `reasonCode`, `stateBefore`, `stateAfter`, `sizeBytes`, `durationMs`, `attemptCount`, `runId`, `budgetName`, `budgetValue`, `thresholdName`, `thresholdValue`, and `stopAction`. Current RTDB rules also cover `media_asset_events/{eventId}` and `media_asset_sweeps/{sweepId}` with browser writes denied and no secret/raw-content fields allowed.
- Threshold detection is human dashboard review in the no-deploy Task 4 packet. Responsible role is `Frontend Platform / IELTS Assessment storage owner`; cadence is daily during internal and selected-teacher rollout and before each cohort expansion; evidence location is `media_asset_metrics/{metricEventId}` plus Task 4.15/5.21 findings.
- Default acceptable new untracked-draft-audio count is zero. The 2026-06-27 product-owner accepted-risk statement accepts only the known untracked permanent Listening audio baseline as legacy risk: tracked registry audio `1 object / 10 bytes`, known untracked permanent audio `2 objects / 50 bytes`, and new untracked draft audio `0 objects / 0 bytes`.

## Obsolete Source Residue

The following source references remain implementation residue, not supported product behavior:

- `src/services/googleDrive.js`
- `src/services/googleDrive.d.ts`
- `src/services/googleDriveAudio.ts`
- Google Drive branches in `ListeningTestBuilder.tsx` and `AudioPlayer.tsx`
- `DeprecatedAudioBadge` Google Drive handling
- Google Drive environment fields and comments
- stale `google-drive-audio`, `google-sign-in`, and Google Sign-In feature labels

Do not preserve, extend, test as a supported feature, or use these paths for new work. A separate cleanup task must inventory data dependencies and remove obsolete implementation safely.

## Approved Upload Session Transition Ownership

Decision reference: `PRD-0055-PACKET-1J-B1-B2-APPROVAL-2026-06-20`.

`PRD-0056A Listening Upload Session Bridge` owns backend-issued `uploadSessionId`, backend-issued `assetId`, upload-session bootstrap, and transition to:

```text
temp/listening/{ownerId}/{uploadSessionId}/{assetId}-{sanitizedFileName}
```

Transition rules:

1. PRD-0056 S0 may keep `temp/listening-audio/{uid}/...` only as a temporary compatibility prefix for non-bridge callers.
2. Bridge-enabled callers use only `temp/listening/...`.
3. Existing old-prefix temp objects are not renamed or migrated; they expire through temp lifecycle cleanup.
4. PRD-0058 consumes bridge-issued identities and owns durable registry, commit, reference, cleanup, reconciliation, backup/restore, and delivery behavior.
5. The bridge must not modify `r2-backup-worker/**`; Reading V2 trusted submit and homework assignment routes remain protected.

Current deployed packet status, 2026-06-27:

1. PRD-0056A source, deployed Worker, deployed RTDB rules, Worker secrets by name, local/emulator proof, deployed/current proof, proof-object cleanup, and recovery rehearsal are all current for the Worker-only bridge.
2. The deployed proof found and corrected two live-only runtime gaps: unbound Worker `fetch` in the Firebase REST repository and missing empty-map fields from RTDB. Regression tests now cover both.
3. The Worker bridge source was split into `listening-upload-session-contract.ts` so `listening-upload-session*.ts`, `worker.js`, and `src/services/r2Storage.ts` remain within the PRD-0056A file-size contract.
4. Historical snapshot before the 2026-06-29 authority-unblock gate: Task 4.2 foundation gate/baseline preservation, Task 4.3 scope confirmation, the local Task 4.4/4.5 registry-foundation packet, the local Task 4.6/4.7/4.8 lifecycle/commit packet, the local Task 4.9/4.10/4.11/4.12/4.13/4.14 safety packet, the local Task 4.15 metrics/accepted-risk packet, the local Task 4.16 rollback-controls packet, Task 4.17 focused proof, Task 4.18 independent verification, Task 4.19 parent acceptance, parent Task 4.0, Task 5 Batch A, Task 5 Batch B, and Task 5 Batch C were recorded complete locally after corrective unblock proof with no deployment, cleanup execution, production alerting, private delivery, Task 5.16+ work, staging, commit, push, or remote-state mutation.
5. Superseding current status, 2026-06-29: Task 5.9 is reclosed after executable PRD-0057 RTDB emulator proof passed 5/5 with the process-local Temurin JDK. Task 5.16 through Task 5.19 are complete locally after the Batch E precondition correction added trusted discard/restore and published archive UI wiring, keyboard/lifecycle-pending proof, one repository-backed create-to-archive integration sequence, and parser regression repair. Task 5.20 through Task 5.23 and parent Task 5.0 are complete locally after focused authoring/service/rules reruns, browser/a11y teacher desktop/tablet proof, mutation-kill probes, internal-fixture rollout metrics, and independent clean re-review. Later 2026-06-29 proof deployed the Spark-safe PRD-0057 Worker backend, deployed current RTDB rules, configured Worker authoring secret by name, and passed a single selected-teacher Worker HTTP proof on version `34970bd6-feb7-4520-87f1-fa6341dc0ba0`; write flag was disabled afterward. No cleanup execution, production alerting, private delivery cutover, natural browser UI write proof, wider cohort rollout, solo/homework runtime, live runtime, `AudioPlayer.tsx`, Google Drive behavior, staging, commit, or push occurred.

## Documentation Rule

Current docs must describe uploads as R2-only.

Historical documents may retain original Google Drive text only when they carry an explicit notice that:

- the text is historical;
- Google Drive is fully obsolete;
- the text is not current product or architecture authority;
- implementation cleanup is deferred to a separate task.

## Related Authority

- `documentation/tasks/0018-prd-unified-audio-architecture.md`
- `documentation/tasks/tasks-0018-prd-unified-audio-architecture.md`
- `documentation/architecture/ielts-reading-v2-listening-unification.md`
- `tasks/0055-prd-ielts-reading-v2-listening-unified-assessment-platform.md`
- `tasks/0056a-prd-listening-upload-session-bridge.md`

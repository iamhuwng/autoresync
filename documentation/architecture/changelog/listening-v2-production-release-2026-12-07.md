# IELTS Listening V2 Production Release & Legacy Text-Mode Retirement

- **Changelog ID:** `CL-20261207-LISTENING-V2-PRODUCTION-RELEASE`
- **Date:** 2026-12-07
- **Area:** IELTS Listening V2 / Studio / Student Runtime / AI Import / Worker / RTDB Rules
- **Type:** Added / Changed / Removed
- **Canonical Architecture Doc:** [IELTS Listening V2 Architecture](../listening-v2-architecture.md)

## Summary

Shipped the complete **IELTS Listening V2 (LisV2)** feature family to production (`https://hocthem.net` / `https://kahut1.web.app`), retired legacy Listening text-mode authoring and `parseListeningQuestionText` while preserving legacy Listening image-mode, and followed up with cross-browser Brave/Safari CSS hardening, a floating Audio Settings popover, 4-part transcript import, instant Studio entry optimizations, and the **Listening V2 Master-as-Collection Editor (`ListeningV2MasterEditModal`)** with Reading V2 parity.

## Merged Pull Requests & Commits (`main`)

| PR | Commit (`main`) | Scope |
| --- | --- | --- |
| PR #363 | `0253fef588ca9d3a4ec37378b56ea91a02b24aa8` | Full IELTS Listening V2 release: canonical schema/grader/projection, 2-Column Ambient Editorial Studio + 13 Tiptap-backed task editors, Master & Listening Parts library/clone/archive/restore/upgrade-ref, External + In-App Cloudflare Workers AI import, Inspera-aligned Student Runtime + Highlight & Notes, `ListeningV2ReviewContentAdapter`, Worker custom-claim endpoints, RTDB rules, `r2-backup-worker` coverage, and legacy Listening text-mode retirement. |
| PR #365 | `19a497996dc7afdef9d7822f67f714b9c10eaf4c` | Cross-browser & Safari CSS audit (`any-hover`/`any-pointer`, zero Level-4 range queries, zero standalone `scale`/`translate`/`rotate`, `-webkit-backdrop-filter`, `100vh`+`100dvh`, `ListeningV2CrossBrowserCss.test.ts`), portal-mounted floating Audio Options `AnchoredPopover` redesign, and strict 4-part Transcript Import (`lisv2-transcript-multi-v1` + multi-part plain script). |
| PR #366 | `e1dcec4304fb30442494a0296b582b1c89c658d9` | Parallelized Studio `metadata` + `draft` RTDB load (3 → 1 blocking round-trip), background published-version hydration, and Teacher Lobby / Listening Parts hover/focus bundle prefetch. |
| PR #367 | `9c4aec1e8cb22ce33000630776885727f3116d58` | Replaced the Studio loading skeleton with a minimal centered 12-spoke macOS-style radial activity indicator (`120 ms` anti-flash delay). |
| PR #368 | `d503704ebcf4b838a5772cc670f529b03bb559e0` | Published canonical `listening-v2-architecture.md` and production release changelog; updated active authority docs and `AGENTS.md`; marked historical LisV2 plans superseded and legacy Listening text-mode docs retired. |
| PR #369 | `e6f5b9ef72ef6978869c67918e38fccbfc091feb` | Added the Listening V2 **Master-as-Collection Editor (`ListeningV2MasterEditModal`)** with Reading V2 parity (metadata/visibility, Part reorder/add/swap/remove/upgrade/clone/restore, broken-ref repair, numbering review, draft reopen + pending visibility, explicit post-`upgrade_ref`/missing-draft rebase, collection-draft Resume & direct Studio URL handoff), plus `r2-upload-signer` publish/package hardening (cross-Master `sourceSlot` preservation, strict collection pin reuse, idempotent `Part N:` subtitle normalization). |

## Recorded Release Outcomes (Production — 2026-12-07)

| Surface | Status | Live Identifier / Version | Prior Version (Rollback) |
| --- | --- | --- | --- |
| Firebase RTDB Rules (`temp-a1437`) | VERIFIED | Deployed from `0253fef5` (unchanged in PR #369) | SHA-256 `aec35497c1f86b033a2349623c5604330ca1c8d0e8f557f80b25a070f1fe9733` |
| Cloudflare Worker `r2-upload-signer` | VERIFIED | `82e7f50e-cb48-4191-9e8e-4ba287fd5572` (100%, `main` `e6f5b9ef`) | `fc077894-638d-4a8f-b1db-5bff63cb6f3e` (earlier `6e35fe2f-92b2-44a5-a49d-2e5e03d071ef` / pre-LisV2 `c29bd036`) |
| Cloudflare Worker `r2-backup-worker` | VERIFIED | `16e654b3-993a-4cb7-ba07-8baf5b321642` (100%) | `482d57b8-3369-4624-ac67-241cc73d7b0f` |
| Firebase Hosting (`kahut1.web.app` / `hocthem.net`) | VERIFIED | `projects/temp-a1437/sites/kahut1/versions/16b8d4360926f2ee` (`main` `e6f5b9ef`, run `#47842803717`, manifest SHA-256 `0cc76c48605725827698986759cd8e4f7b5bafc7ad3c43b933ee4ccc2e80e5cd`) | `c23ea6a4b7a28246` (`9c4aec1e`, run `#47809221809`; pre-LisV2: `200812ff4a2fa31f`) |

## Retired / Superseded Documentation

- **Retired:** Legacy Listening text-mode authoring & parser paths (`parseListeningQuestionText`, `listening.parser.ts`, text-mode builder steps) marked obsolete in [retired-features-current-state.md](../retired-features-current-state.md), [listening-authoring-editor.md](../listening-authoring-editor.md), [LISTENING_BUILDER_IMPROVEMENTS.md](../../LISTENING_BUILDER_IMPROVEMENTS.md), [listening-parser-dependency-analysis.md](../../migration/listening-parser-dependency-analysis.md), and matching `documentation/legacy-reference/` records.
- **Superseded (Historical Blueprints):** [listening-v2-master-and-parts-plan.md](../listening-v2-master-and-parts-plan.md), [listening-v2-studio-redesign-plan.md](../listening-v2-studio-redesign-plan.md), [listening-v2-ai-import-plan.md](../listening-v2-ai-import-plan.md), and [lisv2-inspera-listening-ui-ux-research.md](../../design/lisv2-inspera-listening-ui-ux-research.md) marked **Implemented & Live** and cross-linked to [listening-v2-architecture.md](../listening-v2-architecture.md).

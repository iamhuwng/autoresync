# Zalo capability spike

**Checked:** 2026-11-26

**Result:** The personal-use route to validate first is the official Zalo Bot Platform Basic plan. It is separate from Zalo Official Account services. The public documentation supports a bounded pilot, while group availability, proactive delivery, and scale still require account-level testing.

## Public documentation evidence

| Capability | Evidence observed | Source |
|---|---|---|
| Bot Basic plan | Zalo describes Basic as free, suitable for personal needs and test projects, with up to 3 bots, 50 users per bot, 3,000 messages per month, and interaction with 3 chat groups in beta. | [Zalo Bot Platform](https://bot.zapps.me/) |
| Ordinary group onboarding | Zalo documents inviting a Bot to an existing group, requiring group-owner confirmation. A group interaction exposes `chat.id`, which the Bot can use when sending a response. | [Bot group interaction](https://bot.zapps.me/docs/build-bot-interaction-with-group/) |
| Bot delivery API | Zalo documents `sendMessage` with a `chat_id` representing a user or conversation. | [Bot sendMessage](https://docs.zaloplatforms.com/docs/BOT/apis/sendMessage) |
| Private Bot identity | The Bot creation flow documents student-initiated interaction and retrieving updates before sending a reply. The pilot must verify the exact private-chat consent and proactive-send behavior. | [Create a Bot](https://docs.zaloplatforms.com/docs/BOT/create_bot) |

## Account-level validation still required

- Create a Bot Basic bot through Zalo Bot Manager.
- Invite the Bot to a teacher-controlled ordinary Zalo group and confirm the group-owner approval flow.
- Trigger a permitted group interaction and record the returned `chat.id`.
- Test whether the backend can send the assignment announcement proactively after the group connection is established.
- Have each pilot student initiate a private Bot interaction and confirm the consent and linking flow.
- Test whether scheduled private sends are accepted after the student interaction.
- Confirm the Basic limits against the pilot group size and message volume.

## Personal-account route recorded for comparison

Community libraries such as `zca-js` can sign in with a personal Zalo account and expose group messaging operations. The library explicitly warns that using it violates Zalo policy and may disable the account. Zalo's own help page lists automated accounts, third-party tools, and abnormal activity among temporary-disable causes. This route remains research-only and is excluded from the product pilot.

- [zca-js introduction](https://zca-js.tdung.com/vi/get-started/introduction)
- [Zalo temporary account disablement](https://help.zalo.me/huong-dan/chuyen-muc/quan-ly-tai-khoan-zalo/loi-thuong-gap/tai-khoan-zalo-bi-tam-thoi-vo-hieu-hoa/)

## Local pilot preparation

- Three pilot student fixtures represent a Zalo-linked early submitter, a Zalo-linked unsubmitted student, and an email-only student.
- The checked-in allowlist is deny-by-default, targets only the spare Firebase project, permits `sky4@hocthem.net`, `sky5@hocthem.net`, and `sky6@hocthem.net`, and blocks `@test.com` plus `student@test.com`.
- Bot user and group identifiers remain empty until the controlled Bot test is complete. An unconfigured destination is denied.
- The local emulator path still needs Java 21 or newer because the installed Firebase CLI rejects Java 8.

## Evidence boundary

This spike verifies public Bot documentation and local safety preparation. It does not claim that the Bot is enabled for the intended account, that beta group support is available, that proactive private messages are accepted, or that a message was delivered to a real recipient.

## Local account-validation harness (added 2026-11-26)

`npm run zalo:pilot` (`scripts/zalo-bot-pilot.mjs`) runs the account-level checks against the documented Bot API (`https://bot-api.zaloplatforms.com/bot<TOKEN>/<method>`, POST JSON). It is a development harness, not the product notification path.

- **Token:** `ZALO_BOT_TOKEN`, or `ZALO_BOT_TOKEN_FILE` pointing at a file outside the repo. The token is redacted from every error and is never printed.
- **`whoami`** calls `getMe` to confirm the Bot is reachable.
- **`listen [--rounds N] [--timeout S]`** long-polls `getUpdates` and prints each new `chat.id`, `chat_type` and sender id. Message text is discarded. `getUpdates` does not work while a webhook is set.
- **`send --kind zalo-user|zalo-group --chat-id <id> --text "..."`** is a dry run by default and needs `--confirm` to send. The chat id must already be in `config/pilot-destination-allowlist.json` under the matching kind, so a private id cannot be used as a group and vice versa. Success is reported as `ACCEPTED`, which is not proof of delivery.

Validation sequence:

1. Create the Bot Basic bot and store its token locally. Run `npm run zalo:pilot -- whoami`.
2. Start `npm run zalo:pilot -- listen --rounds 20`. Invite the Bot to the controlled group, complete the owner confirmation and post a message there. Then have `sky4` and `sky5` each message the Bot privately.
3. Add the observed group id to `zaloGroupIdAllowlist` and the consented private ids to `zaloUserIdAllowlist`.
4. Wait until no message has come in for a while, then send unprompted with `send ... --confirm` to the group and to each private chat. Record `ACCEPTED`, or the rejection code (`422` means the Bot may not send to that chat).
5. Repeat step 4 after a delay (for example the next day) to test whether a scheduled proactive send still works.

As of this entry no real Bot token has been used and no message has been sent.

## Live account-validation results (2026-12-06)

Ran against the registered **Bot Basic** bot (`Bot Hỗ trợ Hocthem`, account `bot.RrpnqyLS`, id `32747877185603815`, `account_type: BASIC`, `can_join_groups: true`) from clean worktree `C:\repos\hocthem-wt-zalo-notifications` on branch `feat/zalo-homework-notifications`:

- **`whoami` (`getMe`):** Passed (`BOT_REACHABLE`).
- **Webhook conflict confirmed:** A placeholder webhook (`https://hocthem.ney`) was initially configured; `deleteWebhook` cleared it so `getUpdates` long-polling worked cleanly.
- **Live event capture (`getUpdates`):**
  - Earlier messages sent before an active poller was listening returned `408 Request timeout` (empty); live long-polling captured both chats immediately once messages were sent while listening.
  - Observed private chat: `chat_type: PRIVATE`, `chat.id: 0963f6f23dbad4e48dab` (`event_name: message.text.received`).
  - Observed ordinary group chat: `chat_type: GROUP`, `chat.id: zgr-e050696aa3074a591316` (`event_name: message.text.received`, triggered after inviting the Bot and mentioning it in the group).
- **Allowlist updated:** Added both observed IDs to `config/pilot-destination-allowlist.json`; `npm run pilot:check` reports `READY` (`emailCount: 3`, `zaloUserCount: 1`, `zaloGroupCount: 1`) and all 24 Node pilot/provisioning tests pass.
- **Immediate post-interaction sends (`send --confirm`):**
  - Private (`zalo-user`, `0963f6f23dbad4e48dab`): `ACCEPTED` (`messageId: d013192a5cd87f8126ce`).
  - Group (`zalo-group`, `zgr-e050696aa3074a591316`): `ACCEPTED` (`messageId: 37181cec591e7a472308`).
- **Still pending before full sign-off:**
  - Optional second private student test account (`sky5`) and any minor-account behavior check if applicable.

## Delayed 24h+ proactive send results (2026-12-07)

Ran >24 hours after the 2026-12-06 interaction with no preceding user or group message:

- **Private (`zalo-user`, `0963f6f23dbad4e48dab`):** `ACCEPTED` (`messageId: 2e691abc8f7aad23f46c`).
- **Group (`zalo-group`, `zgr-e050696aa3074a591316`):** `ACCEPTED` (`messageId: 8a0e6351f797d5ce8c81`).
- Neither chat returned `422`; Bot Basic accepted unprompted delayed sends to both the consented private chat and the onboarded ordinary group. Visual delivery confirmation in Zalo remains separate from API acceptance.

## Post-PRD-0064 Student Surface Reference (2026-12-09)

Following PRD 0064 (`cb490069`), the student-facing Zalo private connection, disconnect, and opt-out/mute controls (`StudentExternalNotificationCard`) live on `/student/settings#external-notifications` (`src/pages/StudentSettingsPage.tsx`), with `/profile#external-notifications` redirecting automatically (`src/components/profile/ProfilePage.tsx`). See [Shared Zalo Notification PRD](../prd/prd-zalo-notifications.md) and [Student View Documentation System](../student-view/README.md).

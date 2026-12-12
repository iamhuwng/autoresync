# AI gateway app-wide migration implementation notes

## Listening V2

The upload Worker checks teacher access and restore state, then forwards the original Firebase bearer token and validated part data through the THCS_GEMMA service binding. The gateway verifies that token and reads the account profile independently. Only teachers and super admins may dispatch listening.import. The gateway renders the prompt, checks switches and the quota ledger, then calls Workers AI. The upload handler translates gateway outcomes into the existing part retry and external import flow.

Production uses thcs-gemma and requires its key store. The qualification upload signer targets thcs-gemma-qualification directly. This private Worker accepts only listening.import, uses the qualification Firebase project, and has its own SQLite Durable Object. It reuses the qualification upload limiter namespace with a separate qualification:ai key prefix. Workers AI usage remains account-wide.

Wrangler warns about the omitted production AI_KEYS binding. The empty qualification KV list is deliberate. The qualification handler rejects a key binding or relay token. Keep the production and qualification environments separate when reviewing configuration.

## Local evidence boundaries

The gateway Worker tests exercise the upload handler through real gateway dispatch with stubbed Firebase verification, profile reads and model responses. The local gateway tests check the binding target and environment configuration. These checks and Wrangler dry runs leave deployed bindings, live provider behavior and browser recovery for separate verification.

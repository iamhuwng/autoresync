# AI gateway app-wide migration implementation notes

## Bounded Listening V2 blocker

The Listening V2 upload Worker currently receives a Firebase UID after its existing authentication wrapper. It does not receive a Firebase ID token, a gateway session, or a private service binding to the `thcs-gemma` Worker. Calling `POST /ai/run` from `cloudflare/src/upload-worker/listening-v2-import.ts` therefore cannot satisfy the gateway authorization contract without changing the upload request and Worker environment contract. Forwarding the caller's UID as an authorization value would be rejected by the gateway and would weaken the auth boundary.

The current direct Workers AI call remains isolated behind `createListeningV2ImportWorkerHandler`, with its existing validation and error mapping tests. The replacement is separately testable once one of these bounded dependencies is supplied.

1. Add an authenticated gateway session token to the upload Worker request and validate it at the gateway, or
2. Add a private Worker service binding and a signed internal assertion accepted only by the gateway Worker.

No production deployment or relay shutdown should proceed until that contract is selected and covered by authorization, timeout, malformed-output, and total-unavailable tests.

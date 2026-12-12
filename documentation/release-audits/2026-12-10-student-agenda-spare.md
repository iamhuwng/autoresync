# Student Agenda spare qualification, December 10, 2026

- Base source and observed production Hosting revision `885da766ccd1929843c79c2e083c2034943f38ba`.
- Spare Worker `luyentap-student-agenda-spare`, active version `fbbf31a7-9075-4591-a67f-6fe34277469b`, uses the `luyentap-pdf-qa-20261021` Firebase project. The public health response reported `storageReady: true`, `firebaseReady: true`, and `remindersEnabled: false`. An anonymous agenda read returned HTTP 401.
- From `http://localhost:5174/login`, the spare student session created an event on December 11, with HTTP 201 and a success announcement. It found the event after reloading Agenda and renamed it with HTTP 200. An overlapping event returned HTTP 409 and displayed the overlap. Confirming deletion returned HTTP 200 and removed the event from Agenda. The spare RTDB mirror advanced from version 1 after creation to version 3 after deletion.
- The targeted Worker test suites passed all 15 tests. The spare and production Wrangler builds passed dry-run. Production RTDB already contains the student agenda rules. Production activation requires a healthy Worker first, then a Hosting rebuild through Release Promotion.

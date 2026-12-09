---
name: verify-jobscout
description: Verify the local JobScout MVP after implementation changes. Use for smoke checks, source adapter changes, profile/matching changes, and UI review.
---

# Verify JobScout

Use this project workflow for a focused verification pass.

1. Run `yarn lint` and `yarn verify` from the project root.
2. Start the app with `JOBSCOUT_SYNC_ON_START=false yarn start`; this avoids network requests during local UI checks. Confirm the server prints its local URL.
3. Open the local URL in a browser. Check that Discover loads, the profile form saves and reloads, list filters work, job details show reasons and uncertainty, and the Sources screen can toggle a source and add an ATS board.
4. For feed changes, manually click Run search and inspect per-source outcomes. Confirm a source failure does not stop successful source results, attribution remains visible, and repeated results deduplicate.
5. Use a disposable test store when possible. Do not overwrite a user's actual CV or saved job data as part of verification. Never print CV text or the full local store in logs.
6. At desktop and narrow mobile widths, check overflow, keyboard focus, modal dismissal, and reduced-motion behavior.

The checks should preserve these product boundaries: the app is local-only, it does not log in to job boards, it never applies on the user's behalf, and generated application copy is an editable template rather than verified AI writing.

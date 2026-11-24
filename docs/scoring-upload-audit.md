# Scoring and upload audit — AB#87, AB#88, AB#91, AB#92

This follow-up is based on PR #54. It fixes reproducible adapter, storage and
account-isolation issues without enabling live enrichment or changing scoring
thresholds. No database migration or dependency change is required.

| Finding | Change and verification |
| --- | --- |
| Provider cancellation did not bound an abort-ignoring request or body read. | Race the complete operation against a deadline; cancel resources without waiting for cleanup. Tests cover delayed headers, stalled streams, stalled cleanup and a late response. |
| An overlap could turn an earlier unknown match into a known road. | Require both observations to be known and agree. Unknown evidence remains unknown; matching neighbors retain their results. |
| A demo/external adapter result could be saved in rule-based mode before the read path rejected it. | Check required source and rule version before storage. Regression checks zero saves and invalid_response. |
| Event time ordering compared date strings rather than elapsed time. | Compare parsed instants and enforce the rule's minimum motion duration. Tests include opposite lexical/chronological ordering across offsets. |
| History/detail state was not explicitly scoped to account identity. | Key visible snapshots by account and trip, pin requests to the original account, cancel replaced reads and hide old state immediately. Reset the navigation tree on account changes so other screen-local state and subscriptions cannot carry across identities; token refresh for the same account keeps it mounted. Tests exercise the actual hooks with delayed account-A results after switching to B. |
| Detail parsing accepted a different trip ID. | Require the returned ID to match the requested trip. |
| Legacy JSON parsing ran before authentication and used default HTML errors. | Authenticate before parsing. Return safe JSON for invalid/oversized requests and unexpected repository read errors; omit raw database error text from logs. |

Validation passed: 168 backend tests, 108 mobile tests, both TypeScript checks,
uncached Expo lint (no lint warnings) and whitespace checks. Tests use synthetic data and isolated
PGlite databases. No shared trip data or provider configuration is changed.

## Remaining integration and device work

- PR #45 still uses an older score contract and an overlapping score hook. Its
  fixed 108 km/h markers are not road-limit-based events, and decorative roads
  are not a geographic map. Reconcile that work with #53 before merging it.
- Raw phone motion has no trusted gravity removal/orientation preparation yet.
  An uploaded stationary recording correctly receives no numeric score.
- Physical 60-minute recording, locked-screen location, interrupted multi-chunk
  upload/app reopen and native storage/battery checks remain open.
- Continuous checkpoints during active recording are not implemented.
- Independent-session PostgreSQL contention was not tested: PGlite serializes
  operations. Queue fencing and rollback tests do not establish that behavior.
- Posted-sign agreement, provider policy and account-wide quota scheduling are
  still needed before broad live activation. No production readiness is claimed.

## Review order

Review this follow-up against PR #54. Merge dependencies first, retarget and
recheck the final diff. Keep existing reviews and work-item ownership. No PR is
merged by this audit and no wider work item is marked Done.

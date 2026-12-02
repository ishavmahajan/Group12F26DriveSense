# DriveSense app audit

The review covered the Expo screens and navigation, session and account handling, GPS and motion recording, local storage and upload recovery, completed-trip reads and maps, and the scoring worker, provider, and database lifecycle.

## Screen changes

| Screen | Update |
| --- | --- |
| Sign In | The route artwork keeps its proportions, and the account form retains its field labels, keyboard flow, busy state, and error feedback. |
| Drive | The recorder remains the first action. A shared content width and a readable sync indicator align the recorder, route preview, and recent trips. The route draws even while its width is being measured. |
| History | The page heading, completed and pending counts, and bordered trip rows use the same palette and spacing as Drive. Loading, empty, and refresh-error states keep their feedback. |
| Trip Details | The summary, route, and assessment have matching card treatments. The assessment highlights the score and shows GPS and posted-limit coverage and confirmed speeding events. The web route schematic uses the recorded GPS points. |
| Settings | A scrollable layout groups the signed-in account, pending-trip information, and sign-out controls, with a visible disabled state and error feedback. |
| Navigation | Drive, History, and Settings use the same selected color on web and native. |

## Correctness and regression coverage

- The GPS fallback was dropping confirmed speeding events after enrichment. It now stores them, applies their deductions, and keeps the 70% GPS eligibility threshold. The displayed driving score loses at least one point for confirmed speeding when the smoothness score is above zero. A trip with no verified limit coverage displays its smoothness score.
- The new score version preserves the existing archive and rescore workflow. Older scores stay readable and the trip owner can recalculate from Trip Details. The migration and scoring tests exercise the database constraint, access grants, stale attempts, legacy-assessment handling, and persistence.
- Trip Details now reads saved GPS points in order across database pages. This keeps longer routes complete while score polling reads only trip status.
- Authentication and sync regression tests cover account switching, late responses, local sign-out, offline retries, interrupted uploads, and idempotent finalization. The scoring fixtures exercise missing limits, low-confidence matches, provider timeouts, and partial coverage.
- The local run passed 170 backend tests, 120 mobile tests, both TypeScript checks, mobile lint, and the Expo web export.
- All five application screens were visually checked in Chromium at 390 CSS pixels using a fixture account and trip. The Drive preview and the scrolled Trip Details route were both visible after the preview fix.

## Remaining operational checks

- Apply migration `015` before deploying the new scoring backend. Recalculate the saved 3:52 PM trip with live TomTom enabled to verify how many events the provider matches now.
- Verify locked-screen capture, permission changes, real reconnect and upload, Google/Apple map rendering, larger text settings, and screen-reader announcements on iOS and Android.
- History currently requests the entire trip list through one API response. Accounts with enough trips to reach the database API row cap need end-to-end history pagination.
- The backend enables trip routes only in development mode and uses a localhost allowlist for browser CORS. A hosted release needs explicit production API and origin configuration.
- The current Supabase client emits a deprecation warning for the custom auth lock. Verify session refresh and cross-tab behavior when migrating away from it.
- The app can recover uploaded chunks and trips already saved locally. Force-quit recovery of an active recording needs a device test because the in-progress recording uses in-memory session state. No expiry policy for abandoned upload sessions is defined in the checked-in migrations.

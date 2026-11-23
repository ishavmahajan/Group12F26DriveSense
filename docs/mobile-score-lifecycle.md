# Mobile assessment refresh — AB#91

History now labels saved trips by scoring state. Open Trip Details for the
assessment panel: pending/processing, failed, insufficient data or a stored
numeric result. Upload success is always separate from scoring. No score is
invented for missing data, and an insufficient result has no retry button.

The panel shows source, assessment time, engine/rule versions, measured
coverage, event penalties before distance adjustment, and up to twenty events.
Uncertain motion events are labelled as receiving no penalty. An empty event
list does not imply safe driving when coverage is missing. Demo scores retain
their explicit demo label; no cross-trip average or synthetic dashboard score
is calculated. Backend rules are still experimental/proposed.

## Refresh and actions

- Opening or returning to a trip reads the existing authenticated GET score
  endpoint by server trip ID. Initial rendering, reconnect and app foreground
  do not POST a scoring request. The backend worker remains the trigger owner.
- Pending/processing results poll at five-second intervals after a response,
  at most twelve reads per focus/refresh session. After that, use Refresh.
  Completed, insufficient or failed results stop automatic polling immediately.
- Blur, unmount, account change, background and offline state abort current
  requests and cancel timers. Responses from cancelled generations are ignored.
  Reconnect/foreground begins a new bounded read session while focused. A read
  or action has a ten-second UI timeout; timed-out actions are never auto-POSTed
  again because the backend may already have accepted them.
- A temporary scoring failure shows Retry scoring only for the backend's
  retryable failure codes. This calls the explicit `/score/retry` endpoint.
  Duplicate action taps are blocked while the request is in flight. A 429
  honours Retry-After before another action; the server enforces the cooldown
  across screens/app restarts as well.
- Demo/external/older-version results show Request current assessment. The
  preceding explanation tells the user this preserves the old score in history
  and may produce insufficient data. Only an explicit tap calls `/score/rescore`.
  The backend archives/requeues atomically; general history browsing is not added.
- Refresh is a GET, not a scoring retry. Authentication failures clear the
  displayed assessment and ask the user to sign in. A 404 clears stale results.
  Connection errors stop polling and offer manual refresh. Nothing here writes
  local upload state, removes a saved recording or reuploads sensor data.

Each monitor belongs to one account and server trip ID. Every request passes
the original account ID to the existing authenticated request wrapper, which
refuses to use another account's session. No score/token cache is persisted.
The existing signed-in navigator is keyed by account, and the hook also masks
snapshots with the wrong account/trip key while rerendering.

History's existing pull-to-refresh, focus refresh and upload-completion notices
remain. Automatic per-trip polling lives on the focused detail panel; the list
does not fan out requests for every saved trip. Open a pending trip to follow
its assessment, or pull to refresh the list.

## Setup and acceptance

No dependencies or database migrations beyond the backend PR are required.
Use the same authenticated backend, migration 012 and mobile public API URL.
Enable the backend automatic worker only when deliberately testing automatic
processing, noting it also processes queued backlog. It can remain disabled
to inspect previously saved assessments. Current raw captures still lack
trusted preparation and can correctly display insufficient data.

This change is stacked on PR #52. PR #45's separate score dashboard/map work is
still open; reconcile its detail components/contracts after review instead of
assuming its numeric-only score contract supports real insufficient results.
No route map, account-wide score dashboard or phone motion calibration is
implemented here. The current home tracker/sample sections are unchanged.

Device acceptance still required before closing AB#91:

1. With account A, open the shared synthetic trip already assessed by the
   backend. Expect no numeric score, measured coverage and preparation reasons.
2. Save online and sync an offline recording; keep upload saved while the
   backend changes pending to processing and a terminal assessment. Open details
   and verify the panel refreshes without another upload or score submission.
3. Background/foreground, navigate away/back, disconnect/reconnect and restart
   the app. Verify polling stops/resumes with a bounded request count. After a
   backend restart, the stored timestamp should remain unchanged.
4. Expire/sign out the session, then sign in as B. A's assessment must not flash
   or load under B. Deep-linking A's trip under B must not display A's data.
5. On disposable test fixtures, verify retryable failure, cooldown, terminal
   insufficient data and explicitly requested demo upgrade. Never alter another
   driver's trip to manufacture a failure on the shared database.
6. Finish the separate dashboard/map integration and confirm final refresh there.
   Independent PostgreSQL-session crash/contention checks remain backend gates.

Automated tests exercise the actual API factory/contract/monitor and existing
authentication wrapper with fake time and network responses, including bounds,
stale response cancellation, timeout, explicit actions and account changes.
They do not mount native screens or prove OS/network behaviour on a real phone.
Run `npm --prefix mobile test`, `npm --prefix mobile run typecheck` and
`npm --prefix mobile run lint`. Expo generates the ignored expo-env.d.ts on
startup; local checks use its normal expo/types reference.

API references checked against SDK 58 before implementation:

- https://docs.expo.dev/versions/v58.0.0/sdk/router/#usefocuseffecteffect-do_not_pass_a_second_prop
- https://docs.expo.dev/versions/v58.0.0/sdk/network/
- https://reactnative.dev/docs/appstate

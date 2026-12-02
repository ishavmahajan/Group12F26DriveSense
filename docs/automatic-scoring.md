# Automatic scoring and recovery — AB#91

The backend owns scoring after both legacy trip save and chunk finalization.
A database trigger inserts one job in the same transaction as a complete trip.
The HTTP upload response does not wait for scoring. Failed scoring never changes
upload status or removes GPS/motion readings. Staging uploads are not scored.

## Setup

Apply migrations 001–015 in order. Migration 015 adds the GPS driving score version
and allows older assessments to be recalculated from Trip Details. GPS scores
use the existing 70% speed-data threshold. Confirmed TomTom speeding events
lower the GPS driving score by at least one point if smoothness is above zero.
The app shows the share of usable moving time with verified limits. Without
verified limits it displays only GPS smoothness.

Migration 012 creates `scoring_jobs`,
`driving_score_history`, a trip trigger and three service-role-only RPCs:

- `claim_scoring_job(uuid)`
- `finish_scoring_job(uuid,uuid,text)`
- `request_scoring_job(uuid,uuid,text)`

It also backfills jobs for all existing completed trips without a saved result.
This includes old pending/abandoned work; enabling the worker processes that
backlog as well as new saves. Existing saved mock/external/real assessments are
not replaced automatically. Rows with incompatible states or non-retryable
failures stop when examined rather than invoking the calculator.

In the backend's ignored `.env`:

```dotenv
SCORING_MODE=rule_based
AUTO_SCORING_ENABLED=true
TOMTOM_SPEED_LIMITS_ENABLED=false
```

Restart the backend after changing configuration. Automatic scoring defaults to
off and cannot be enabled in mock/disabled mode. No new dependencies or mobile
credentials are needed. Existing development trip API gating is unchanged:
`NODE_ENV=development` and `ENABLE_DEV_TRIP_API=true` are still needed for these
HTTP endpoints. This does not enable a production API deployment.

TomTom remains separately opt-in with a server-only key. Account/provider
licensing and deployment controls from `speed-limit-integration.md` still apply.
Current capture lacks trusted gravity/orientation preparation. When the GPS
fallback meets its coverage, duration and distance requirements, it produces a
numeric GPS assessment. Trips with too little usable data still produce a stored
`insufficient_data` result.

## Durable execution

The worker claims one job at a time and schedules its next poll five seconds
after the current operation ends. It starts polling on backend startup and
does not depend on a phone session, reconnect callback or an in-memory job list.
Jobs are unique by server trip ID. Repeated save/finalize calls, reconnected
uploads and process restarts do not insert another job or reset its budget.

Claiming locks a trip with `FOR UPDATE SKIP LOCKED`, then its job, and calls the
existing `claim_trip_scoring` in the same transaction. The job lease and scoring
attempt use the same UUID. Manual and automatic execution therefore share the
existing ownership fence. Locks are released before any provider request.
The lease lasts two minutes, matching the existing attempt lease. Another
worker may recover it after expiry; the old token cannot save, fail or
reschedule the replacement. All lifecycle operations lock trip then job.

The current adapter makes at most eight sequential provider requests, each
with an eight-second timeout. Sensor and result limits remain in force. This
is not a global account quota manager, a resumable enrichment job, or a hard
wall-clock timeout for all database/network work. Fencing protects replacement
results if an old operation finishes late. Database outages can delay recovery.

Automatic recovery is capped at three claimed attempts, including crashes.
Retryable codes are `timeout`, `rate_limited`, `service_unavailable` and
`storage_error`. Delays after the first and second failures are 30 seconds
and two minutes. Other codes stop immediately. Three crashed leases also stop
and record safe `service_unavailable`, allowing an explicit retry later.
The claim RPC cleans at most ten terminal/exhausted rows per poll before
returning work. A failed acknowledgement leaves a durable lease to recover;
a successful assessment finishes its queue row atomically through the trigger.
An error reading a saved result cannot undo that result or requeue scoring.

SIGINT/SIGTERM stop new claims and close the HTTP listener. In-flight work can
finish while the process is alive; an interrupted process leaves its lease for
recovery. There is no promise that a force-killed process will finish its work.

## Authenticated actions and status

The existing `GET /trips/:tripId/score` remains the source for current state.
Each request scopes the trip to the authenticated driver. Upload success and
scoring state are separate. A stale/expired access token returns 401; automatic
backend work can continue independently of that phone token.

When automatic scoring is enabled, `POST /trips/:tripId/score` reads current
state and returns 202 for pending/processing, 200 for a stored current result,
409 for failed work, or a safe controlled-rescore error for demo/old results.
It does not bypass the durable worker's retry budget. With automatic scoring
off, its existing manual submission behavior is retained.

| Action | Behavior |
| --- | --- |
| `POST /trips/:tripId/score/retry` | Requeue an owned failed trip with a retryable code; reset the automatic budget to three. |
| `POST /trips/:tripId/score/rescore` | Explicitly upgrade an owned demo/external/older-version result to the current real engine. |
| Queued or currently processing request | 202 with server trip ID and pending/processing state. |
| Missing/other driver's trip | 404. |
| Non-retryable failure or current-version assessment | 409; current insufficient results are terminal. |
| Another manual request within a minute | 429 with `Retry-After: 60`. A currently running attempt returns 202. |
| Worker configuration disabled | Both lifecycle actions return 503. |

The retry/rescore endpoints take no client driver ID, score, rule version or
engine configuration. New source/version checks are backend owned. A rescore
archives the full prior score into backend-only `driving_score_history`, removes
the current result, resets trip state and requeues in one transaction. Failure
rolls everything back. While awaiting the new assessment, GET says pending;
it never presents the archived demo as a real score. Repeated upgrade requests
cannot repeatedly archive a current-version result. General history browsing is
not exposed through this revision.

Current version identity is `drivesense-v1` / `rules-v4-gps-speeding`. Enabling a new
engine requires coordinated database constraints, calculator/validator and
lifecycle version checks; changing an environment variable does not migrate
old assessments. Missing preparation/data needs a new recording or a reviewed
version/data upgrade, not retries against the unchanged current assessment.

## Mobile integration contract and remaining acceptance

After a successful save/finalize, keep the server trip ID and mark upload saved.
Refresh that trip's score on history/detail focus. For pending/processing, poll
at most once every five seconds for twelve reads (about one minute), then stop
the timer and offer manual refresh. Stop polling when navigating away, losing
the session/network, or reaching completed/failed/insufficient_data. On a later
screen focus or app restart, fetch again by the saved server trip ID. Do not
re-upload a trip because its scoring failed. Retry only after an explicit user
action and honor `Retry-After`; display coverage reasons instead of a numeric
placeholder for insufficient data.

This revision implements the backend lifecycle and documents that mobile
contract. It does not modify the phone's polling/refresh UI or dashboard.
AB#91 remains In Progress until mobile integration and two-account device
acceptance cover online save, offline reconnect, expired session, app/backend
restart, crash recovery and final dashboard refresh. AB#86 calibration and the
shared database migration/smoke are also separate gates. Tests below are
synthetic, not evidence of a physical driving score.

## Verification

Run backend typecheck and the full test suite. `scoring-lifecycle.test.ts` uses
the production repository RPC names against migrations 001–012 in PGlite and
the Express routes with two account identities. It exercises online idempotent
save, chunk staging/finalize/retry, transactional rollback, persisted recovery,
stale attempt fencing, bounded failure/crash handling, explicit retry/cooldown,
archived rescore, result-read failure, authentication and database permissions.
PGlite serializes requests; independent-session PostgreSQL lock contention,
real phone/session transitions and live provider timing are not verified here.

For shared Supabase verification, first confirm the two new tables and three
RPCs exist. With the worker off, save/finalize a synthetic trip and verify a
queued job with zero attempts. Enable the worker in rule-based mode and restart.
Within normal polling time, GET should show insufficient_data for raw/missing
input and SQL should show one done job/one assessment. Repeat save/finalize and
restart: neither timestamp nor attempt count should change. Never paste keys or
tokens in logs/screenshots. Do not simulate production crashes or alter another
driver's work on the shared database for this check.

To pause automatic work, set `AUTO_SCORING_ENABLED=false` and restart; keep
migration 012 and existing data. To roll back the application, disable workers
first. The migration is additive; avoid dropping jobs/history or deleting saved
assessments. Manual scoring can still settle a queued job via the trip trigger.

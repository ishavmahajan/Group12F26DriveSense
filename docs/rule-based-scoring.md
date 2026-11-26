# Rule-based score calculation and storage — AB#88

## Implemented and remaining

This backend adds a proposed-rules calculator, explicit `rule_based` source,
coverage/eligibility checks, attempt-owned storage and authenticated result
retrieval. It introduces `SCORING_MODE=rule_based` but does not enable it by
default. There is no fallback to the mock adapter.

The production startup path does not have trusted motion preparation yet.
It therefore returns an insufficient-data assessment for current raw-only
trips. Numeric success is tested with synthetic, trusted prepared fixtures;
those fixtures are not a physical-phone calibration implementation.

Migration 011 and shared insufficient-result storage/retrieval have been
verified. AB#88 remains In Progress for numerical phone acceptance, independent
PostgreSQL-session contention and the integration dependencies: trusted motion
preparation (AB#86/#92), final dashboard presentation and provider policy. Automatic scoring after
save/sync, recovery and controlled rescore are AB#91 work. Do not claim the
app now automatically generates verified real driving scores.

## Proposed formula and coverage

Rule version: `rules-v1-proposed`. Engine version: `drivesense-v1`.

Deductions = 2 per confirmed acceleration event + 3 per confirmed braking
event + confirmed speeding seconds / 10. Divide deductions by
`max(1, usable distance in km)`, subtract from 100, clamp to 0–100, and round
only the final value. Uncertain motion events remain in the explanation and
receive no deduction. Same normalized evidence and versions yield the same
value/breakdown; provider enrichment is an external input which can change.

Eligibility requires all of:
- Trip duration >= 60 seconds and usable GPS distance >= 0.5 km.
- Usable GPS time >= 80% of trip time.
- Verified prepared-motion coverage >= 80% of usable moving GPS time.
- Known road limits >= 80% of usable moving GPS time.

Coverage is measured with timestamp intervals. Gaps and unobserved edges never
gain coverage. Moving time requires positive speed at both endpoints. GPS
accuracy must be known and <= 30 m, speed available and interval <= 5 seconds.
Distance is accumulated from acceptable coordinate pairs. As an additional
prototype quality bound, GPS jumps or speeds above 80 m/s are excluded; this
bound needs evaluation against phone data and is not a road-speed assumption.
Motion coverage uses verified adjacent prepared samples <= 1 second apart,
intersected with usable moving intervals and excluding declared gaps. No
moving-time denominator produces null ratios, not a fabricated perfect ratio.
`known_limit_seconds` in the score details counts known **moving** seconds.

Input is bounded to two hours, 10,000 GPS and 80,000 motion/prepared samples.
The runtime provider is capped at eight sequential requests, eight seconds
each, to keep enrichment below the existing two-minute claim lease under
normal processing. This cap may leave long routes partially covered; AB#91
needs resumable work/account-wide scheduling before long-trip live activation.
The standalone AB#87 provider's default budget remains separate. Unit tests
use synthetic responses and make no external calls.

## Migration and activation order

1. Keep submission disabled and keep `TOMTOM_SPEED_LIMITS_ENABLED=false`.
2. Apply migrations 001–010, then `backend/sql/011_store_rule_based_assessments.sql`
   through the project's normal Supabase migration process. Migration 011 is
   tested in PGlite and was applied and smoke-tested on shared Supabase.
3. Verify the new column/function and existing demo rows before starting this
   backend revision. Score reads select the new `details` column even when
   submission is disabled, so the database migration must come first.
4. For an authenticated development smoke test, set `SCORING_MODE=rule_based`
   and restart the backend. Existing `NODE_ENV=development` and
   `ENABLE_DEV_TRIP_API=true` gates still control the trip API. The mode does
   not make the existing development API production-ready.
5. Use a newly saved owned trip for the first assessment; existing scores are
   deliberately not overwritten. Expect insufficient motion preparation with
   current capture. Leave TomTom disabled unless its account/retention/coverage
   requirements are satisfied. Do not commit credentials.

Verification SQL:

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema='public' AND table_name='driving_scores'
  AND column_name IN ('value','details');
SELECT to_regprocedure(
  'public.complete_rule_based_assessment(uuid,uuid,uuid,numeric,timestamp with time zone,jsonb)'
);
SELECT source, count(*) FROM public.driving_scores GROUP BY source;
```

Migration 011 allows a null numeric value only for a rule-based insufficient
assessment with structured details. Legacy mock/external rows still require
numeric values. Completion uses the same trip-row lock and attempt token as
legacy scoring, writes details and state atomically, and never overwrites an
existing result. Stale/wrong-driver writes fail. Backend-only RPC privileges
and result-table restrictions remain in effect.

## HTTP result contract

Existing authenticated `POST /trips/:tripId/score` and
`GET /trips/:tripId/score` return a sufficient assessment as:

```json
{
  "trip_id": "<owned trip UUID>",
  "scoring_status": "completed",
  "score": {
    "trip_id": "<owned trip UUID>",
    "source": "rule_based",
    "value": 99,
    "scored_at": "<UTC timestamp>",
    "details": {
      "engine_version": "drivesense-v1",
      "rule_version": "rules-v1-proposed",
      "status": "sufficient",
      "reasons": [],
      "deductions": "<numeric breakdown object>",
      "coverage": "<measured interval/distance object>",
      "events": "<event array>"
    }
  }
}
```

The objects shown as placeholders above are fully typed numeric objects/arrays
in actual responses, not strings. Insufficient results use HTTP 200 with
`scoring_status: "insufficient_data"`, `score: null`, and an `assessment` field
containing the same rule-based shape with `value: null` and explicit reasons.
The trip row also has `scoring_status: "insufficient_data"`. It is a durable
assessment outcome rather than a provider/database failure or successful
numeric score. Polling clients should stop on this state and display reasons.
Normal pending/processing/failed states and legacy mock/external shapes remain.

Reason actions:

| Reason | UI explanation/action |
| --- | --- |
| motion_preparation_required | Mounting/orientation and gravity preparation are unavailable; do not infer from raw axes. |
| motion_coverage_low | Motion was missing/unverified during too much of the drive. |
| road_limit_coverage_low | Road limits could not be established for enough moving time; check provider setup/coverage. |
| gps_coverage_low | Too little reliable GPS time. |
| trip_too_short | At least 60 seconds are required. |
| distance_too_short | At least 0.5 km of usable travel is required. |

PR #53 adds source labels, coverage, explanations and null-safe insufficient
results to History and Trip Details. The separate home dashboard and route-map
work in PR #45 still needs reconciliation with that contract. The backend
calculator/storage scope is ready for review; this does not complete the wider
phone calibration or dashboard tasks.

When rule-based mode is required, adapter results must have the expected source
and rule version before attempt-owned storage. A misconfigured demo/external
adapter is rejected as invalid_response without saving its result. Event time
ordering is checked as elapsed time, including explicit timezone offsets.

## Versioning, retries and rollback

A retry returns the saved assessment once; it does not repeatedly call providers
or recalculate because a worker restarted. A rule-based POST against an existing
mock or unsupported-version result returns a safe controlled-rescore-required
error; GET keeps existing demo data clearly labelled. There is no automatic
conversion, deletion, overwrite or mock-score migration in this change. Current
rule-based retries likewise keep insufficient assessments stable. Fixing data
or changing rule versions needs the controlled rescore flow in AB#91.

To pause new assessments, return `SCORING_MODE` to `disabled` and restart. Keep
migration 011 in place for result reads. Do not drop its column/function or
restore NOT NULL while insufficient rows exist. A full schema/application
downgrade requires an explicit reviewed archive/conversion plan for rule-based
results; older backend versions do not understand them and may reject their
retrieval. No destructive rollback is bundled.

## Validation

Tests apply actual migrations 001–011 to isolated PostgreSQL/PGlite databases.
They verify formula examples, exact coverage boundaries, missing/unverified
sensors, GPS jumps, event deductions, tampered results, mode validation,
authenticated POST/GET, idempotency, stale attempts, role restrictions,
transaction rollback and preserving labelled existing demo scores.
PGlite serializes operations; these tests do not establish independent-session
PostgreSQL contention, shared-environment setup or physical-phone accuracy.

This branch is stacked on PR #50, which depends on PR #48. It also includes the
current detector and its tests from PR #49 to exercise both event types. Reconcile
later detector changes before merging; do not merge this into the provider
branch merely to land it. Full proposed rules are in PR #47.

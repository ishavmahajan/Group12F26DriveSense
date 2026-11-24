# Chunk-upload backend — AB#92

This branch implements the backend side of the proposed contract in PR #47.
The mobile capture/uploader and real rule-based engine remain separate work.

## Setup

1. Run `npm ci` in `backend`.
2. Apply SQL migrations 001–009 if they are not already installed, then apply
   `backend/sql/010_create_chunked_trip_uploads.sql` once in Supabase SQL Editor.
   It adds staging tables/functions, GPS accuracy and saved upload metadata.
   Do not rerun earlier migrations against an initialized database.
3. Use the existing backend-only Supabase service-role configuration. Clients
   must not receive that credential. Staging has RLS enabled, no client table
   grants and RPC execution restricted to `service_role`.
4. The endpoints use the same existing development trip-API feature gate:
   `NODE_ENV=development` and `ENABLE_DEV_TRIP_API=true`.
5. Run `npm run typecheck`, `npm test`, then `npm run dev` in `backend`.

Shared Supabase migration application and physical-phone verification are
still required. Nothing in the automated tests changes the shared database.

## Endpoints

Every endpoint requires the original recording account's Bearer token.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /trip-uploads | Create/resume a stable client-trip identity |
| PUT | /trip-uploads/:id/chunks/:sequence | Accept a chunk or identical retry |
| GET | /trip-uploads/:id | Return received sequences and counts |
| POST | /trip-uploads/:id/finalize | Atomically save a complete trip |

Use the body shapes in `docs/trip-upload-contract.md` from PR #47. Send both
reading arrays, including an empty array when a chunk has only one sensor.
`accuracy_m` and `speed_mps` default to null. Normalize timestamps to ISO UTC
with milliseconds; explicit offsets are accepted and normalized by the API.
Per-stream timestamps must strictly increase within/across chunk sequences;
duplicate timestamps should be removed before the manifest counts are fixed.

Limits: 256 KiB raw JSON per request, 1,000 readings per sensor per chunk,
sequences 0–199, 10,000 GPS and 80,000 motion readings per trip, positive
duration up to 7,200 seconds. Motion metadata accepts a requested rate above
zero and up to 10 Hz and up to 1,000 bounded gap intervals. Compressed requests
are rejected with 415. Other errors follow 400/401/404/409/413/503 in the contract.
The browser preflight now allows PUT. Authentication runs before upload JSON
parsing; the upload parser is mounted before the legacy 2 MB parser.

Each upload fixes its expected counts and metadata. Equal validated content
retries are safe despite JSON key order/whitespace or equivalent timestamps.
Conflicting retries never overwrite a chunk. Out-of-order chunk arrival is
allowed, but finalization requires exactly the contiguous sequence range,
matching counts and ordered sensor timestamps. Retrying a finalized manifest
returns the existing trip and its current scoring status.

The legacy save and upload functions share the same transaction-level identity
lock. A recording already reserved by one upload method cannot also use the
other. Legacy POST /trips returns 409 when that identity belongs to staging.

Only finalized data enters `trips`, `location_readings` and `motion_readings`.
GPS accuracy and motion coverage metadata are preserved. Saved scoring input
loads all motion pages up to 80,000 rows while legacy save validation stays
at 10,000. Metadata/accuracy are passed through for the future rule-based engine.

Finalization leaves the trip durably pending. AB#91 still needs to implement
automatic discovery/trigger/retry orchestration. This branch does not start a
scoring worker or claim real scores. The existing development mock is unchanged.

## Verification and limits

Tests apply all migrations in isolated PGlite databases and exercise HTTP
requests against those functions. They cover retries/conflicts, account
isolation, ordering/limits, permissions, rollback, legacy identity conflicts,
and full 60/120-minute fixtures at 10 Hz. Scoring-loader tests cover all 72 pages
of a two-hour motion recording.

PGlite serializes database operations. Simultaneous HTTP requests are covered,
but cross-session PostgreSQL lock contention must still be checked on a test
Supabase/PostgreSQL instance. Phone battery, OS sensor suspension and network
behaviour are not proven by synthetic fixtures.

Staging/chunks are retained after finalization so retries remain verifiable.
No automatic expiry is introduced; agree a retention/cleanup policy before
production use. Monitor storage during development.

Migration rollback is not automatic. Preserve finalized trip data/accuracy;
before dropping staging, reconcile unfinished uploads and restore the legacy
`save_trip_idempotent` function from migration 005. Use a reviewed rollback on
a test database first, with a backup of shared data.

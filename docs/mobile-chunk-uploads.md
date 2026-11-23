# Mobile chunk uploads — AB#92

New stopped recordings carry `upload_schema_version: 1` in their locally stored
JSON. Their complete motion stream is retained instead of thinning to 10,000
readings. The supported backend limits are two hours, 10,000 GPS readings and
80,000 motion readings. At the requested 10 Hz, one and two hours contain about
36,000 and 72,000 motion readings. Oversize data is retained locally and rejected rather than silently thinned.
Ambiguous timestamp groups use the explicit partial-coverage recovery below.

## Save and resume

1. Save the recording, metadata and client trip UUID in account-scoped SQLite.
   New chunk uploads require successful local persistence before networking.
2. Create/retrieve the upload with that UUID and an immutable manifest. Creation
   is idempotent, so the upload ID need not be separately persisted on the phone.
3. Read the server's accepted sequences and counts. Validate them against the
   deterministic local plan, then send only missing chunks sequentially.
4. Finalize with exact GPS, motion and chunk counts. Only a valid finalized
   response marks the local trip synced. Finalization atomically creates one
   completed server trip and one automatic scoring job.

A restart recreates the same plan from SQLite and repeats creation/progress.
Lost create, chunk and finalize replies are safe to recover this way. An accepted
chunk is skipped; an already finalized upload returns its existing trip ID.
Concurrent submissions of the same account/UUID/content share an operation.
Changed content under an in-flight identity is rejected. The saver always uses
the existing SQLite payload when a recording is already stored, even if its
caller supplies different data on retry.

Every request gets current authentication pinned to the recording's original
account. A sign-in failure or account change stops the run. Individual requests
have a 30-second timeout; the entire multi-chunk upload may take longer. Existing
manual and bounded reconnect/retry controls remain responsible for restarting a
failed operation. No fallback to the legacy endpoint is made after a chunk
failure, and no score POST is made by the uploader.

## Contract and compatibility

Schema 1 freezes timestamp normalization and chunk boundaries. Each sensor is
sorted by canonical millisecond UTC timestamp, identical duplicate rows are
removed. Conflicting groups are excluded from the wire stream and audited with
unavailable coverage; the raw saved recording is not modified. Valid previously
accepted schema-1 plans keep identical bodies and boundaries. The recovery changes
only inputs the earlier planner rejected before creating a server upload. Each request has at most
1,000 rows per sensor and at most 240 KiB of validated ASCII JSON, below the
backend's 256 KiB limit. A trip may have zero chunks if both sensors are empty.

Existing unversioned pending recordings continue to use their original
`POST /trips` path and UUID. They may already have been saved remotely before a
lost response, so moving those identities into staging could conflict. Existing
synced trips and already-thinned older recordings are not rewritten or recovered
as though missing samples still existed. Unknown future upload versions fail
explicitly. The web preview retains its supplied retry UUID too; it remains
memory-only, while native storage uses SQLite. No local schema or backend
migration is required for these payload fields.

GPS capture now retains `accuracy_m`, using null when unavailable. Accelerometer
coverage records requested 10 Hz, g units, observed foreground/background/mixed
mode, initial availability, background/inactive intervals and gaps between
samples longer than one second. Missing motion is not fabricated. These fields
are quality evidence, not gravity correction or verified vehicle orientation;
raw recordings can still receive an insufficient-data assessment under AB#86.

## Verification and remaining device checks

Automated tests cover full 60/120-minute payloads and deterministic byte/count
bounds; PostgreSQL-backed HTTP tests run the actual mobile uploader, inject
lost chunk/finalization replies, reconstruct the uploader and check stored
sensor counts, accuracy, metadata, one trip and one scoring job. SQLite tests
restore all 72,000 samples, metadata and the original UUID under a fresh saver.
Authentication/response failures never mark a partial upload complete.

Before completing AB#92, run on both target phone platforms:

- Record/stop online; verify one History entry and later assessment.
- Stop offline, reconnect and verify automatic upload without pressing Retry.
- Interrupt a multi-chunk upload, close/reopen the app and resume it. Confirm
  accepted chunks are retained and the final trip appears once.
- Validate at least 60 minutes in a development build, including locked-screen
  GPS and explicit unavailable motion intervals. Synthetic two-hour tests do not
  prove native sensor continuity or crash recovery while a trip is still recording.
- Confirm SQLite storage size/performance and real sensor counts/accuracy. Data
  is persisted after stopping or normal unmount; active recordings are not yet
  checkpointed continuously against an OS process kill.

A supplied CSV with only time/position/speed is useful for GPS edge cases but
cannot supply missing accuracy, accelerometer readings, timezone or calibration.
Do not publish private route data as a repository fixture or infer a complete
numeric score from that export alone.

## Diagnosing a failed phone upload

Home now shows a fixed, safe reason below the current-trip failure and on the
pending-trip banner after app reopen. It identifies local storage, timestamp or
sensor/metadata validation, authentication, backend HTTP status and upload stage
(create/progress/chunk/finalize), response confirmation or timeout. Raw server
bodies, exception text, credentials and sensor data are not displayed.

Transient Supabase `AuthRetryableFetchError` during an offline session refresh
remains a temporary failure, so reconnect can retry it. A missing or rejected
session still requires sign-in, and account pinning is unchanged. The 30-second
request deadline now bounds session lookup and response reading as well as
fetch; a delayed session lookup cannot start a request after its signal was
cancelled. Tests cover both an ignored abort during lookup and a stalled body.

The initial Windows checks and short online phone upload/count verification
passed. A later offline phone upload did not recover, and manual Retry did not
confirm upload; Metro supplied no upload error after the network transition.
The refresh classification and timeout gaps were reproduced and repaired while
investigating. A later phone screenshot identified conflicting timestamps as the
current blocker. Capture timestamp alignment and audited partial recovery below
address that validation failure; the repaired phone rerun remains pending.


## Sensor timing and recovery of older recordings

The previous accelerometer capture stamped each callback with Date.now().
Distinct native measurements delivered to JS in one batch could therefore share
a timestamp. New capture keeps native measurement seconds and receipt time in
the local recording. At stop, the minimum observed receipt-minus-native offset
aligns measurements to wall time while retaining their measured intervals.
This estimate cannot establish GPS synchronization accuracy or vehicle calibration;
physical validation remains required. It never spreads a collision into synthetic
one-millisecond steps. Native collisions or missing native clock data can still
be ambiguous and use the same coverage recovery as older saved recordings.

For each conflicting timestamp group, upload neither competing value. Count all
excluded readings in optional validated metadata.timing_conflicts, expand motion
unavailability from the surrounding reliable sample times, and coalesce overlapping
gaps. For GPS conflicts, mark the adjacent retained fixes' accuracy unknown so
usable distance/coverage cannot bridge the removed instant. No positions or
acceleration values are invented. Raw SQLite payloads stay intact under the same
account/UUID; counts/manifests describe the usable wire recording. The backend
still rejects duplicate wire timestamps. It now preserves the optional conflict
counts in existing JSON metadata, requiring a backend restart but no SQL migration.

Home displays the counts and a partial-coverage notice for a recovered current
or pending upload. Native clock batching, true clock collisions, missing clocks,
raw-payload preservation, all-ambiguous coverage, GPS boundary invalidation,
resumption and HTTP/SQL audit persistence are covered by regression tests. Normal
one/two-hour fixtures retain all 36k/72k readings without adding an audit field.
Sensor time describes when a reading happened; callback arrival describes delivery.

References checked against Expo SDK 58 and the installed native implementation:
https://docs.expo.dev/versions/v58.0.0/sdk/accelerometer/

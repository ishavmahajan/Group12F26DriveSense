# Chunked trip upload — AB#92

Status: proposed contract for backend/mobile implementation.
These endpoints are not implemented yet.

## 1. Shared decisions

- Keep the intended motion sampling rate at 10 Hz.
- Target trips up to two hours; verify with phone testing.
- Save readings locally throughout recording.
- Upload completed trips in bounded chunks.
- Score only after the complete upload is finalized.
- Background motion gaps are recorded as missing coverage.

Existing POST /trips remains available for legacy small-trip uploads.
A recording must use one upload method, not both.

## 2. Authentication and identity

Every endpoint requires the signed-in driver's Bearer token.

The backend derives the driver from authentication.
Never accept a caller-supplied driver ID.

Keep one stable client_trip_id for the recording, including retries,
app restarts and reconnects. Identify it within the recording account.

Use a shared trip-identity check across legacy and chunked uploads.
The same recording must not create two saved trips.

## 3. Create or resume an upload

POST /trip-uploads

Example:

{
  "client_trip_id": "UUID",
  "start_time": "ISO timestamp",
  "end_time": "ISO timestamp",
  "schema_version": 1,
  "expected_gps_count": 3600,
  "expected_motion_count": 36000,
  "metadata": {
    "requested_motion_hz": 10,
    "motion_unit": "g",
    "recording_mode": "mixed",
    "motion_sensor_available_at_start": true,
    "motion_gaps": [
      {
        "start_time": "ISO timestamp",
        "end_time": "ISO timestamp",
        "reason": "background_suspended"
      }
    ]
  }
}

Allowed recording modes: foreground, background, mixed.
Gap reasons: background_suspended, sensor_unavailable, unknown.

Only label a gap background_suspended when supported by observed
app/sensor state; otherwise use unknown.

The counts and metadata describe the completed local recording.
Retries must send the same values.

Response:

{
  "upload_id": "UUID",
  "status": "uploading",
  "trip_id": null
}

- First creation returns 201.
- An identical repeated request returns the existing upload with 200.
- Conflicting details for the same recording return 409.
- An already finalized upload returns its existing trip_id.

## 4. Upload a chunk

PUT /trip-uploads/{uploadId}/chunks/{sequence}

Sequence numbers start at zero.

Example:

{
  "readings": [
    {
      "recorded_at": "ISO timestamp",
      "latitude": 43.4,
      "longitude": -80.3,
      "speed_mps": 12.5,
      "accuracy_m": 8
    }
  ],
  "motion_readings": [
    {
      "recorded_at": "ISO timestamp",
      "accel_x": 0.01,
      "accel_y": 0.02,
      "accel_z": 1.0,
      "unit": "g"
    }
  ]
}

Limits per chunk:

- At most 1,000 GPS readings.
- At most 1,000 motion readings.
- At most 256 KiB of UTF-8 JSON.
- At least one reading across both arrays.
- No more than 200 chunks per upload.

The mobile app splits chunks by both reading count and encoded bytes.
Retry a chunk with the same sequence and unchanged contents.

The backend validates timestamps, coordinates, units and finite values.
accuracy_m may be null when unavailable; otherwise it is non-negative.

Each original reading belongs to exactly one chunk.
Keep each sensor stream ordered across chunk sequences.
Chunks may arrive out of order.

- First accepted chunk returns 201.
- Identical retry returns 200 without inserting duplicates.
- Different contents at an existing sequence return 409.
- A new or changed chunk after finalization returns 409.
- An identical retry of a stored chunk remains safe after finalization.

Compare validated content consistently on the server.
Different JSON whitespace or object-key order must not cause conflicts.

## 5. Resume after interruption

GET /trip-uploads/{uploadId}

Response includes:

- upload_id
- client_trip_id
- status: uploading or finalized
- received_sequences
- received_gps_count
- received_motion_count
- trip_id, if finalized

The app stores upload_id and stable chunks locally, checks server
progress after reconnect/restart, and sends only missing chunks.

Status/progress and upload data are accessible only to their owner.

## 6. Finalize the upload

POST /trip-uploads/{uploadId}/finalize

{
  "chunk_count": 36,
  "gps_count": 3600,
  "motion_count": 36000
}

Before finalization, the backend verifies:

- All sequences from zero to chunk_count minus one exist.
- Stored totals match the manifest and original expected counts.
- Every reading and gap falls within the trip window.
- Sensor-stream ordering is valid across chunk boundaries.
- Trip duration is positive and no more than 7,200 seconds.
- Total GPS readings do not exceed 10,000.
- Total motion readings do not exceed 80,000.
- The authenticated driver owns the upload.

These are prototype limits and must be checked against actual capture.

Atomically assemble/save the trip and mark the upload finalized.
Concurrent finalization requests must produce one saved trip.

Response:

{
  "trip_id": "UUID",
  "upload_status": "finalized",
  "scoring_status": "pending"
}

The same successful finalization request is idempotent.
Later retries return the existing trip and its current scoring status.

Incomplete uploads stay staging data and are excluded from normal
trip history and scoring.

AB#91 must durably discover or queue finalized pending trips.
A crash after finalization must not leave scoring permanently unstarted.

## 7. Failures and local retention

- 400: invalid payload or unsupported contract version.
- 401: missing, invalid or expired authentication.
- 404: upload missing or owned by another account.
- 409: conflicting retry, incomplete manifest or invalid upload state.
- 413: chunk exceeds the byte limit.
- 503: temporary backend unavailability.

Return safe error codes without database details.

Retry network failures and temporary errors with bounded backoff.
After 401, restore the original account's session before resuming.
Do not upload another account's locally stored trips.

Do not retry validation/conflict errors unchanged.

Keep local readings/chunks until finalization is confirmed.
Chunk acceptance alone does not mean the trip is fully saved.

Scoring failure does not reverse successful trip finalization.

## 8. Work split and tests

Ishav:
- Backend endpoints and validation.
- Database migrations, staging storage and atomic finalization.
- Shared identity/idempotency protection.
- Integration with scoring lifecycle AB#91.

Johayer:
- Mobile capture, GPS accuracy and coverage metadata.
- Incremental local persistence and stable chunk construction.
- Coordination with Renato for resumable offline upload.

Renato:
- Reconnect/restart recovery and account-safe upload orchestration.
- Coordinate scoring lifecycle integration in AB#91.

Verify:
- A 60-minute trip and a two-hour-equivalent fixture.
- Byte/count boundaries.
- Duplicate, conflicting, missing and out-of-order chunks.
- Interrupted uploads and expired sessions.
- Concurrent/repeated finalization.
- Legacy/chunked identity conflicts.
- Two-account isolation.
- No scoring before finalization.
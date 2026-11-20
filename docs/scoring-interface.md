# Driving-score interface — AB#70

## Current status

No real scoring provider, endpoint, credentials or provider documentation
has been confirmed.

This is our proposed interface for implementation and team review.
Development can use the mock described below. Real-service integration
remains pending until its availability and requirements are confirmed.

## Flow

1. The signed-in driver saves a completed trip.
2. The backend loads that driver's saved trip and readings.
3. The backend submits the validated data to the scoring adapter.
4. The returned score is stored against the saved trip.
5. The dashboard retrieves the score through our backend.

The mobile app does not call the scoring provider directly.

## Scoring input

Use the saved server trip_id, not the mobile client_trip_id.

| Field | Meaning |
| --- | --- |
| trip_id | UUID of the saved trip |
| start_time | Trip start, ISO date-time with timezone |
| end_time | Trip end, ISO date-time with timezone |
| readings | Saved GPS readings |
| motion_readings | Saved accelerometer readings |

Each GPS reading contains:
- recorded_at: ISO date-time with timezone
- latitude: degrees, -90 to 90
- longitude: degrees, -180 to 180
- speed_mps: metres per second, or null when unavailable

Each motion reading contains:
- recorded_at: ISO date-time with timezone
- accel_x, accel_y, accel_z: finite numbers
- unit: "g" for the current mobile capture implementation

The backend must validate the units before scoring. It must not silently
treat acceleration in g as metres per second squared.

All reading timestamps must fall within the trip's time window.
Each reading array has a maximum of 10,000 entries.

Empty arrays are accepted by the existing trip-saving API. They must not
automatically produce a valid driving score.

## Proposed scoring result

Example only:

{
  "trip_id": "68e40d67-e480-40ea-bb8f-b9fc9da3dc90",
  "value": 75,
  "source": "mock",
  "scored_at": "2026-11-18T15:02:00Z"
}

- value: a number from 0 to 100; higher means better.
- source: "mock" or "external".
- scored_at: ISO date-time with timezone.
- trip_id: must match the trip submitted for scoring.

The 0–100 range is our proposed app contract. Any real provider's range
must be confirmed and explicitly converted if different.

Reject malformed responses, mismatched trip IDs and out-of-range scores.

## Proposed app endpoints

These endpoints are not implemented yet.

POST /trips/:tripId/score

- Requires the signed-in user's Bearer access token.
- The backend checks ownership and loads the stored readings.
- The caller cannot choose another driver or supply a score.
- Return 202 when scoring is accepted and still pending.
- Return 200 with the existing result if already completed.
- Repeated requests must not create duplicate scores or parallel jobs.

GET /trips/:tripId/score

- Requires the signed-in user's Bearer access token.
- Return the trip ID, scoring_status and score.
- scoring_status: pending, processing, completed or failed.
- score is null unless scoring completed successfully.
- A completed score includes value, source and scored_at.

HTTP errors:
- 400: malformed trip ID.
- 401: missing, invalid or expired access token.
- 404: trip missing or owned by another driver.
- 503: the backend cannot currently accept the scoring request.

Do not expose provider credentials or internal error details.

## Failures and retries

Trip saving must remain successful even when scoring fails.

Retry temporary network failures, timeouts, rate limits and provider
server errors using bounded attempts and backoff.

Do not keep retrying invalid input or malformed provider responses.
Record a safe failure code so the app can show a useful message.

Store at most one current score per trip. Task 73 will implement the
retry policy and handling of pending or failed scoring requests.

## Development mock

The mock returns a fixed example score of 75 for valid test fixtures.
It demonstrates integration only; it does not assess driving quality.

Every mock result must have source="mock".
The dashboard must display "Demo score — mock".
Never silently replace a failed real-service response with a mock score.

Keep mock mode explicitly configured for development.

## Follow-up work

- AB#71: implement scoring submission.
- AB#72: store the result against the correct trip.
- AB#73: implement failure handling and bounded retries.
- AB#74: test scoring and clearly labelled mock results.
- AB#80: expose authenticated score retrieval.
- AB#75–78: connect and test the dashboard.

Before real integration, confirm the provider URL, authentication,
supported fields, units, score range, limits and error responses.
Provider credentials belong on the backend only.
# DriveSense scoring rules — AB#85

## Rules used by the current app

`rules-v4-gps-speeding` uses GPS speed changes to estimate smoothness. A trip
needs at least 60 seconds of recording, 30 seconds of usable moving time,
0.5 km of estimated travel, and 70% usable GPS speed coverage. Adjacent speed
samples must be 0.5–2.5 seconds apart. Intervals implying a speed change faster
than 12 m/s² are excluded.

The GPS smoothness estimate counts acceleration of at least 3.0 m/s² and
braking of at least 3.5 m/s² sustained for at least two seconds. It applies
the distance-adjusted penalties below. When TomTom supplies matched posted
limits, five continuous seconds above the limit plus 5 km/h qualify a
speeding event. A short dip can be part of an already confirmed event, but it
cannot join two runs to reach the five-second minimum. The app shows the
fraction of usable moving time covered by those limits. A confirmed speeding
event reduces a positive smoothness score by at least one point.

## Proposed motion-based rules

The remaining sections describe `rules-v1-proposed`. The stored raw motion
rows do not include verified vehicle orientation or gravity preparation.
Physical-phone recordings with verified preparation are still needed to
validate these motion thresholds.

## 1. Inputs and units

Use the saved trip's GPS and accelerometer readings.

- GPS speed: metres per second.
- Display speed: km/h = metres per second × 3.6.
- Accelerometer: g. Convert to m/s² by multiplying by 9.81.
- Use reading timestamps to calculate elapsed time.
- Intended motion sampling rate: 10 Hz.
- Trip-duration target: up to two hours, subject to verification.

Do not interpret raw accelerometer magnitude as vehicle acceleration.
Gravity, phone orientation and sensor noise must be handled first.

## 2. Data preparation

- Order readings by timestamp and remove exact duplicates.
- Reject invalid coordinates, timestamps and non-finite values.
- Do not calculate changes across GPS gaps longer than 5 seconds.
- Mark motion gaps longer than 1 second as unavailable coverage.
- Record GPS accuracy and exclude fixes with reported accuracy
  worse than 30 metres. Missing accuracy means unverified quality.
- Use a securely mounted phone and establish its orientation.
- Smooth usable motion data with a 0.5-second moving average.
- Use GPS speed changes to confirm acceleration versus braking.
- Conflicting or insufficient evidence produces an uncertain event,
  which does not receive a deduction.

These quality limits are initial prototype settings.

## 3. Harsh acceleration and braking

Initial configurable thresholds:

| Event | Threshold | Minimum duration |
| --- | --- | --- |
| Harsh acceleration | Forward acceleration >= 3.0 m/s² | 0.5 seconds |
| Harsh braking | Forward acceleration <= -3.5 m/s² | 0.5 seconds |

Use gravity-corrected acceleration in the direction of travel.
Raw phone X/Y/Z axes alone cannot establish that direction.

GPS speed must change in the corresponding direction across the
surrounding usable readings. Otherwise, mark the event uncertain.

An event ends after acceleration remains below its trigger magnitude
for one second. Merge events of the same type separated by less than
two seconds. One continuous manoeuvre receives one deduction.

Store event type, start/end timestamps, peak acceleration and
GPS position when available.

## 4. Speeding

Obtain the applicable road speed limit from the selected provider.
Match the GPS location to a road with adequate confidence.

- Convert the GPS speed and road limit into km/h.
- Trigger speeding when speed exceeds the limit by more than 5 km/h
  continuously for at least 5 seconds.
- End the event after speed stays at or below that threshold
  for 3 seconds.
- Re-evaluate the threshold when the applicable road limit changes.
- Missing or ambiguous road limits remain unknown.
- Do not apply a default speed limit to every road.
- Do not count unavailable intervals as compliant driving.

Store measured speed, road limit, source, location and event duration.

## 5. Score calculation

Rule version: rules-v1-proposed.

For a trip with sufficient coverage:

deductions =
    (2 × confirmed harsh-acceleration events)
  + (3 × confirmed harsh-braking events)
  + (1 × total confirmed speeding seconds / 10)

normalization_distance = max(1, usable trip distance in kilometres)

score = round(
    max(0, min(100, 100 - deductions / normalization_distance))
)

Round only the final score.

This expresses deductions per kilometre, with a one-kilometre floor
to avoid excessive penalties on short trips. Check its behaviour
across different trip lengths before finalizing it.

## 6. Minimum data and coverage

Initial eligibility requirements:

- Trip duration of at least 60 seconds.
- Usable distance of at least 0.5 km.
- Usable GPS coverage for at least 80% of the trip.
- Usable motion coverage for at least 80% of usable driving time.
- Known road limits for at least 80% of usable moving GPS time.

Measure coverage using elapsed intervals, not reading counts.
Do not extend coverage across gaps or beyond trip boundaries.

If any requirement fails, return an insufficient-data or partial
assessment with coverage details and available events. Do not issue
an overall numeric score or silently assign 100.

GPS background capture does not imply background motion coverage.

## 7. Worked examples

Assume all eligibility requirements pass.

- 10 km, no confirmed events:
  deductions = 0; score = 100.

- 10 km, 2 acceleration events, 1 braking event,
  and 30 confirmed speeding seconds:
  deductions = 4 + 3 + 3 = 10; score = 99.

- 1 km, the same events:
  deductions = 10; score = 90.

- 10 km with insufficient motion or road-limit coverage:
  partial assessment; no overall numeric score.

A score describes detected behaviour within available coverage.
It is not proof that a trip was safe.

## 8. Integration and verification

- The backend owns the rules and score calculation.
- Score only finalized, fully uploaded trips.
- Store the rule version, event breakdown and coverage with the result.
- Clearly distinguish rule-based results from mock/demo results.
- Never silently replace calculation failure with a mock score.
- Define handling of existing demo scores before enabling real mode.

AB#92 covers capture quality, gaps and long-trip uploads.
AB#86 implements motion-event detection.
AB#87 implements road limits and speeding.
AB#88 implements calculation and storage.
AB#91 connects finalization, scoring and recovery.
AB#89 displays routes and events.
AB#90 verifies fixtures, boundary cases and phone recordings.

Test both sides of every threshold, duplicate events, noisy sensors,
phone rotation, missing data, changing road limits and different
trip lengths. Use synthetic data for dangerous driving events.

The rules remain proposed until these checks are recorded.
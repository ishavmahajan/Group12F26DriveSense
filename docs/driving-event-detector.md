# Driving-event detector — AB#86

This is an isolated, proposed-rules detector. It is not connected to the
live scoring adapter and does not calculate, save or award a numeric score.
The current API still returns explicitly labelled mock scores.

## Input boundary

`backend/src/scoring/driving-event-detector.ts` exports `detectDrivingEvents`.
It takes trip boundaries, GPS readings, declared motion gaps and **prepared
forward acceleration in m/s²**. Each prepared reading states whether gravity
was removed and the forward direction was established for that reading.
These flags describe evidence supplied by a trusted preparation component;
the detector cannot independently verify them. Never accept them from an
untrusted caller as proof of calibration.

Saved `accel_x`, `accel_y`, `accel_z` values in g cannot be passed directly.
Multiplying magnitude by 9.81 does not remove gravity or establish the car's
direction. A preparation component must handle gravity, mounting orientation
and changes of orientation first. Phone rotation must invalidate direction
verification until orientation is re-established. This preparation component
and its persisted evidence are not implemented here. No calibration evidence
exists in the current upload schema, so existing raw trips cannot yet produce
confirmed events through this detector. AB#86 remains incomplete end to end.

Empty prepared input returns no events and `preparation_required: true`.
Unverified prepared values can produce uncertain candidates, never confirmed
events. Any future calculator must exclude uncertain events from deductions.

## Detection

- Sort timestamps, remove exact duplicates and reject conflicting readings at
  the same instant. Reject invalid dates, coordinates, values and trip bounds.
- Split at gaps over one second and at declared unavailable motion intervals.
  Smoothing, duration qualification and merging never cross those breaks.
- Use a trailing 0.5-second time-weighted moving average, holding the preceding
  sample until the next timestamp. Require a full observed smoothing window.
- Acceleration triggers at >= 3.0 m/s²; braking at <= -3.5 m/s². A trigger must
  persist continuously for at least 0.5 seconds after smoothing.
- Release after one second below the trigger. Merge qualified events of the
  same type less than two seconds apart within the same covered segment.
- Event timestamps delimit the first and last observed trigger samples; they
  exclude recovery padding. End-of-recording candidates can qualify using
  observed samples without inventing future release time. Peak acceleration
  is the signed peak of the smoothed forward values.
- Require surrounding GPS speed readings with corresponding net speed change,
  known accuracy <= 30 m and no intervening GPS gaps over five seconds. Bad or
  unknown quality remains uncertain. No speed is inferred from coordinates.
- Return position from the most recent acceptable fix no more than five
  seconds before the event, or null. Never invent a location.

Rules can be overridden with finite positive settings for controlled fixture
tests. Thresholds and smoothing are prototype settings, not validated safety
claims. The rule version is `rules-v1-proposed`.

## Verification and remaining work

`backend/test/driving-events.test.ts` exercises both event types, thresholds,
minimum duration, smoothing/noise, release/merge, sensor and declared gaps,
unverified orientation/gravity, GPS quality/direction, duplicates, invalid
input, irregular timing and a 120-minute 10 Hz fixture.

Physical-phone calibration and rotation testing remain outstanding. This PR
does not implement speeding/road limits (AB#87), overall scoring and storage
(AB#88), finalization-triggered scoring/recovery (AB#91), or mobile display.
The proposed full scoring rules are in PR #47. This branch is stacked on the
chunk-upload backend in PR #48; merge that dependency before retargeting this
PR to main.

export const MIN_GPS_SPEED_COVERAGE = 0.7;

type SpeedSample = { recorded_at: string; speed_mps?: number | null };

export function assessGpsSpeed(
  readings: readonly SpeedSample[],
  startTime: string,
  endTime: string,
) {
  const start = Date.parse(startTime);
  const end = Date.parse(endTime);
  const tripSeconds = (end - start) / 1000;
  const speedsByTime = new Map<number, number | null>();

  for (const reading of readings) {
    const time = Date.parse(reading.recorded_at);
    const speed = reading.speed_mps;
    if (!Number.isFinite(time) || time < start || time > end ||
        speed == null || !Number.isFinite(speed) || speed < 0 || speed > 80) continue;

    if (speedsByTime.has(time) && speedsByTime.get(time) !== speed) {
      speedsByTime.set(time, null);
    } else {
      speedsByTime.set(time, speed);
    }
  }

  const samples = [...speedsByTime.entries()].sort(([a], [b]) => a - b);
  let observedSeconds = 0;
  let movingSeconds = 0;
  let distanceKm = 0;
  let accelerationEvents = 0;
  let brakingEvents = 0;
  let event: 'acceleration' | 'braking' | null = null;
  let eventSeconds = 0;

  const finishEvent = () => {
    if (eventSeconds >= 2) {
      if (event === 'acceleration') accelerationEvents++;
      if (event === 'braking') brakingEvents++;
    }
    event = null;
    eventSeconds = 0;
  };

  for (let i = 1; i < samples.length; i++) {
    const [previousTime, previousSpeed] = samples[i - 1];
    const [time, speed] = samples[i];
    const seconds = (time - previousTime) / 1000;
    if (previousSpeed === null || speed === null || seconds < 0.5 || seconds > 2.5) {
      finishEvent();
      continue;
    }

    const acceleration = (speed - previousSpeed) / seconds;
    if (Math.abs(acceleration) > 12) {
      finishEvent();
      continue;
    }

    const averageSpeed = (previousSpeed + speed) / 2;
    observedSeconds += seconds;
    if (averageSpeed >= 1) {
      movingSeconds += seconds;
      distanceKm += averageSpeed * seconds / 1000;
    }

    const next = acceleration >= 3 ? 'acceleration' : acceleration <= -3.5 ? 'braking' : null;
    if (next !== event) finishEvent();
    if (next !== null) {
      event = next;
      eventSeconds += seconds;
    }
  }
  finishEvent();

  const coverage = tripSeconds > 0 ? observedSeconds / tripSeconds : 0;
  const eligible = tripSeconds >= 60 && tripSeconds <= 7200 &&
    coverage >= MIN_GPS_SPEED_COVERAGE && movingSeconds >= 30 && distanceKm >= 0.5;
  const deductions = (2 * accelerationEvents + 3 * brakingEvents) / Math.max(1, distanceKm);

  return {
    value: eligible ? Math.max(0, Math.round(100 - deductions)) : null,
    coverage,
    distanceKm,
    movingSeconds,
    accelerationEvents,
    brakingEvents,
  };
}

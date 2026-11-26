type TimedMotion = { recorded_at: string; sensor_timestamp_s?: number; received_at_ms?: number };

// Native timestamps measure sample time; JS callback arrival can be batched.
// The minimum observed delivery offset aligns the sensor clock to wall time
// without manufacturing spacing. This is clock alignment, not calibration.
export function createMotionTimestamps() {
  let offset: number | null = null;
  return {
    observe(sensorSeconds: number | undefined, receivedMs: number) {
      if (typeof sensorSeconds !== 'number' || !Number.isFinite(sensorSeconds) || sensorSeconds < 0) return;
      const sampleMs = sensorSeconds * 1000;
      if (!Number.isSafeInteger(Math.round(sampleMs)) || !Number.isFinite(receivedMs)) return;
      const candidate = receivedMs - sampleMs;
      offset = offset === null ? candidate : Math.min(offset, candidate);
    },
    normalize<T extends TimedMotion>(rows: readonly T[]): T[] {
      return rows.map(row => {
        const native = row.sensor_timestamp_s;
        if (offset === null || native === undefined || !Number.isFinite(native) || native < 0 ||
            !Number.isSafeInteger(Math.round(native * 1000))) return { ...row };
        const mapped = new Date(Math.round(native * 1000 + offset));
        return Number.isFinite(mapped.getTime()) ? { ...row, recorded_at: mapped.toISOString() } : { ...row };
      });
    },
  };
}

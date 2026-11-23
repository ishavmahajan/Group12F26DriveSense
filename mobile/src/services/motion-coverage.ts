import type { MotionGap, UploadMetadata } from '@/types/trip-upload';

// Conservative coverage evidence, not gravity removal or vehicle calibration.
export function createMotionCoverage(now: () => number = Date.now) {
  let running = false, available = false, start = 0, end: number | null = null;
  let state = 'active', gapStart: number | null = null;
  let foreground = false, background = false;
  let gaps: MotionGap[] = [];
  const close = (at: number) => {
    if (gapStart !== null && at > gapStart) gaps.push({ start_time: new Date(gapStart).toISOString(), end_time: new Date(at).toISOString(), reason: 'background_suspended' });
    gapStart = null;
  };
  return {
    start(at: number, appState: string) {
      running = true; available = false; start = at; end = null; state = appState; gaps = [];
      foreground = appState === 'active'; background = !foreground; gapStart = foreground ? null : at;
    },
    available(value: boolean) { if (running) available = value; },
    appState(next: string) {
      if (!running || next === state) return;
      const at = Math.max(start, now());
      if (next !== 'active') { background = true; gapStart ??= at; }
      else { foreground = true; close(at); }
      state = next;
    },
    stop(at = now()) { if (running) { end = Math.max(start, at); close(end); running = false; } },
    snapshot(at = now()): UploadMetadata {
      const stop = end ?? Math.max(start, at);
      const motionGaps = available ? [...gaps] : stop > start
        ? [{ start_time: new Date(start).toISOString(), end_time: new Date(stop).toISOString(), reason: 'sensor_unavailable' as const }] : [];
      if (available && gapStart !== null && stop > gapStart) motionGaps.push({ start_time: new Date(gapStart).toISOString(), end_time: new Date(stop).toISOString(), reason: 'background_suspended' });
      return { requested_motion_hz: 10, motion_unit: 'g', recording_mode: foreground && background ? 'mixed' : background ? 'background' : 'foreground',
        motion_sensor_available_at_start: available, motion_gaps: motionGaps };
    },
  };
}

import type { TripScore } from './score-contract';

export type ScoreView = { result: TripScore | null; busy: boolean; message: string | null; exhausted: boolean };
type Api = { load(signal: AbortSignal): Promise<TripScore>; request(action: 'retry' | 'rescore', signal: AbortSignal): Promise<TripScore> };
type Clock = { now(): number; set(callback: () => void, delay: number): unknown; clear(timer: unknown): void };
const realClock: Clock = { now: Date.now, set: (fn, ms) => setTimeout(fn, ms), clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>) };
export const emptyScoreView = (): ScoreView => ({ result: null, busy: false, message: null, exhausted: false });

// One monitor per account and server trip ID. Never stores credentials or
// writes upload state. All execution requests require an explicit button press.
export function createScoreMonitor(api: Api, publish: (view: ScoreView) => void, clock: Clock = realClock) {
  let view = emptyScoreView(), active = false, generation = 0, reads = 0, blockedUntil = 0;
  let pollTimer: unknown, timeoutTimer: unknown, controller: AbortController | undefined;
  const update = (patch: Partial<ScoreView>) => { view = { ...view, ...patch }; publish(view); };
  const cancel = () => {
    generation++; controller?.abort(); controller = undefined;
    clock.clear(pollTimer); clock.clear(timeoutTimer); pollTimer = timeoutTimer = undefined;
  };
  async function run(action?: 'retry' | 'rescore') {
    if (!active || view.busy) return;
    if (action && clock.now() < blockedUntil) { update({ message: 'Please wait before requesting scoring again.' }); return; }
    const token = ++generation;
    controller = new AbortController(); const signal = controller.signal;
    clock.clear(pollTimer); update({ busy: true, message: null, exhausted: false });
    timeoutTimer = clock.set(() => {
      if (token !== generation) return;
      controller?.abort(); generation++;
      update({ busy: false, message: 'The request timed out. Refresh to check the saved assessment.' });
    }, 10000);
    try {
      const result = action ? await api.request(action, signal) : await api.load(signal);
      if (!active || token !== generation || signal.aborted) return;
      clock.clear(timeoutTimer);
      if (action) reads = 0; else reads++;
      update({ result, busy: false });
      if (result.scoring_status === 'pending' || result.scoring_status === 'processing') {
        if (reads < 12) pollTimer = clock.set(() => { void run(); }, 5000);
        else update({ exhausted: true, message: 'Scoring is still pending. Refresh later; your trip is saved.' });
      }
    } catch (error) {
      if (!active || token !== generation || signal.aborted) return;
      clock.clear(timeoutTimer);
      const failure = error as { kind?: string; retryMs?: number };
      if (failure.kind === 'cooldown') blockedUntil = clock.now() + (failure.retryMs ?? 60000);
      const auth = failure.kind === 'sign-in-required' || failure.kind === 'other-account';
      update({ busy: false, ...(auth || failure.kind === 'not-found' ? { result: null } : {}), message: auth ? 'Please sign in again to view this assessment.' :
        failure.kind === 'not-found' ? 'Trip not found for this account.' : failure.kind === 'cooldown' ? 'Please wait before requesting scoring again.' :
        failure.kind === 'conflict' ? 'This assessment cannot be retried or replaced. Refresh its status.' :
        'Could not confirm the assessment. Check your connection and refresh.' });
    }
  }
  return {
    start() { cancel(); active = true; reads = 0; update({ busy: false, message: null, exhausted: false }); void run(); },
    stop(message?: string) { active = false; cancel(); update({ busy: false, ...(message ? { message } : {}) }); },
    refresh() { if (view.busy) return; reads = 0; void run(); },
    request(action: 'retry' | 'rescore') { void run(action); },
  };
}

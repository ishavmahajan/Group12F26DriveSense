import { isOnline, type NetworkSnapshot } from './reconnect-detector';

type Subscription = { remove(): void };
type Dependencies = {
  getNetworkState(): Promise<NetworkSnapshot>;
  listenNetwork(listener: (state: NetworkSnapshot) => void): Subscription;
  currentAppState(): string | null;
  listenAppState(listener: (state: string) => void): Subscription;
};

// Recheck on foreground: OS network events may be missed while Settings is open.
// A delayed snapshot must never overwrite a more recent event or survive cleanup.
export function watchUploadConnection(deps: Dependencies, recover: () => void) {
  let alive = true;
  let active = deps.currentAppState() === 'active';
  let online: boolean | null = null;
  let foregroundRecovery = false;
  let revision = 0;
  function observe(state: NetworkSnapshot) {
    const next = isOnline(state);
    const reconnected = online === false && next;
    online = next;
    if (active && next && (reconnected || foregroundRecovery)) {
      foregroundRecovery = false;
      recover();
    }
  }
  async function read() {
    const requested = ++revision;
    try {
      const state = await deps.getNetworkState();
      if (alive && requested === revision) observe(state);
    } catch { /* A later event or manual retry can recover. */ }
  }
  const network = deps.listenNetwork(state => {
    if (!alive) return;
    revision += 1;
    observe(state);
  });
  const app = deps.listenAppState(state => {
    if (!alive) return;
    const resuming = !active && state === 'active';
    active = state === 'active';
    revision += 1;
    if (resuming) {
      foregroundRecovery = true;
      void read();
    }
  });
  void read();
  return () => { alive = false; revision += 1; network.remove(); app.remove(); };
}

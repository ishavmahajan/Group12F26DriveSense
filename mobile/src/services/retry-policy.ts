// How long to wait before each automatic retry of temporary upload failures:
// 30 seconds, then 2 minutes, then 10 minutes. After that, retries stop until
// the driver taps "Upload now", the connection comes back, or an upload works.
export const RETRY_DELAYS_MS: readonly number[] = [30_000, 120_000, 600_000];

export function createRetryPolicy(delays: readonly number[] = RETRY_DELAYS_MS) {
  let attempt = 0;
  return {
    // The wait before the next retry, or null when retries are used up
    next(): number | null {
      return attempt < delays.length ? delays[attempt++] : null;
    },
    // Start the schedule over (after a success, a manual try or a reconnect)
    reset() {
      attempt = 0;
    },
  };
}

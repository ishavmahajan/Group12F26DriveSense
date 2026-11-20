import type { ScoringAdapter } from "../types/scoring";
import { ScoringProviderError } from "./scoring-provider-error";

type Wait = (milliseconds: number) => Promise<void>;

const RETRY_DELAYS_MS: readonly number[] = [500, 1000];

const wait: Wait = (milliseconds) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });

export function createRetryingScoringAdapter(
  adapter: ScoringAdapter,
  waitForRetry: Wait = wait,
): ScoringAdapter {
  return {
    async score(trip) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await adapter.score(trip);
        } catch (error) {
          const delay = RETRY_DELAYS_MS[attempt];

          if (
            !(error instanceof ScoringProviderError) ||
            !error.retryable ||
            delay === undefined
          ) {
            throw error;
          }

          await waitForRetry(delay);
        }
      }
    },
  };
}
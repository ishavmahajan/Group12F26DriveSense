import type { TripPayload } from './trip-service';
import type { LocalTrip } from '@/types/local-trip';

type Dependencies = {
  newId: () => string;
  saveLocal: (accountId: string, trip: TripPayload, clientTripId: string) => Promise<LocalTrip>;
  upload: (trip: TripPayload, clientTripId: string, accountId: string) => Promise<string>;
  markSynced: (accountId: string, clientTripId: string, serverTripId: string) => Promise<void>;
  warn: (message: string, error: unknown) => void;
};

// The first attempted upload fixes the ID for this recording. Pass it into
// SQLite as well, so recovering storage cannot give a retry a different ID.
export function createRecordedTripSaver(deps: Dependencies) {
  const identities = new Map<string, string>();

  return async (accountId: string, trip: TripPayload): Promise<string> => {
    const key = JSON.stringify([accountId, trip.start_time]);
    const previousId = identities.get(key);
    let clientTripId = previousId ?? deps.newId();
    let local: LocalTrip | null = null;

    try {
      local = await deps.saveLocal(accountId, trip, clientTripId);
    } catch (error) {
      // Legacy single-request saves can still succeed without local storage.
      deps.warn('Could not keep trip on the phone:', error);
      // A chunk session must have a durable payload before reserving an ID on
      // the server, so an app restart can recreate its exact upload plan.
      if (trip.upload_schema_version === 1) throw Object.assign(new Error('Local recording storage failed.'), { kind: 'temporary', code: 'local_storage' });
    }

    if (local) {
      if (previousId && local.clientTripId !== previousId) {
        // Never send an already-attempted trip under a second identity.
        throw new Error('The stored trip ID changed. Retry cannot safely upload this trip.');
      }
      clientTripId = local.clientTripId;
    }
    identities.set(key, clientTripId);

    const serverTripId = await deps.upload(local?.payload ?? trip, clientTripId, accountId);
    if (local) {
      await deps.markSynced(accountId, clientTripId, serverTripId).catch((error) =>
        deps.warn('Could not mark the trip as synced on the phone:', error),
      );
    }
    return serverTripId;
  };
}


import type { TripPayload } from '@/services/trip-service';

// 'pending' until the backend confirms it saved the trip, then 'synced'
export type LocalTripStatus = 'pending' | 'synced';

// A finished trip kept on the phone, so it isn't lost if uploading fails or the
// app closes. Every trip belongs to the account that recorded it.
export type LocalTrip = {
  clientTripId: string; // UUID made on the phone; stays the same for every upload attempt
  accountId: string; // the account that recorded the trip
  status: LocalTripStatus;
  startTime: string; // ISO date-time
  endTime: string; // ISO date-time
  gpsReadingCount: number;
  serverTripId: string | null; // the backend's trip ID, once synced
  createdAt: string; // when the trip was saved on the phone
  updatedAt: string;
  payload: TripPayload; // immutable recording used to resume the same upload
};

// A trip without its readings, for lists
export type LocalTripSummary = Omit<LocalTrip, 'payload'>;


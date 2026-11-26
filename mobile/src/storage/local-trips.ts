import { randomUUID } from 'expo-crypto';
import * as SQLite from 'expo-sqlite';

import type { TripPayload } from '@/services/trip-service';
import type { LocalTrip, LocalTripStatus, LocalTripSummary } from '@/types/local-trip';

// Finished trips are kept in a SQLite database on the phone, one row per trip.
// Every query is filtered by account, so one account never sees or uploads
// another account's trips.
//
// The immutable recording, upload version and coverage metadata are stored in a
// single column, so new reading types are kept without changing this table.

const DATABASE_NAME = 'drivesense.db';
const SCHEMA_VERSION = 1;

type LocalTripRow = {
  client_trip_id: string;
  account_id: string;
  status: LocalTripStatus;
  start_time: string;
  end_time: string;
  gps_reading_count: number;
  server_trip_id: string | null;
  created_at: string;
  updated_at: string;
};

type LocalTripRowWithPayload = LocalTripRow & { payload: string };

const SUMMARY_COLUMNS = `client_trip_id, account_id, status, start_time, end_time,
  gps_reading_count, server_trip_id, created_at, updated_at`;

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

// Opens the database once and creates or upgrades the table if needed
function getDatabase() {
  databasePromise ??= (async () => {
    const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');

    if ((version?.user_version ?? 0) < SCHEMA_VERSION) {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS local_trips (
          client_trip_id TEXT PRIMARY KEY NOT NULL,
          account_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'synced')),
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          gps_reading_count INTEGER NOT NULL,
          server_trip_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload TEXT NOT NULL,
          -- The same recording can't be stored twice for an account
          UNIQUE (account_id, start_time)
        );
        CREATE INDEX IF NOT EXISTS local_trips_account_status_idx
          ON local_trips (account_id, status, start_time DESC);
        PRAGMA user_version = ${SCHEMA_VERSION};
      `);
    }
    return db;
  })().catch((error) => {
    databasePromise = null; // let the next call try again
    throw error;
  });

  return databasePromise;
}

function toSummary(row: LocalTripRow): LocalTripSummary {
  return {
    clientTripId: row.client_trip_id,
    accountId: row.account_id,
    status: row.status,
    startTime: row.start_time,
    endTime: row.end_time,
    gpsReadingCount: row.gps_reading_count,
    serverTripId: row.server_trip_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Saves a finished trip for an account as 'pending'. Saving the same recording
// again (same account and start time) returns the trip that's already stored.
export async function saveLocalTrip(
  accountId: string,
  payload: TripPayload,
  clientTripId: string = randomUUID(),
): Promise<LocalTrip> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.runAsync(
    `INSERT OR IGNORE INTO local_trips
      (client_trip_id, account_id, status, start_time, end_time,
       gps_reading_count, server_trip_id, created_at, updated_at, payload)
     VALUES (?, ?, 'pending', ?, ?, ?, NULL, ?, ?, ?)`,
    clientTripId,
    accountId,
    payload.start_time,
    payload.end_time,
    payload.readings.length,
    now,
    now,
    JSON.stringify(payload),
  );

  const row = await db.getFirstAsync<LocalTripRowWithPayload>(
    `SELECT ${SUMMARY_COLUMNS}, payload FROM local_trips
     WHERE account_id = ? AND start_time = ?`,
    accountId,
    payload.start_time,
  );
  if (!row) {
    throw new Error('The trip was not saved on the phone');
  }
  return { ...toSummary(row), payload: JSON.parse(row.payload) as TripPayload };
}

// One trip with its readings, or null if this account has no such trip
export async function getLocalTrip(
  accountId: string,
  clientTripId: string,
): Promise<LocalTrip | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<LocalTripRowWithPayload>(
    `SELECT ${SUMMARY_COLUMNS}, payload FROM local_trips
     WHERE account_id = ? AND client_trip_id = ?`,
    accountId,
    clientTripId,
  );
  return row ? { ...toSummary(row), payload: JSON.parse(row.payload) as TripPayload } : null;
}

// An account's trips, newest first, without their readings.
// Pass a status to get only pending or only synced trips.
export async function listLocalTrips(
  accountId: string,
  status?: LocalTripStatus,
): Promise<LocalTripSummary[]> {
  const db = await getDatabase();
  const rows = status
    ? await db.getAllAsync<LocalTripRow>(
        `SELECT ${SUMMARY_COLUMNS} FROM local_trips
         WHERE account_id = ? AND status = ? ORDER BY start_time DESC`,
        accountId,
        status,
      )
    : await db.getAllAsync<LocalTripRow>(
        `SELECT ${SUMMARY_COLUMNS} FROM local_trips
         WHERE account_id = ? ORDER BY start_time DESC`,
        accountId,
      );
  return rows.map(toSummary);
}

// Records that the backend confirmed it saved this trip
export async function markLocalTripSynced(
  accountId: string,
  clientTripId: string,
  serverTripId: string,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE local_trips SET status = 'synced', server_trip_id = ?, updated_at = ?
     WHERE account_id = ? AND client_trip_id = ?`,
    serverTripId,
    new Date().toISOString(),
    accountId,
    clientTripId,
  );
}


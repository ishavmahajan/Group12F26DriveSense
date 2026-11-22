import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateTripUpload, FinalizeTripUpload, TripChunk, UploadOutcome } from "../types/trip-upload";

type Result = { data: UploadOutcome | null; error: { message: string } | null };
export type TripUploadRepository = {
  create(driverId: string, input: CreateTripUpload): Promise<Result>;
  get(driverId: string, uploadId: string): Promise<Result>;
  put(driverId: string, uploadId: string, sequence: number, chunk: TripChunk): Promise<Result>;
  finalize(driverId: string, uploadId: string, manifest: FinalizeTripUpload): Promise<Result>;
};

export function createTripUploadRepository(client: SupabaseClient): TripUploadRepository {
  return {
    async create(driverId, input) {
      return client.rpc("create_trip_upload", { p_driver_id: driverId, p_input: input });
    },
    async get(driverId, uploadId) {
      return client.rpc("get_trip_upload", { p_driver_id: driverId, p_upload_id: uploadId });
    },
    async put(driverId, uploadId, sequence, chunk) {
      return client.rpc("put_trip_upload_chunk", { p_driver_id: driverId, p_upload_id: uploadId, p_sequence: sequence, p_chunk: chunk });
    },
    async finalize(driverId, uploadId, manifest) {
      return client.rpc("finalize_trip_upload", { p_driver_id: driverId, p_upload_id: uploadId, p_manifest: manifest });
    },
  };
}

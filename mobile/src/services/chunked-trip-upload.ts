import type { TripPayload } from './trip-service';
import { isUuid, planTripUpload } from './trip-upload-plan';
import { failureKindForStatus, uploadFailure } from './upload-errors';

type Request = (url: string, init: RequestInit, accountId: string) => Promise<Response>;
type Plan = ReturnType<typeof planTripUpload>;
const malformed = (uploadStage?: string): never => { throw Object.assign(uploadFailure('The upload response could not be confirmed. Your trip remains saved.', 'temporary', undefined, 'invalid_upload_response'), { uploadStage }); };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function createChunkedTripUploader(request: Request, baseUrl: string, timeoutMs = 30_000) {
  const running = new Map<string, { plan: Plan; promise: Promise<string> }>();
  async function json(path: string, method: string, account: string, body?: string): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const stage = path.endsWith('/finalize') ? 'finalize' : path.includes('/chunks/') ? 'chunk' : method === 'GET' ? 'progress' : 'create';
    const timeoutError = () => Object.assign(uploadFailure('Trip upload timed out. Your trip remains saved.', 'temporary', undefined, 'upload_timeout'), { uploadStage: stage });
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(timeoutError());
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    async function perform() {
      const response = await request(`${baseUrl}/trip-uploads${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, signal: controller.signal, ...(body === undefined ? {} : { body }),
      }, account);
      if (!response.ok) throw uploadFailure(`Trip upload failed (${response.status}). Your trip remains saved.`, failureKindForStatus(response.status), response.status);
      const text = await response.text();
      if (controller.signal.aborted || text.length > 65536) return malformed();
      let data: unknown;
      try { data = JSON.parse(text); } catch { return malformed(); }
      return object(data) ? data : malformed();
    }
    try {
      // Aborting fetch alone cannot time out an authentication refresh that has
      // not reached fetch yet. Bound the entire request, including response read.
      return await Promise.race([perform(), aborted]);
    } catch (error) {
      if (controller.signal.aborted) throw timeoutError();
      if (error && typeof error === 'object') throw Object.assign(error, { uploadStage: stage });
      throw Object.assign(uploadFailure('Upload request failed.', 'temporary'), { uploadStage: stage });
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
    }
  }

  async function run(plan: Plan, account: string): Promise<string> {
    const created = await json('', 'POST', account, plan.createBody);
    if (!isUuid(created.upload_id) || !['uploading', 'finalized'].includes(String(created.status))) return malformed('create');
    if (created.status === 'finalized') return isUuid(created.trip_id) ? created.trip_id : malformed('create');
    if (created.trip_id !== null) return malformed('create');
    const id = created.upload_id;
    const progress = await json(`/${id}`, 'GET', account);
    if (progress.upload_id !== id || progress.client_trip_id !== plan.clientTripId || !['uploading', 'finalized'].includes(String(progress.status))) return malformed('progress');
    if (progress.status === 'finalized') return isUuid(progress.trip_id) ? progress.trip_id : malformed('progress');
    if (progress.trip_id !== null || !Array.isArray(progress.received_sequences)) return malformed('progress');
    const received = new Set<number>();
    let gps = 0, motion = 0;
    for (const sequence of progress.received_sequences) {
      if (!Number.isInteger(sequence) || sequence < 0 || sequence >= plan.bodies.length || received.has(sequence)) return malformed('progress');
      received.add(sequence); gps += plan.counts[sequence].gps; motion += plan.counts[sequence].motion;
    }
    if (gps !== progress.received_gps_count || motion !== progress.received_motion_count) return malformed('progress');
    for (let i = 0; i < plan.bodies.length; i++) {
      if (received.has(i)) continue;
      const accepted = await json(`/${id}/chunks/${i}`, 'PUT', account, plan.bodies[i]);
      if (accepted.upload_id !== id || accepted.sequence !== i || accepted.accepted !== true) return malformed('chunk');
    }
    const final = await json(`/${id}/finalize`, 'POST', account, plan.manifestBody);
    if (final.upload_status !== 'finalized' || !isUuid(final.trip_id)) return malformed('finalize');
    return final.trip_id;
  }
  return (trip: TripPayload, clientTripId: string, account: string): Promise<string> => {
    if (!account) return Promise.reject(uploadFailure('Please sign in again to upload this trip.', 'sign-in-required'));
    let plan: Plan;
    try { plan = planTripUpload(trip, clientTripId); } catch (error) { return Promise.reject(error); }
    const key = JSON.stringify([account, plan.clientTripId]), existing = running.get(key);
    if (existing) {
      if (existing.plan.createBody !== plan.createBody || existing.plan.bodies.length !== plan.bodies.length ||
          existing.plan.bodies.some((body, i) => body !== plan.bodies[i])) return Promise.reject(uploadFailure('This trip changed during upload. It remains saved.', 'rejected'));
      return existing.promise;
    }
    const promise = run(plan, account).finally(() => { running.delete(key); });
    running.set(key, { plan, promise });
    return promise;
  };
}

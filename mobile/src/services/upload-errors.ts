// Why an upload failed, which decides what happens next:
// - temporary: no connection, a timeout or a server problem; try again later
// - sign-in-required: the session is gone or was rejected; ask the driver to sign in
// - other-account: the trip belongs to a different account than the one signed in;
//   never upload it under this account
// - rejected: the backend refused the trip itself; retrying won't help
export type UploadFailureKind = 'temporary' | 'sign-in-required' | 'other-account' | 'rejected';

const KINDS: readonly string[] = ['temporary', 'sign-in-required', 'other-account', 'rejected'];

// An error that knows why the upload failed
export function uploadFailure(message: string, kind: UploadFailureKind, status?: number, code?: string) {
  return Object.assign(new Error(message), { kind, status, code });
}

// What an HTTP error status means for retrying
export function failureKindForStatus(status: number): UploadFailureKind {
  if (status === 401) return 'sign-in-required';
  if (status === 408 || status === 429 || status >= 500) return 'temporary';
  return 'rejected';
}

// Errors without a known cause (for example fetch failing because the phone is
// offline) count as temporary: the trip stays on the phone and is tried again.
export function classifyUploadError(error: unknown): UploadFailureKind {
  const kind = (error as { kind?: unknown } | null)?.kind;
  return typeof kind === 'string' && KINDS.includes(kind) ? (kind as UploadFailureKind) : 'temporary';
}



// UI diagnostics are drawn from fixed client-side categories. Never display a
// server body, URL, credential, sensor payload or arbitrary exception text.
export function describeUploadFailure(error: unknown): string {
  const failure = error as { kind?: string; status?: number; code?: string; uploadStage?: string; message?: string } | null;
  const stages: Record<string, string> = { create: 'Starting upload', progress: 'Checking saved chunks', chunk: 'Sending a chunk', finalize: 'Finalizing the trip' };
  const prefix = failure?.uploadStage && Object.hasOwn(stages, failure.uploadStage) ? `${stages[failure.uploadStage]}: ` : '';
  const kind = classifyUploadError(error);
  if (kind === 'sign-in-required') return 'Please sign in again before uploading this trip.';
  if (kind === 'other-account') return 'Sign in to the account that recorded this trip.';
  const recordingReasons: Record<string, string> = {
    invalid_sensor_time: 'A recorded timestamp is invalid.',
    conflicting_timestamps: 'Two sensor readings have the same timestamp but different values. The recording has been kept.',
    invalid_metadata: 'Motion coverage metadata is invalid. The recording has been kept.',
    invalid_gps: 'A GPS reading is invalid. The recording has been kept.',
    invalid_motion: 'An acceleration reading or its unit is invalid. The recording has been kept.',
    invalid_duration: 'Trip duration must be positive and at most two hours.',
    recording_limits: 'The recording exceeds the supported sensor count. The full recording has been kept.',
    invalid_recording: 'The saved recording failed upload validation. The recording has been kept.',
  };
  if (failure?.code && Object.hasOwn(recordingReasons, failure.code)) return prefix + recordingReasons[failure.code];
  if (failure?.code === 'session_refresh_unavailable') return 'Session refresh could not connect. Reconnect and retry; this is not a confirmed sign-out.';
  if (failure?.code === 'local_storage') return 'Could not save the recording on this phone. Check available storage and retry.';
  if (failure?.code === 'upload_timeout') return prefix + 'The request timed out. Check the connection and retry.';
  if (failure?.code === 'invalid_upload_response') return prefix + 'The backend response could not be confirmed. Retry will check saved progress.';
  if (failure?.status === 409) return prefix + 'This upload conflicts with stored data (409). Retry cannot replace the stored data.';
  if (failure?.status && Number.isInteger(failure.status) && failure.status >= 400 && failure.status <= 599) {
    return prefix + `The backend returned HTTP ${failure.status}. ` + (kind === 'temporary' ? 'Retry when the service is reachable.' : 'This recording needs attention before it can upload.');
  }
  return prefix + 'Could not reach the upload service. Check that the phone can reach the backend, then retry.';
}

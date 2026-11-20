// Why an upload failed, which decides what happens next:
// - temporary: no connection, a timeout or a server problem; try again later
// - sign-in-required: the session is gone or was rejected; ask the driver to sign in
// - other-account: the trip belongs to a different account than the one signed in;
//   never upload it under this account
// - rejected: the backend refused the trip itself; retrying won't help
export type UploadFailureKind = 'temporary' | 'sign-in-required' | 'other-account' | 'rejected';

const KINDS: readonly string[] = ['temporary', 'sign-in-required', 'other-account', 'rejected'];

// An error that knows why the upload failed
export function uploadFailure(message: string, kind: UploadFailureKind, status?: number) {
  return Object.assign(new Error(message), { kind, status });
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

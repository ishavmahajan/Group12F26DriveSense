// The account that trips are recorded and saved under.
//
// Placeholder until sign-in exists (AB#39 / AB#40): every trip is stored under
// this fixed ID for now. When sign-in is added, this hook should return the
// signed-in Supabase user's ID instead, so trips stay with the account that
// recorded them. Trips saved under the placeholder are never uploaded under a
// real account, because the account ID is stored with each trip.
export const PLACEHOLDER_ACCOUNT_ID = 'local-placeholder-account';

export function useRecordingAccountId(): string {
  return PLACEHOLDER_ACCOUNT_ID;
}

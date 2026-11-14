import { useAuth } from '@/auth/auth-provider';

export function useRecordingAccountId(): string {
  const { session } = useAuth();
  if (!session) throw new Error('A signed-in account is required to access trips.');
  return session.user.id;
}

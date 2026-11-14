import AppTabs from '@/components/app-tabs';
import { useAuth } from '@/auth/auth-provider';
export default function SignedInLayout() {
  const { session } = useAuth();
  return <AppTabs key={session?.user.id} />;
}

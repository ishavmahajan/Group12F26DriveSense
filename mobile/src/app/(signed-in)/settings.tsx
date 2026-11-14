import { useRef, useState } from 'react';
import { useAuth } from '@/auth/auth-provider';
import { supabase } from '@/auth/supabase';
import { isAccountBusy, useAccountBusy } from '@/auth/account-activity';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';

export default function SettingsScreen() {
  const { session } = useAuth();
  const active = useAccountBusy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signingOut = useRef(false);
  async function signOut() {
    if (signingOut.current || isAccountBusy() || !supabase) return;
    signingOut.current = true;
    setBusy(true);
    setError(null);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) setError('Could not sign out. Please try again.');
    } catch { setError('Could not sign out. Please try again.'); }
    finally { signingOut.current = false; setBusy(false); }
  }
  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.content}>
          <Text style={styles.kicker}>Trip Tracker</Text>
          <Text style={styles.title}>Settings</Text>
          <Text style={styles.subtitle}>{session?.user.email}</Text>
          <Text style={styles.subtitle}>Pending trips stay on this phone for this account.</Text>
          {active && <Text style={styles.subtitle}>Stop your trip and wait for uploads to finish before signing out.</Text>}
          {error && <Text accessibilityRole="alert" style={styles.subtitle}>{error}</Text>}
          <Pressable accessibilityRole="button" disabled={active || busy} onPress={signOut} style={{ padding: 16, backgroundColor: TripColors.green, opacity: active || busy ? 0.5 : 1, borderRadius: 8 }}>
            <Text>{busy ? 'Signing out…' : 'Sign out'}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TripColors.background,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: Spacing.three,
    paddingBottom: BottomTabInset,
    gap: Spacing.two,
  },
  kicker: {
    color: '#9AA3B5',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  title: {
    color: TripColors.text,
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  subtitle: {
    color: TripColors.muted,
    fontSize: 15,
    lineHeight: 22,
  },
});

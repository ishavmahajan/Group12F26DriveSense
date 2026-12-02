import { useRef, useState } from 'react';
import { SymbolView } from 'expo-symbols';
import { useAuth } from '@/auth/auth-provider';
import { supabase } from '@/auth/supabase';
import { isAccountBusy, useAccountBusy } from '@/auth/account-activity';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DriveColors, ScreenColumn, TripColors } from '@/constants/theme';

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
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title} accessibilityRole="header">Settings</Text>
          <View style={styles.account}>
            <View style={styles.accountIcon}>
              <SymbolView name={{ ios: 'person.fill', android: 'person', web: 'person' }} tintColor={DriveColors.accentText} size={21} />
            </View>
            <View style={styles.accountCopy}>
              <Text style={styles.accountLabel}>Signed in as</Text>
              <Text style={styles.email}>{session?.user.email ?? 'DriveSense account'}</Text>
            </View>
          </View>
          <View style={styles.card}>
            <Text style={styles.section} accessibilityRole="header">Account on this device</Text>
            <Text style={styles.subtitle}>Pending trips stay on this device and are available when you sign back in to this account.</Text>
            {active && <Text style={styles.subtitle} accessibilityLiveRegion="polite">Stop your trip and wait for uploads to finish before signing out.</Text>}
            {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: active || busy, busy }}
              disabled={active || busy} onPress={signOut}
              style={({ pressed }) => [styles.button, (active || busy || pressed) && styles.dim]}>
              <Text style={styles.buttonText}>{busy ? 'Signing out…' : 'Sign out'}</Text>
            </Pressable>
          </View>
        </ScrollView>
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
  content: { ...ScreenColumn, gap: 16 },
  account: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18, borderRadius: 20, backgroundColor: DriveColors.panel },
  accountIcon: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44, borderRadius: 13, backgroundColor: DriveColors.accent },
  accountCopy: { flex: 1, gap: 4 },
  accountLabel: { color: DriveColors.panelSecondaryText, fontSize: 13, fontWeight: '600' },
  email: { color: DriveColors.panelText, fontSize: 17, fontWeight: '700' },
  card: { gap: 12, padding: 18, borderRadius: 20, borderWidth: 1, borderColor: TripColors.divider, backgroundColor: TripColors.card },
  section: { color: TripColors.text, fontSize: 18, fontWeight: '700' },
  button: { minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 12, padding: 12, backgroundColor: TripColors.green },
  buttonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  dim: { opacity: 0.6 },
  error: { color: '#8D1725', lineHeight: 22 },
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

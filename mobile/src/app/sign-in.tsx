import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '@/auth/supabase';
import { useAuth } from '@/auth/auth-provider';
import { TripColors } from '@/constants/theme';

export default function SignInScreen() {
  const { error: sessionError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  async function signIn() {
    if (inFlight.current || !supabase) return;
    if (!email.trim() || !password) { setError('Enter your email and password.'); return; }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) setError(error.status === 400 ? 'Email or password is incorrect.' : 'Sign-in failed. Check your connection and try again.');
      else setPassword('');
    } catch { setError('Sign-in failed. Check your connection and try again.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <SafeAreaView style={styles.screen}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Sign in to DriveSense</Text>
        <Text style={styles.text}>Use your existing account to record and view your trips.</Text>
        <Text style={styles.text}>Email</Text>
        <TextInput accessibilityLabel="Email" style={styles.input} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" editable={!busy} />
        <Text style={styles.text}>Password</Text>
        <TextInput accessibilityLabel="Password" style={styles.input} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" editable={!busy} onSubmitEditing={signIn} returnKeyType="go" />
        {(error || sessionError) && <Text accessibilityRole="alert" style={styles.error}>{error || sessionError}</Text>}
        <Pressable accessibilityRole="button" disabled={busy || !supabase} onPress={signIn} style={[styles.button, (busy || !supabase) && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator /> : <Text>Sign in</Text>}
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: TripColors.background },
  content: { padding: 24, gap: 16, flexGrow: 1, justifyContent: 'center' },
  title: { color: TripColors.text, fontSize: 30, fontWeight: '700' },
  text: { color: TripColors.muted, fontSize: 16 },
  input: { backgroundColor: TripColors.card, color: TripColors.text, borderWidth: 1, borderColor: TripColors.muted, borderRadius: 8, padding: 14, fontSize: 16 },
  button: { backgroundColor: TripColors.green, padding: 16, borderRadius: 8, alignItems: 'center' },
  error: { color: '#ff9393' },
});

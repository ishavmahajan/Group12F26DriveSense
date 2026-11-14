import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/auth/auth-provider';
import { supabase } from '@/auth/supabase';
import { TripColors } from '@/constants/theme';

const MUTED = '#FFFFFF';

export default function SignInScreen() {
  const { error: sessionError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const disabled = busy || !supabase;

  async function submit() {
    if (inFlight.current || !supabase) return;
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        setError(error.status === 400 ? 'Email or password is incorrect.' : 'Sign-in failed. Check your connection and try again.');
      } else {
        setPassword('');
      }
    } catch {
      setError('Could not connect. Check your connection and try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets>
          <View style={styles.page}>
            <View style={styles.header}>
              <Image
                source={require('@/assets/images/login-header-brand.png')}
                style={styles.illustration}
                contentFit="contain"
                accessibilityLabel="DriveSense. A driver on the road toward the city."
              />
            </View>
            <View style={styles.form}>
              <View style={styles.fieldGroup}>
                <Text nativeID="email-label" style={styles.label}>Email</Text>
                <View style={[styles.field, focused === 'email' && styles.fieldFocused]}>
                  <SymbolView name={{ ios: 'envelope', android: 'mail', web: 'mail' }} size={22} tintColor={MUTED} />
                  <TextInput
                    accessibilityLabel="Email"
                    accessibilityLabelledBy="email-label"
                    style={styles.input}
                    placeholder="Enter your email"
                    placeholderTextColor={TripColors.greenSoft}
                    value={email}
                    onChangeText={setEmail}
                    onFocus={() => setFocused('email')}
                    onBlur={() => setFocused(null)}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    autoComplete="email"
                    textContentType="emailAddress"
                    editable={!busy}
                    returnKeyType="next"
                    onSubmitEditing={() => passwordInput.current?.focus()}
                  />
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text nativeID="password-label" style={styles.label}>Password</Text>
                <View style={[styles.field, focused === 'password' && styles.fieldFocused]}>
                  <SymbolView name={{ ios: 'lock', android: 'lock', web: 'lock' }} size={22} tintColor={MUTED} />
                  <TextInput
                    ref={passwordInput}
                    accessibilityLabel="Password"
                    accessibilityLabelledBy="password-label"
                    style={styles.input}
                    placeholder="Enter your password"
                    placeholderTextColor={TripColors.greenSoft}
                    value={password}
                    onChangeText={setPassword}
                    onFocus={() => setFocused('password')}
                    onBlur={() => setFocused(null)}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="current-password"
                    textContentType="password"
                    editable={!busy}
                    onSubmitEditing={submit}
                    returnKeyType="go"
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    accessibilityState={{ checked: showPassword, disabled: busy }}
                    disabled={busy}
                    onPress={() => setShowPassword((shown) => !shown)}
                    style={styles.eyeButton}>
                    <SymbolView name={showPassword
                      ? { ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' }
                      : { ios: 'eye', android: 'visibility', web: 'visibility' }} size={23} tintColor={MUTED} />
                  </Pressable>
                </View>
              </View>

              {(error || sessionError) && <Text accessibilityRole="alert" style={styles.error}>{error || sessionError}</Text>}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Log in"
                accessibilityState={{ disabled, busy }}
                disabled={disabled}
                onPress={submit}
                style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, disabled && styles.disabled]}>
                {busy ? <ActivityIndicator color={TripColors.green} /> : <Text style={styles.buttonText}>LOG IN</Text>}
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#FFFFFF' },
  scrollContent: { flexGrow: 1, alignItems: 'center', backgroundColor: TripColors.background },
  page: { width: '100%', maxWidth: 620, flexGrow: 1, backgroundColor: TripColors.green, paddingBottom: 40 },
  header: { paddingTop: 32, backgroundColor: '#FFFFFF' },
  illustration: { width: '100%', aspectRatio: 1.5 },
  form: { width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 30, paddingTop: 32 },
  fieldGroup: { gap: 10, marginBottom: 20 },
  label: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  field: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.8, borderColor: '#FFFFFF', borderRadius: 5, minHeight: 56, paddingLeft: 14, paddingRight: 4, gap: 12, backgroundColor: 'transparent' },
  fieldFocused: { backgroundColor: 'rgba(255, 255, 255, 0.08)', borderColor: TripColors.greenSoft },
  input: { flex: 1, minWidth: 0, color: '#FFFFFF', fontSize: 16, paddingVertical: 15, paddingRight: 8, outlineWidth: 0 },
  eyeButton: { minWidth: 44, minHeight: 50, justifyContent: 'center', alignItems: 'center' },
  error: { color: '#8D1725', backgroundColor: '#FFF1F2', padding: 12, borderRadius: 5, lineHeight: 21, marginBottom: 16 },
  button: { minHeight: 56, backgroundColor: '#FFFFFF', justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  buttonPressed: { backgroundColor: TripColors.greenSoft },
  disabled: { opacity: 0.55 },
  buttonText: { color: TripColors.green, fontWeight: '800', fontSize: 23 },
});


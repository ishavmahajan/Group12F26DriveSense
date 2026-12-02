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
import { DriveColors } from '@/constants/theme';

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
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets>
          <View style={styles.page}>
            <SignInHeader />
            <View style={styles.form}>
              <Text accessibilityRole="header" style={styles.title}>Sign in</Text>
              <Text style={styles.subtitle}>Record drives and review your trips.</Text>
              <View style={styles.fieldGroup}>
                <Text nativeID="email-label" style={styles.label}>Email</Text>
                <View style={[styles.field, focused === 'email' && styles.fieldFocused]}>
                  <TextInput
                    accessibilityLabel="Email"
                    accessibilityLabelledBy="email-label"
                    style={styles.input}
                    placeholder="name@example.com"
                    placeholderTextColor={DriveColors.secondaryText}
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
                  <TextInput
                    ref={passwordInput}
                    accessibilityLabel="Password"
                    accessibilityLabelledBy="password-label"
                    style={styles.input}
                    placeholder="Enter your password"
                    placeholderTextColor={DriveColors.secondaryText}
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
                    style={({ pressed }) => [styles.revealButton, pressed && styles.revealButtonPressed]}>
                    <Text style={styles.revealText}>{showPassword ? 'Hide' : 'Show'}</Text>
                  </Pressable>
                </View>
              </View>

              {error || sessionError ? (
                <Text accessibilityRole="alert" style={styles.error}>{error || sessionError}</Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={busy ? 'Signing in' : 'Sign in'}
                accessibilityState={{ disabled, busy }}
                disabled={disabled}
                onPress={submit}
                style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, disabled && styles.disabled]}>
                <Text style={styles.buttonText}>{busy ? 'Signing in…' : 'Sign in'}</Text>
                {busy ? <ActivityIndicator color={DriveColors.accentText} /> : (
                  <SymbolView
                    name={{ ios: 'arrow.right', android: 'arrow_forward', web: 'arrow_forward' }}
                    tintColor={DriveColors.accentText}
                    size={18}
                  />
                )}
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function SignInHeader() {
  return (
    <View style={styles.header}>
      <Image
        source={require('@/assets/images/sign-in-route.png')}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        accessible={false}
      />
      <View style={styles.brand}>
        <View style={styles.brandMark}>
          <SymbolView
            name={{ ios: 'mappin', android: 'location_on', web: 'location_on' }}
            tintColor={DriveColors.accentText}
            size={17}
          />
        </View>
        <Text style={styles.brandName}>DriveSense</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: DriveColors.primarySoft },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 22,
  },
  page: {
    width: '100%',
    maxWidth: 420,
    padding: 11,
    backgroundColor: DriveColors.background,
    borderColor: DriveColors.border,
    borderWidth: 1,
    borderRadius: 30,
    boxShadow: '0 16px 40px #182B2322',
  },
  header: {
    minHeight: 198,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: DriveColors.panel,
  },
  brand: { flexDirection: 'row', alignItems: 'center', padding: 18, gap: 10 },
  brandMark: {
    width: 33,
    height: 33,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: DriveColors.accent,
  },
  brandName: { color: DriveColors.panelText, fontSize: 20, fontWeight: '700', letterSpacing: -0.7 },
  form: { paddingTop: 25, paddingHorizontal: 17, paddingBottom: 19, gap: 15 },
  title: { color: DriveColors.text, fontSize: 32, fontWeight: '700', letterSpacing: -1.3 },
  subtitle: { color: DriveColors.secondaryText, fontSize: 15, lineHeight: 22, marginTop: -8 },
  fieldGroup: { gap: 6 },
  label: { color: DriveColors.text, fontSize: 13, fontWeight: '700' },
  field: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: DriveColors.border,
    borderRadius: 12,
    paddingHorizontal: 4,
    backgroundColor: DriveColors.surface,
  },
  fieldFocused: { borderColor: DriveColors.primary, boxShadow: '0 0 0 1px #176545' },
  input: { flex: 1, minWidth: 0, color: DriveColors.text, fontSize: 16, paddingVertical: 12, paddingHorizontal: 8, outlineWidth: 0 },
  revealButton: { minWidth: 50, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 9 },
  revealButtonPressed: { backgroundColor: DriveColors.primarySoft },
  revealText: { color: DriveColors.primary, fontSize: 13, fontWeight: '700' },
  error: { color: '#8D1725', backgroundColor: '#FFF1F2', padding: 12, borderRadius: 10, lineHeight: 20 },
  button: {
    minHeight: 51,
    marginTop: 4,
    paddingHorizontal: 15,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 13,
    backgroundColor: DriveColors.accent,
  },
  buttonPressed: { opacity: 0.8 },
  disabled: { opacity: 0.6 },
  buttonText: { color: DriveColors.accentText, fontWeight: '700', fontSize: 16 },
});


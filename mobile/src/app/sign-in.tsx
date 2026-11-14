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
type Mode = 'login' | 'signup' | 'reset';

export default function SignInScreen() {
  const { error: sessionError } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const disabled = busy || !supabase;

  function changeMode(next: Mode) {
    if (inFlight.current) return;
    setMode(next);
    setError(null);
    setMessage(null);
    setPassword('');
    setShowPassword(false);
  }

  async function submit() {
    if (inFlight.current || !supabase) return;
    if (!email.trim() || (mode !== 'reset' && !password)) {
      setError(mode === 'reset' ? 'Enter your email address.' : 'Enter your email and password.');
      return;
    }
    if (mode === 'signup' && password.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (mode === 'reset') {
        // The email uses the recovery destination configured in Supabase Auth.
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
        if (error) setError('Could not send a reset email. Please try again.');
        else setMessage('If an account exists for this email, you’ll receive a password reset link.');
      } else if (mode === 'signup') {
        const { error, data } = await supabase.auth.signUp({ email: email.trim(), password });
        if (error) setError('Could not create your account. Check your details and try again.');
        else {
          setPassword('');
          if (!data.session) setMessage('Check your email to confirm your account, then come back to log in.');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) setError(error.status === 400 ? 'Email or password is incorrect.' : 'Sign-in failed. Check your connection and try again.');
        else setPassword('');
      }
    } catch {
      setError('Could not connect. Check your connection and try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const title = mode === 'signup' ? 'Join DriveSense' : mode === 'reset' ? 'Forgot Password?' : 'Welcome Back';
  const subtitle = mode === 'signup'
    ? 'Your journey to smarter, safer driving starts here.'
    : mode === 'reset'
      ? 'Enter your email and we’ll send you a reset link.'
      : 'Log in to your DriveSense account\nand stay in control.';
  const buttonLabel = mode === 'signup' ? 'Sign Up' : mode === 'reset' ? 'Send Reset Link' : 'LOG IN';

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
              {mode !== 'login' && <View style={styles.intro}>
                <Text accessibilityRole="header" style={styles.title}>{title}</Text>
                <Text style={styles.subtitle}>{subtitle}</Text>
              </View>}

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
                    returnKeyType={mode === 'reset' ? 'go' : 'next'}
                    onSubmitEditing={mode === 'reset' ? submit : () => passwordInput.current?.focus()}
                  />
                </View>
              </View>

              {mode !== 'reset' && <View style={styles.fieldGroup}>
                <Text nativeID="password-label" style={styles.label}>Password</Text>
                <View style={[styles.field, focused === 'password' && styles.fieldFocused]}>
                  <SymbolView name={{ ios: 'lock', android: 'lock', web: 'lock' }} size={22} tintColor={MUTED} />
                  <TextInput
                    ref={passwordInput}
                    accessibilityLabel="Password"
                    accessibilityLabelledBy="password-label"
                    style={styles.input}
                    placeholder={mode === 'signup' ? 'Create a password (8+ characters)' : 'Enter your password'}
                    placeholderTextColor={TripColors.greenSoft}
                    value={password}
                    onChangeText={setPassword}
                    onFocus={() => setFocused('password')}
                    onBlur={() => setFocused(null)}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    textContentType={mode === 'signup' ? 'newPassword' : 'password'}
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
              </View>}

              {mode === 'login' && <Pressable accessibilityRole="button" disabled={busy} onPress={() => changeMode('reset')} style={styles.forgotButton}>
                <Text style={styles.link}>Forgot password?</Text>
              </Pressable>}
              {(error || sessionError) && <Text accessibilityRole="alert" style={styles.error}>{error || sessionError}</Text>}
              {message && <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={buttonLabel}
                accessibilityState={{ disabled, busy }}
                disabled={disabled}
                onPress={submit}
                style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, disabled && styles.disabled]}>
                {busy ? <ActivityIndicator color={TripColors.green} /> : <Text style={styles.buttonText}>{buttonLabel}</Text>}
              </Pressable>
              <View style={styles.divider}><View style={styles.line} /><Text style={styles.or}>or</Text><View style={styles.line} /></View>
              <View style={styles.footer}>
                <Text style={styles.footerText}>{mode === 'login' ? 'Don’t have an account?' : 'Already have an account?'}</Text>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => changeMode(mode === 'login' ? 'signup' : 'login')} style={styles.footerButton}>
                  <Text style={[styles.link, styles.footerLink]}>{mode === 'login' ? 'Sign Up' : 'LOG IN'}</Text>
                </Pressable>
              </View>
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
  intro: { alignItems: 'center', marginBottom: 24, gap: 8 },
  title: { color: '#FFFFFF', fontSize: 30, fontWeight: '800', letterSpacing: -0.8, textAlign: 'center' },
  subtitle: { color: TripColors.greenSoft, fontSize: 16, lineHeight: 23, textAlign: 'center' },
  fieldGroup: { gap: 10, marginBottom: 20 },
  label: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  field: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.8, borderColor: '#FFFFFF', borderRadius: 5, minHeight: 56, paddingLeft: 14, paddingRight: 4, gap: 12, backgroundColor: 'transparent' },
  fieldFocused: { backgroundColor: 'rgba(255, 255, 255, 0.08)', borderColor: TripColors.greenSoft },
  input: { flex: 1, minWidth: 0, color: '#FFFFFF', fontSize: 16, paddingVertical: 15, paddingRight: 8, outlineWidth: 0 },
  eyeButton: { minWidth: 44, minHeight: 50, justifyContent: 'center', alignItems: 'center' },
  forgotButton: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', marginTop: -10, marginBottom: 18 },
  link: { color: '#FFFFFF', fontSize: 16, fontWeight: '500' },
  error: { color: '#8D1725', backgroundColor: '#FFF1F2', padding: 12, borderRadius: 5, lineHeight: 21, marginBottom: 16 },
  message: { color: TripColors.green, backgroundColor: TripColors.greenSoft, padding: 12, borderRadius: 5, lineHeight: 21, marginBottom: 16 },
  button: { minHeight: 56, backgroundColor: '#FFFFFF', justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  buttonPressed: { backgroundColor: TripColors.greenSoft },
  disabled: { opacity: 0.55 },
  buttonText: { color: TripColors.green, fontWeight: '800', fontSize: 23 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 26, marginBottom: 13 },
  line: { height: 1.5, backgroundColor: '#FFFFFF', flex: 1 },
  or: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 8 },
  footerText: { color: '#FFFFFF', fontSize: 16 },
  footerButton: { minHeight: 44, justifyContent: 'center' },
  footerLink: { fontWeight: '800', fontSize: 17 },
});

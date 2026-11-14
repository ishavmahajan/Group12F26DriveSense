import { DarkTheme, DefaultTheme, ThemeProvider, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { ActivityIndicator, useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { AuthProvider, useAuth } from '@/auth/auth-provider';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AnimatedSplashOverlay />
      <AuthProvider><AuthRoutes /></AuthProvider>
    </ThemeProvider>
  );
}

function AuthRoutes() {
  const { session, loading } = useAuth();
  if (loading) return <ActivityIndicator accessibilityLabel="Restoring session" style={{ flex: 1 }} />;
  return <Stack screenOptions={{ headerShown: false }}>
    <Stack.Protected guard={!!session}>
      <Stack.Screen name="(signed-in)" />
    </Stack.Protected>
    <Stack.Protected guard={!session}>
      <Stack.Screen name="sign-in" />
    </Stack.Protected>
  </Stack>;
}

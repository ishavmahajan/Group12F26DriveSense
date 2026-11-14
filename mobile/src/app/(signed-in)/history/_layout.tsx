import { Stack } from 'expo-router';

import { TripColors } from '@/constants/theme';

// Opening a trip directly (a link, or reloading on web) still puts the list
// underneath, so the back arrow returns to History
export const unstable_settings = {
  anchor: 'index',
};

// History tab: the trip list, with each trip's details opening on top of it
export default function HistoryLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: TripColors.background },
        headerShadowVisible: false,
        headerTintColor: TripColors.green,
        headerTitleStyle: { color: TripColors.text },
        contentStyle: { backgroundColor: TripColors.background },
      }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'History' }} />
      <Stack.Screen name="[tripId]" options={{ title: 'Trip Details' }} />
    </Stack>
  );
}

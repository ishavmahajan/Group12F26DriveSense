import { Platform } from 'react-native';

// Where the DriveSense backend is running.
//
// Set EXPO_PUBLIC_API_URL in mobile/.env.local to override it, for example to your
// computer's network address when testing on a physical phone. Otherwise:
// - Android emulator: 10.0.2.2 is the emulator's name for your computer
// - iOS simulator and web: 127.0.0.1 reaches your computer directly (the backend
//   listens on 127.0.0.1 only, so "localhost" can miss it if it resolves to IPv6)
const DEFAULT_API_URL = Platform.select({
  android: 'http://10.0.2.2:3000',
  default: 'http://127.0.0.1:3000',
});

export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, '');

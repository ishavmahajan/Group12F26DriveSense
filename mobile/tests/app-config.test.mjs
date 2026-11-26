import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// The app's dynamic Expo config must not stop the app from starting when the
// Google Maps key isn't set (Expo Go and the web preview don't need it).
const require = createRequire(import.meta.url);
const appConfig = require('../app.config.js');

function withKey(value, run) {
  const previous = process.env.GOOGLE_MAPS_API_KEY;
  if (value === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
  else process.env.GOOGLE_MAPS_API_KEY = value;
  try { return run(); } finally {
    if (previous === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = previous;
  }
}

test('without a Google Maps key the config is returned unchanged instead of failing', () => {
  const config = { name: 'mobile', plugins: ['expo-router'] };
  const result = withKey(undefined, () => appConfig({ config }));
  assert.deepEqual(result, config);
});

test('with a key, react-native-maps gets it for Android and iOS builds', () => {
  const result = withKey('test-only-key', () => appConfig({ config: { plugins: ['expo-router'] } }));
  assert.deepEqual(result.plugins, [
    'expo-router',
    ['react-native-maps', { androidGoogleMapsApiKey: 'test-only-key', iosGoogleMapsApiKey: 'test-only-key' }],
  ]);
});

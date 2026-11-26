// Adds the Google Maps key for trip route maps. The key lives in
// mobile/.env.local (never commit it). Expo Go and the web preview don't need
// it; development and store builds need it for Google Maps on Android.
// Without a key the app still starts: Android builds show a blank map until
// one is added, and iOS uses Apple Maps.
module.exports = ({ config }) => {
  const googleMapsApiKey = process.env.GOOGLE_MAPS_API_KEY;

  if (!googleMapsApiKey) return config;

  return {
    ...config,
    plugins: [
      ...(config.plugins ?? []),
      [
        'react-native-maps',
        {
          androidGoogleMapsApiKey: googleMapsApiKey,
          iosGoogleMapsApiKey: googleMapsApiKey,
        },
      ],
    ],
  };
};

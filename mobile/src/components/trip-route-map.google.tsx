import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { GpsReading } from '@/types/trip';
import {
  filterReadingsByMinimumDistance,
  highSpeedMarkerReadings,
  orderReadingsByTime,
} from '@/utils/trip-route-map';

const MINIMUM_POINT_DISTANCE_METRES = 50;
// Google Maps on Android (its default there). iOS uses Apple Maps, which works
// in Expo Go and doesn't need a Google key.
const MAP_PROVIDER = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;

export function TripRouteMap({ readings: savedReadings }: { readings: GpsReading[] }) {
  // Saved points can arrive in any order; draw them in recording order
  const readings = orderReadingsByTime(savedReadings);
  const plottedReadings = filterReadingsByMinimumDistance(
    readings,
    MINIMUM_POINT_DISTANCE_METRES,
  );

  if (plottedReadings.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Route unavailable</Text>
        <Text style={styles.emptyMessage}>This trip has no saved GPS readings.</Text>
      </View>
    );
  }

  const coordinates = plottedReadings.map(({ latitude, longitude }) => ({ latitude, longitude }));
  const highSpeedReadings = highSpeedMarkerReadings(readings);
  const firstReading = readings[0];
  const finalReading = readings[readings.length - 1];
  const start = { latitude: firstReading.latitude, longitude: firstReading.longitude };
  const stop = { latitude: finalReading.latitude, longitude: finalReading.longitude };

  return (
    <View>
      <View style={styles.header}>
        <Text style={styles.title}>Route map</Text>
        <Text style={styles.meta}>
          {plottedReadings.length} plotted of {readings.length} GPS points
        </Text>
      </View>
      <View
        style={styles.mapContainer}
        accessibilityLabel={`Map of the trip route with ${plottedReadings.length} plotted GPS points`}>
        <MapView
          provider={MAP_PROVIDER}
          style={styles.map}
          initialRegion={getRegion(readings)}
          loadingEnabled
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}>
          <Polyline coordinates={coordinates} strokeColor={TripColors.green} strokeWidth={5} />
          {highSpeedReadings.map((reading, index) => (
            <Marker
              key={`speed-${reading.recorded_at}-${index}`}
              coordinate={{ latitude: reading.latitude, longitude: reading.longitude }}
              pinColor="#C53B32"
              title="High-speed event"
              description="108+ km/h"
            />
          ))}
          <Marker coordinate={start} pinColor="#168A55" title="Trip start" identifier="trip-start" />
          {readings.length > 1 ? (
            <Marker coordinate={stop} pinColor="#2457C5" title="Trip stop" identifier="trip-stop" />
          ) : null}
        </MapView>
      </View>
      <View style={styles.legend}>
        <Text style={styles.startText}>● Start</Text>
        <Text style={styles.endText}>● Stop</Text>
        {highSpeedReadings.length > 0 ? (
          <Text style={styles.eventText}>● High speed (108+ km/h)</Text>
        ) : null}
      </View>
    </View>
  );
}

function getRegion(readings: GpsReading[]): Region {
  const latitudes = readings.map((reading) => reading.latitude);
  const longitudes = readings.map((reading) => reading.longitude);
  const minimumLatitude = Math.min(...latitudes);
  const maximumLatitude = Math.max(...latitudes);
  const minimumLongitude = Math.min(...longitudes);
  const maximumLongitude = Math.max(...longitudes);

  return {
    latitude: (minimumLatitude + maximumLatitude) / 2,
    longitude: (minimumLongitude + maximumLongitude) / 2,
    latitudeDelta: Math.max((maximumLatitude - minimumLatitude) * 1.4, 0.005),
    longitudeDelta: Math.max((maximumLongitude - minimumLongitude) * 1.4, 0.005),
  };
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  title: { color: TripColors.text, fontSize: 18, fontWeight: '700' },
  meta: { color: TripColors.muted, fontSize: 12, fontWeight: '600' },
  mapContainer: { height: 260, borderRadius: 18, overflow: 'hidden', backgroundColor: '#EAF1E8' },
  map: { flex: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 10 },
  startText: { color: '#168A55', fontSize: 12, fontWeight: '700' },
  endText: { color: '#2457C5', fontSize: 12, fontWeight: '700' },
  eventText: { color: '#A72D26', fontSize: 12, fontWeight: '700' },
  empty: { borderRadius: 18, padding: 20, backgroundColor: TripColors.badge, gap: 4 },
  emptyTitle: { color: TripColors.text, fontSize: 16, fontWeight: '700' },
  emptyMessage: { color: TripColors.muted, fontSize: 13 },
});

import { StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { RouteReading } from '@/types/trip';
import { plotTripRoute } from '@/utils/plot-trip-route';

export function TripRoutePreview({ readings }: { readings: RouteReading[] }) {
  const points = plotTripRoute(readings);

  return (
    <View style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">GPS route preview</Text>
      {points.length < 2 ? (
        <Text style={styles.caption}>This trip needs at least two GPS readings to show a route.</Text>
      ) : (
        <>
          <View style={styles.plot} accessible accessibilityLabel="Recorded GPS points in this trip">
            {points.map(({ left, top }, index) => (
              <View key={index} style={[styles.point, { left, top }]} />
            ))}
          </View>
          <Text style={styles.caption}>
            {readings.length === 300 ? 'Showing the first 300 GPS points' : `${readings.length} GPS points`}
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 14, borderRadius: 22, padding: 18, gap: 10, backgroundColor: TripColors.card },
  title: { color: TripColors.text, fontSize: 18, fontWeight: '700' },
  caption: { color: TripColors.muted, fontSize: 13 },
  plot: {
    width: '100%', maxWidth: 300, aspectRatio: 1, alignSelf: 'center',
    borderRadius: 16, backgroundColor: TripColors.greenSoft,
  },
  point: {
    position: 'absolute', width: 5, height: 5, borderRadius: 3,
    marginLeft: -2.5, marginTop: -2.5, backgroundColor: TripColors.green,
  },
});

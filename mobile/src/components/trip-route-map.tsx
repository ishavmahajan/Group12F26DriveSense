import { StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { GpsReading } from '@/types/trip';

type PlotPoint = GpsReading & { left: `${number}%`; top: `${number}%` };

function project(readings: GpsReading[]): PlotPoint[] {
  if (readings.length === 0) return [];
  const latitudes = readings.map((point) => point.latitude);
  const longitudes = readings.map((point) => point.longitude);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes);
  const maxLon = Math.max(...longitudes);
  const latRange = maxLat - minLat || 1;
  const lonRange = maxLon - minLon || 1;
  return readings.map((point) => ({
    ...point,
    left: `${8 + ((point.longitude - minLon) / lonRange) * 84}%`,
    top: `${8 + ((maxLat - point.latitude) / latRange) * 84}%`,
  }));
}

export function TripRouteMap({ readings }: { readings: GpsReading[] }) {
  const points = project(readings);
  if (points.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Route unavailable</Text>
        <Text style={styles.emptyMessage}>This trip has no saved GPS readings.</Text>
      </View>
    );
  }
  const highSpeed = points.filter((point) => (point.speed_mps ?? 0) >= 30);

  return (
    <View>
      <View style={styles.header}>
        <Text style={styles.title}>Route map</Text>
        <Text style={styles.meta}>{points.length} GPS points</Text>
      </View>
      <View style={styles.map} accessibilityLabel={`Trip route with ${points.length} GPS points and ${highSpeed.length} high-speed events`}>
        <View style={[styles.road, styles.roadOne]} />
        <View style={[styles.road, styles.roadTwo]} />
        {points.map((point, index) => (
          <View key={`${point.recorded_at}-${index}`} style={[styles.routePoint, { left: point.left, top: point.top }]} />
        ))}
        <Marker point={points[0]} label="S" tone="start" />
        <Marker point={points[points.length - 1]} label="E" tone="end" />
        {highSpeed.map((point, index) => <Marker key={`speed-${point.recorded_at}-${index}`} point={point} label="!" tone="event" />)}
      </View>
      <View style={styles.legend}>
        <Text style={styles.legendText}>S Start</Text>
        <Text style={styles.legendText}>E End</Text>
        {highSpeed.length ? <Text style={styles.eventText}>! High speed (108+ km/h)</Text> : null}
      </View>
    </View>
  );
}

function Marker({ point, label, tone }: { point: PlotPoint; label: string; tone: 'start' | 'end' | 'event' }) {
  return <View style={[styles.marker, styles[`${tone}Marker`], { left: point.left, top: point.top }]}><Text style={styles.markerText}>{label}</Text></View>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  title: { color: TripColors.text, fontSize: 18, fontWeight: '700' },
  meta: { color: TripColors.muted, fontSize: 12, fontWeight: '600' },
  map: { height: 260, borderRadius: 18, overflow: 'hidden', backgroundColor: '#EAF1E8', position: 'relative' },
  road: { position: 'absolute', backgroundColor: '#FFFFFF', opacity: 0.85, height: 10, width: '130%' },
  roadOne: { top: '35%', left: '-15%', transform: [{ rotate: '-18deg' }] },
  roadTwo: { top: '68%', left: '-12%', transform: [{ rotate: '12deg' }] },
  routePoint: { position: 'absolute', width: 6, height: 6, marginLeft: -3, marginTop: -3, borderRadius: 3, backgroundColor: TripColors.green },
  marker: { position: 'absolute', width: 22, height: 22, marginLeft: -11, marginTop: -11, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#FFFFFF' },
  startMarker: { backgroundColor: '#168A55' },
  endMarker: { backgroundColor: '#2457C5' },
  eventMarker: { backgroundColor: '#C53B32' },
  markerText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 10 },
  legendText: { color: TripColors.muted, fontSize: 12, fontWeight: '600' },
  eventText: { color: '#A72D26', fontSize: 12, fontWeight: '700' },
  empty: { borderRadius: 18, padding: 20, backgroundColor: TripColors.badge, gap: 4 },
  emptyTitle: { color: TripColors.text, fontSize: 16, fontWeight: '700' },
  emptyMessage: { color: TripColors.muted, fontSize: 13 },
});

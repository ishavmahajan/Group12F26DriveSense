import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { DriveColors } from '@/constants/theme';
import { useCompletedTrip } from '@/hooks/use-completed-trip';
import type { GpsReading } from '@/types/trip';
import { buildTripRouteMap } from '@/utils/trip-route-map';

const MAX_PREVIEW_POINTS = 48;
const TRACE_HEIGHT = 99;
const TRACE_BACKGROUND = '#20382D';
const SEGMENT_THICKNESS = 3;

type TracePoint = { x: number; y: number };

type RoutePreviewProps = {
  readings?: GpsReading[];
  label: string;
  emptyMessage?: string;
};

export function DriveRoutePreview({ readings, label, emptyMessage = 'Waiting for GPS readings' }: RoutePreviewProps) {
  const [traceWidth, setTraceWidth] = useState(0);
  const points = useMemo(() => {
    if (!readings?.length) return [];
    const { points } = buildTripRouteMap(readings, { minimumDistanceMetres: 50 });
    if (points.length <= MAX_PREVIEW_POINTS) return points;
    return Array.from({ length: MAX_PREVIEW_POINTS }, (_, index) =>
      points[Math.round(index * (points.length - 1) / (MAX_PREVIEW_POINTS - 1))],
    );
  }, [readings]);
  const positions = points.map(point => ({
    x: parseFloat(point.left) / 100 * traceWidth,
    y: parseFloat(point.top) / 100 * TRACE_HEIGHT,
  }));
  const start = positions[0];
  const end = positions.at(-1);

  return (
    <View style={styles.panel}>
      {start && end ? (
        <>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
            onLayout={({ nativeEvent }) => setTraceWidth(nativeEvent.layout.width)}
            style={styles.traceArea}>
            {traceWidth > 0 ? (
              <>
                {positions.slice(1).map((point, index) => (
                  <View key={index} style={[styles.line, segmentStyle(positions[index], point)]} />
                ))}
                <View style={[styles.dot, { left: start.x, top: start.y }]} />
                <View style={[styles.dot, styles.endDot, { left: end.x, top: end.y }]} />
              </>
            ) : null}
          </View>
          <Text style={styles.label}>{label}</Text>
        </>
      ) : (
        <View style={styles.empty}>
          <SymbolView
            name={{ ios: 'mappin', android: 'location_on', web: 'location_on' }}
            tintColor="#BFD5C7"
            size={19}
          />
          <Text style={styles.label}>{emptyMessage}</Text>
        </View>
      )}
    </View>
  );
}

export function SavedDriveRoute({ tripId }: { tripId: string }) {
  const { trip, status } = useCompletedTrip(tripId);
  return (
    <DriveRoutePreview
      readings={trip?.location_readings}
      label="Last trip route"
      emptyMessage={status === 'loading' ? 'Loading last trip route…' : 'No GPS route available'}
    />
  );
}

function segmentStyle(start: TracePoint, end: TracePoint): ViewStyle {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  // Each line rotates around its center, halfway between the two readings.
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  return {
    width: length,
    left: midX - length / 2,
    top: midY - SEGMENT_THICKNESS / 2,
    transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
  };
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: '#192D25',
    borderColor: '#365145',
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 2,
  },
  traceArea: { height: TRACE_HEIGHT, position: 'relative', borderRadius: 12, backgroundColor: TRACE_BACKGROUND },
  line: { position: 'absolute', height: SEGMENT_THICKNESS, borderRadius: 2, backgroundColor: DriveColors.accent },
  dot: {
    position: 'absolute',
    width: 10,
    height: 10,
    marginLeft: -5,
    marginTop: -5,
    borderRadius: 5,
    borderColor: TRACE_BACKGROUND,
    borderWidth: 1,
    backgroundColor: '#E8F5EB',
  },
  endDot: { backgroundColor: DriveColors.accent },
  label: { color: '#D0E1D5', fontSize: 12, fontWeight: '600', paddingVertical: 3 },
  empty: { minHeight: 110, alignItems: 'center', justifyContent: 'center', gap: 4 },
});

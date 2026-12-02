import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { DriveColors } from '@/constants/theme';
import { useCompletedTrip } from '@/hooks/use-completed-trip';
import type { CompletedTrip, GpsReading } from '@/types/trip';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';
import { buildTripRouteMap } from '@/utils/trip-route-map';

const MAX_PREVIEW_POINTS = 48;
const TRACE_HEIGHT = 99;
const TRACE_BACKGROUND = '#20382D';
const SEGMENT_THICKNESS = 3;

type TracePoint = { x: number; y: number };

type RoutePreviewProps = {
  readings?: GpsReading[];
  label: string;
  context?: string;
  emptyMessage?: string;
  action?: { label: string; onPress: () => void };
};

export function DriveRoutePreview({
  readings,
  label,
  context,
  emptyMessage = 'Waiting for GPS readings',
  action,
}: RoutePreviewProps) {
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

  const content = (
    <>
      <Text style={styles.title}>{label}</Text>
      {start && end ? (
        <View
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
          ) : points.map((point, index) => (
            <View
              key={`${point.recorded_at}-${index}`}
              style={[
                index === 0 || index === points.length - 1 ? styles.dot : styles.tracePoint,
                index === points.length - 1 && styles.endDot,
                { left: point.left, top: point.top },
              ]}
            />
          ))}
        </View>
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
      {context ? <Text style={styles.label}>{context}</Text> : null}
    </>
  );
  if (!action) return <View style={styles.panel}>{content}</View>;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[action.label, label, context].filter(Boolean).join(', ')}
      onPress={action.onPress}
      style={({ pressed }) => [styles.panel, pressed && styles.pressed]}>
      {content}
      <View style={styles.action}>
        <Text style={styles.actionText}>{action.label}</Text>
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          tintColor={DriveColors.accent}
          size={14}
        />
      </View>
    </Pressable>
  );
}

export function SavedDriveRoute({
  summary,
  onOpen,
}: {
  summary: CompletedTrip;
  onOpen: (hasMap: boolean) => void;
}) {
  const { trip, status } = useCompletedTrip(summary.trip_id);
  // While loading, let the details screen load or retry the map independently.
  const canOpenMap = status === 'loading' || status === 'error' || Boolean(trip?.location_readings?.length);
  const emptyMessage = status === 'loading' ? 'Loading last trip route…'
    : status === 'error' ? 'Could not load the route preview'
      : 'No GPS route available';
  const context = [
    formatTripDate(summary.start_time),
    formatTripTime(summary.start_time),
    formatTripDuration(summary.start_time, summary.end_time),
  ].join(' · ');

  return (
    <DriveRoutePreview
      readings={trip?.location_readings}
      label="Last trip route"
      context={context}
      emptyMessage={emptyMessage}
      action={{ label: canOpenMap ? 'View map' : 'View trip', onPress: () => onOpen(canOpenMap) }}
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
    gap: 6,
  },
  traceArea: { height: TRACE_HEIGHT, position: 'relative', borderRadius: 12, backgroundColor: TRACE_BACKGROUND },
  line: { position: 'absolute', height: SEGMENT_THICKNESS, borderRadius: 2, backgroundColor: DriveColors.accent },
  tracePoint: { position: 'absolute', width: 4, height: 4, marginLeft: -2, marginTop: -2, borderRadius: 2, backgroundColor: DriveColors.accent },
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
  title: { color: DriveColors.panelText, fontSize: 15, fontWeight: '700' },
  label: { color: '#D0E1D5', fontSize: 12, fontWeight: '600', paddingVertical: 3 },
  empty: { minHeight: 75, alignItems: 'center', justifyContent: 'center', gap: 4 },
  action: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 5 },
  actionText: { color: DriveColors.accent, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.78 },
});

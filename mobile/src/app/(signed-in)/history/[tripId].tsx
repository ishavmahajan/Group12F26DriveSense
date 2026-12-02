import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { HistoryLoading, HistoryMessage } from '@/components/history-state';
import { TripRouteMap } from '@/components/trip-route-map';
import { TripScorePanel } from '@/components/trip-score-panel';
import { ScreenColumn, TripColors } from '@/constants/theme';
import { useCompletedTrip } from '@/hooks/use-completed-trip';
import type { CompletedTrip } from '@/types/trip';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';

// Details for the trip picked in History. The trip is loaded by its ID, so the
// screen always shows the backend's record for that trip.
export default function TripDetailsScreen() {
  const router = useRouter();
  const { tripId, view } = useLocalSearchParams<{ tripId: string; view?: 'map' }>();
  const { trip, status, reload } = useCompletedTrip(tripId);

  // Normally History is underneath; after opening a link directly it isn't
  const backToHistory = () => (router.canGoBack() ? router.back() : router.replace('/history'));

  if (status === 'loading' || (trip && trip.trip_id !== tripId)) {
    return <HistoryLoading message="Loading trip…" />;
  }

  if (status === 'not-found') {
    return (
      <HistoryMessage
        icon={{ ios: 'questionmark.circle', android: 'help', web: 'help' }}
        title="Trip not found"
        message="This trip may have been removed."
        action={{ label: 'Back to History', onPress: backToHistory }}
      />
    );
  }

  if (status === 'error' || !trip) {
    return (
      <HistoryMessage
        icon={{ ios: 'wifi.exclamationmark', android: 'cloud_off', web: 'cloud_off' }}
        tone="error"
        title="Couldn't load trip"
        message="Check your connection and try again."
        action={{ label: 'Try again', onPress: reload }}
      />
    );
  }

  return <TripDetails trip={trip} mapFirst={view === 'map'} />;
}

function TripDetails({ trip, mapFirst }: { trip: CompletedTrip; mapFirst: boolean }) {
  const date = formatTripDate(trip.start_time);
  const rows = [
    { label: 'Start time', value: formatTripTime(trip.start_time) },
    { label: 'End time', value: formatTripTime(trip.end_time) },
    { label: 'Duration', value: formatTripDuration(trip.start_time, trip.end_time) },
  ];
  const routeMap = (
    <View style={[styles.card, styles.mapCard, mapFirst && styles.firstMapCard]}>
      <TripRouteMap readings={trip.location_readings ?? []} />
    </View>
  );

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {mapFirst ? routeMap : null}
      <View style={styles.card}>
        <View style={styles.summary}>
          <View style={styles.icon}>
            <SymbolView
              name={{ ios: 'car.fill', android: 'directions_car', web: 'directions_car' }}
              tintColor={TripColors.green}
              size={24}
            />
          </View>
          <View style={styles.summaryCopy}>
            <Text style={styles.date} accessibilityRole="header">
              {date}
            </Text>
          </View>
        </View>

        {rows.map((row) => (
          <View key={row.label} style={styles.row} accessible accessibilityLabel={`${row.label}: ${row.value}`}>
            <Text style={styles.rowLabel}>{row.label}</Text>
            <Text style={styles.rowValue}>{row.value}</Text>
          </View>
        ))}
      </View>
      <TripScorePanel key={trip.trip_id} tripId={trip.trip_id} />
      {mapFirst ? null : routeMap}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: ScreenColumn,
  card: {
    backgroundColor: TripColors.card,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: TripColors.divider,
  },
  mapCard: { marginTop: 14, paddingVertical: 18 },
  firstMapCard: { marginTop: 0, marginBottom: 14 },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
  },
  icon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: TripColors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryCopy: {
    flex: 1,
    gap: 2,
  },
  date: {
    color: TripColors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: TripColors.divider,
  },
  rowLabel: {
    color: TripColors.muted,
    fontSize: 15,
    fontWeight: '500',
  },
  rowValue: {
    color: TripColors.text,
    fontSize: 16,
    fontWeight: '600',
  },
});


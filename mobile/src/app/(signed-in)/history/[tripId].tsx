import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HistoryLoading, HistoryMessage } from '@/components/history-state';
import { TripRouteMap } from '@/components/trip-route-map';
import { TripScorePanel } from '@/components/trip-score-panel';
import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';
import { useCompletedTrip } from '@/hooks/use-completed-trip';
import type { CompletedTrip } from '@/types/trip';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';

// Details for the trip picked in History. The trip is loaded by its ID, so the
// screen always shows the backend's record for that trip.
export default function TripDetailsScreen() {
  const router = useRouter();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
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

  return <TripDetails trip={trip} />;
}

function TripDetails({ trip }: { trip: CompletedTrip }) {
  const date = formatTripDate(trip.start_time);
  const rows = [
    { label: 'Start time', value: formatTripTime(trip.start_time) },
    { label: 'End time', value: formatTripTime(trip.end_time) },
    { label: 'Duration', value: formatTripDuration(trip.start_time, trip.end_time) },
  ];

  return (
    <ScrollView contentContainerStyle={styles.content}>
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
            <Text style={styles.kicker}>Trip</Text>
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
      {/* Score (PR #53) with its own loading, refresh and retry actions */}
      <TripScorePanel key={trip.trip_id} tripId={trip.trip_id} />
      {/* Route from the trip's saved GPS points (PR #45) */}
      <View style={[styles.card, styles.mapCard]}>
        <TripRouteMap readings={trip.location_readings ?? []} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.four,
  },
  card: {
    backgroundColor: TripColors.card,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 8,
    ...Platform.select({
      web: {
        boxShadow: '0 6px 20px rgba(21, 27, 40, 0.05)',
      },
      default: {
        shadowColor: '#151B28',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.05,
        shadowRadius: 12,
        elevation: 2,
      },
    }),
  },
  mapCard: { marginTop: 14, paddingVertical: 18 },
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
  kicker: {
    color: TripColors.muted,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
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


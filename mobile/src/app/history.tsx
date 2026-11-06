import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TripListItem } from '@/components/trip-list-item';
import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';
import type { CompletedTrip } from '@/types/trip';

// Sample trips, newest first, so the list can be built and checked before it is
// connected to the backend. AB#26 replaces this with data from GET /trips.
const SAMPLE_TRIPS: CompletedTrip[] = [
  {
    trip_id: 'sample-3',
    start_time: '2026-11-04T13:15:00Z',
    end_time: '2026-11-04T13:39:00Z',
    scoring_status: 'pending',
  },
  {
    trip_id: 'sample-2',
    start_time: '2026-11-02T22:05:00Z',
    end_time: '2026-11-02T23:12:00Z',
    scoring_status: 'pending',
  },
  {
    trip_id: 'sample-1',
    start_time: '2026-10-30T16:40:00Z',
    end_time: '2026-10-30T16:48:00Z',
    scoring_status: 'pending',
  },
];

export default function HistoryScreen() {
  const trips = SAMPLE_TRIPS;

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <FlatList
          data={trips}
          keyExtractor={(trip) => trip.trip_id}
          renderItem={({ item }) => <TripListItem trip={item} />}
          ItemSeparatorComponent={ListSeparator}
          ListHeaderComponent={
            <View style={styles.header}>
              <Text style={styles.kicker}>Trip Tracker</Text>
              <Text style={styles.title}>History</Text>
              <Text style={styles.subtitle}>
                {trips.length} completed {trips.length === 1 ? 'trip' : 'trips'}
              </Text>
            </View>
          }
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        />
      </SafeAreaView>
    </View>
  );
}

function ListSeparator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TripColors.background,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.four,
  },
  header: {
    gap: Spacing.two,
    marginBottom: Spacing.four,
  },
  kicker: {
    color: '#9AA3B5',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  title: {
    color: TripColors.text,
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  subtitle: {
    color: TripColors.muted,
    fontSize: 15,
    lineHeight: 22,
  },
  separator: {
    height: Spacing.two + Spacing.one,
  },
});

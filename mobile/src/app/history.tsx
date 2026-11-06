import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TripListItem } from '@/components/trip-list-item';
import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';
import { useCompletedTrips, type CompletedTripsStatus } from '@/hooks/use-completed-trips';

// Short status line under the title. AB#27 adds full loading, empty and error
// states plus pull-to-refresh.
function statusText(status: CompletedTripsStatus, count: number): string {
  if (status === 'loading') return 'Loading trips…';
  if (status === 'error') return 'Could not load trips.';
  return `${count} completed ${count === 1 ? 'trip' : 'trips'}`;
}

export default function HistoryScreen() {
  const { trips, status } = useCompletedTrips();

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
              <Text style={styles.subtitle}>{statusText(status, trips.length)}</Text>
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

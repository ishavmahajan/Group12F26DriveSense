import { useRouter } from 'expo-router';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HistoryLoading, HistoryMessage, HistoryRefreshError } from '@/components/history-state';
import { TripListItem } from '@/components/trip-list-item';
import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';
import { useCompletedTrips } from '@/hooks/use-completed-trips';

export default function HistoryScreen() {
  const router = useRouter();
  const { trips, status, refreshing, reload, refresh } = useCompletedTrips();
  const hasTrips = trips.length > 0;
  // A first load or "Try again" shows the full loading state instead of the
  // pull-to-refresh spinner
  const firstLoad = status === 'loading' && !hasTrips;

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <FlatList
          data={trips}
          keyExtractor={(trip) => trip.trip_id}
          renderItem={({ item }) => (
            <TripListItem
              trip={item}
              onPress={() =>
                router.push({ pathname: '/history/[tripId]', params: { tripId: item.trip_id } })
              }
            />
          )}
          ItemSeparatorComponent={ListSeparator}
          ListHeaderComponent={
            <View style={styles.header}>
              <Text style={styles.kicker}>Trip Tracker</Text>
              <Text style={styles.title}>History</Text>
              {hasTrips ? (
                <Text style={styles.subtitle}>
                  {trips.length} completed {trips.length === 1 ? 'trip' : 'trips'}
                </Text>
              ) : null}
              {hasTrips && status === 'error' ? <HistoryRefreshError onRetry={refresh} /> : null}
            </View>
          }
          ListEmptyComponent={
            firstLoad ? (
              <HistoryLoading />
            ) : status === 'error' ? (
              <HistoryMessage
                icon={{ ios: 'wifi.exclamationmark', android: 'cloud_off', web: 'cloud_off' }}
                tone="error"
                title="Couldn't load trips"
                message="Check your connection and try again."
                action={{ label: 'Try again', onPress: reload }}
              />
            ) : (
              <HistoryMessage
                icon={{ ios: 'car.fill', android: 'directions_car', web: 'directions_car' }}
                title="No trips yet"
                message="Your completed trips will show up here after you finish a drive."
              />
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              enabled={!firstLoad}
              colors={[TripColors.green]}
              tintColor={TripColors.green}
            />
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
    // Lets the empty, loading and error states fill the screen below the header
    flexGrow: 1,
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

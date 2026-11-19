import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HistoryLoading, HistoryMessage, HistoryRefreshError } from '@/components/history-state';
import { TripListItem } from '@/components/trip-list-item';
import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';
import { useCompletedTrips } from '@/hooks/use-completed-trips';
import { useLocalPendingTrips } from '@/hooks/use-local-pending-trips';
import { useRecordingAccountId } from '@/hooks/use-recording-account';
import { combineHistoryItems, findConfirmedPendingTrips } from '@/services/reconcile-trips';
import { notifyTripsSynced, onTripsSynced } from '@/services/trip-sync-events';
import { markLocalTripSynced } from '@/storage/local-trips';

function countLine(uploadedCount: number, pendingCount: number): string {
  const uploaded = `${uploadedCount} completed ${uploadedCount === 1 ? 'trip' : 'trips'}`;
  return pendingCount > 0 ? `${uploaded} · ${pendingCount} waiting to upload` : uploaded;
}

export default function HistoryScreen() {
  const router = useRouter();
  const { trips, status, refreshing, reload, refresh, refreshQuietly } = useCompletedTrips();

  // Coming back to History (e.g. after a trip uploads on Home) quietly reloads
  // the uploaded trips. The first focus is skipped: the screen just loaded them.
  const focusedBeforeRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedBeforeRef.current) refreshQuietly();
      focusedBeforeRef.current = true;
    }, [refreshQuietly]),
  );
  const accountId = useRecordingAccountId();
  const { pendingTrips, reload: reloadPending } = useLocalPendingTrips(accountId);
  const items = combineHistoryItems(trips, pendingTrips);

  // Pending trips the backend already has (their save worked but the reply was
  // lost) are marked synced on the phone, matched by client trip ID. They then
  // stop counting as pending, without being uploaded again.
  // Each trip is matched at most once per session, so a failed update can't
  // keep re-triggering refreshes.
  const reconciledRef = useRef(new Set<string>());
  useEffect(() => {
    const confirmed = findConfirmedPendingTrips(trips, pendingTrips).filter(
      (match) => !reconciledRef.current.has(match.clientTripId),
    );
    if (confirmed.length === 0) return;
    confirmed.forEach((match) => reconciledRef.current.add(match.clientTripId));
    let active = true;
    Promise.all(
      confirmed.map((match) =>
        markLocalTripSynced(accountId, match.clientTripId, match.serverTripId),
      ),
    )
      .then(() => {
        if (!active) return;
        reloadPending();
        notifyTripsSynced(); // Home's pending banner updates too
      })
      .catch((error) => console.warn('Could not mark confirmed trips as synced:', error));
    return () => {
      active = false;
    };
  }, [trips, pendingTrips, accountId, reloadPending]);

  // A sync that finishes elsewhere (e.g. Home uploading after a reconnect)
  // refreshes this list too, even while History is on screen
  useEffect(
    () =>
      onTripsSynced(() => {
        reloadPending();
        refreshQuietly();
      }),
    [reloadPending, refreshQuietly],
  );
  const pendingCount = items.filter((item) => item.kind === 'pending').length;
  const hasTrips = items.length > 0;
  // A first load or "Try again" shows the full loading state instead of the
  // pull-to-refresh spinner
  const firstLoad = status === 'loading' && !hasTrips;

  // Pull-to-refresh reloads both the uploaded and the pending trips
  const refreshAll = () => {
    reloadPending();
    refresh();
  };

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) =>
            item.kind === 'pending' ? (
              <TripListItem
                pending
                trip={{ start_time: item.trip.startTime, end_time: item.trip.endTime }}
              />
            ) : (
              <TripListItem
                trip={item.trip}
                onPress={() =>
                  router.push({
                    pathname: '/history/[tripId]',
                    params: { tripId: item.trip.trip_id },
                  })
                }
              />
            )
          }
          ItemSeparatorComponent={ListSeparator}
          ListHeaderComponent={
            <View style={styles.header}>
              <Text style={styles.kicker}>Trip Tracker</Text>
              <Text style={styles.title}>History</Text>
              {hasTrips ? (
                <Text style={styles.subtitle}>{countLine(trips.length, pendingCount)}</Text>
              ) : null}
              {hasTrips && status === 'error' ? <HistoryRefreshError onRetry={refreshAll} /> : null}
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
              onRefresh={refreshAll}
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

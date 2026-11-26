import { useFocusEffect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useRef } from 'react';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { isAccountBusy } from '@/auth/account-activity';
import { supabase } from '@/auth/supabase';
import { PendingTripsBanner } from '@/components/pending-trips-banner';
import { TripSaveStatus } from '@/components/trip-save-status';
import { BottomTabInset, Spacing, TripColors } from '@/constants/theme';
import { useCompletedTrips } from '@/hooks/use-completed-trips';
import { usePendingTrips } from '@/hooks/use-pending-trips';
import { useRecordingAccountId } from '@/hooks/use-recording-account';
import { useTripSession } from '@/hooks/use-trip-session';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';

function showTripAlert(title: string, message: string) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

export default function HomeScreen() {
  const router = useRouter();
  const { trips, status: tripsStatus, refreshQuietly } = useCompletedTrips();
  const recentTrips = trips.slice(0, 2);
  const focusedBeforeRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (focusedBeforeRef.current) refreshQuietly();
      focusedBeforeRef.current = true;
    }, [refreshQuietly]),
  );

  const {
    isRecording,
    currentTripStartTime,
    busy,
    permissionDenied,
    canAskAgain,
    readings,
    lastReading,
    stats,
    toggleRecording,
    saveStatus,
    saveError,
    saveWarning,
    savePending,
    retrySave,
    motionCapturing,
    motionUnavailable,
    motionReadingCount,
        lastMotionReading,
            backgroundDenied,
                recordingInBackground,
  } = useTripSession();

  // When the sign-in expired, sign out on this phone only (like Settings) so
  // the sign-in screen opens. Pending trips stay saved for this account.
  async function signInAgain() {
    if (isAccountBusy() || !supabase) return;
    await supabase.auth.signOut({ scope: 'local' }).catch((error) =>
      console.warn('Could not sign out to sign in again:', error),
    );
  }

  // Earlier trips still stored on the phone, waiting to upload
  const pending = usePendingTrips(useRecordingAccountId(), {
    excludeStartTime: currentTripStartTime,
    refreshKey: saveStatus,
  });

  // Start is blocked while the previous trip is still saving; Stop never is
  const buttonDisabled = busy || (!isRecording && savePending);

  async function handleTripPress() {
    try {
      const result = await toggleRecording();
      if (result === 'started') {
        showTripAlert('Trip started', 'GPS capture has begun.');
      } else if (result === 'stopped') {
        showTripAlert(
          'Trip stopped',
          `Tracking has ended. ${readings.length} GPS readings captured.`,
        );
      }
    } catch {
      showTripAlert(
        'Could not start GPS',
        'Make sure location services are turned on, then try again.',
      );
    }
  }

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.kicker}>Trip Tracker</Text>
              <Text style={styles.title}>My Trips</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Profile"
              style={({ pressed }) => [styles.avatar, pressed && styles.pressed]}>
              <SymbolView
                name={{ ios: 'person.fill', android: 'person', web: 'person' }}
                tintColor={TripColors.muted}
                size={20}
              />
            </Pressable>
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Current Trip</Text>
              <View style={[styles.badge, isRecording && styles.badgeActive]}>
                <Text style={[styles.badgeText, isRecording && styles.badgeTextActive]}>
                  {isRecording ? 'Recording' : 'Not started'}
                </Text>
              </View>
            </View>

            <RouteMark />

            <Text style={styles.readyTitle}>
              {isRecording ? 'Trip in progress' : 'Ready to Go?'}
            </Text>
            <Text style={styles.readySubtitle}>
              {isRecording
                ? `Elapsed ${stats.duration}. Stop the trip when you arrive.`
                : 'Start a trip to begin tracking\nyour journey.'}
            </Text>
                {permissionDenied ? (
  <Text style={styles.permissionMessage}>
    Location access is needed to record a trip.{' '}
    {canAskAgain
      ? 'Tap Start Trip and allow location access.'
      : 'Turn on location for DriveSense in your phone settings, then try again.'}
  </Text>
) : null}
            {backgroundDenied ? (
              <View style={styles.backgroundNotice}>
                <Text style={styles.backgroundNoticeText}>
                  Background recording is off. Keep DriveSense open during your trip. To keep
                  recording when you lock your phone or switch apps, set Location to “Always” for
                  DriveSense in Settings.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open Settings"
                  onPress={() => {
                    Linking.openSettings().catch(() => {});
                  }}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <Text style={styles.backgroundNoticeAction}>Open Settings</Text>
                </Pressable>
              </View>
            ) : null}

            {lastReading ? (
              <Text style={styles.captureInfo}>
                GPS readings: {readings.length}
                {'\n'}
                Last: {lastReading.latitude.toFixed(5)}, {lastReading.longitude.toFixed(5)}
              </Text>
            ) : null}
                        {isRecording ? (
              <Text style={styles.captureInfo}>
                {recordingInBackground
                  ? 'Background recording: on'
                  : 'Background recording: off (keep the app open)'}
              </Text>
            ) : null}
                        {motionUnavailable ? (
              <Text style={styles.permissionMessage}>
                Motion sensor isn&apos;t available on this device. The trip will be recorded with GPS only.
              </Text>
            ) : motionCapturing ? (
              <Text style={styles.captureInfo}>Motion sensor: recording</Text>
            ) : !isRecording && motionReadingCount > 0 ? (
                            <Text style={styles.captureInfo}>
                Motion readings: {motionReadingCount}
                {lastMotionReading
                  ? `\nLast: ${lastMotionReading.accel_x.toFixed(2)}, ${lastMotionReading.accel_y.toFixed(2)}, ${lastMotionReading.accel_z.toFixed(2)} ${lastMotionReading.unit}`
                  : null}
              </Text>
            ) : null}
            <View style={styles.stats}>
              {(
                [
                  { label: 'Distance', value: stats.distance },
                  { label: 'Duration', value: stats.duration },
                  { label: 'Speed', value: stats.speed },
                ] as const
              ).map((stat) => (
                <View key={stat.label} style={styles.stat}>
                  <Text style={styles.statValue}>{stat.value}</Text>
                  <Text style={styles.statLabel}>{stat.label}</Text>
                </View>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isRecording ? 'Stop Trip' : 'Start Trip'}
              accessibilityState={{ busy: buttonDisabled, disabled: buttonDisabled }}
              disabled={buttonDisabled}
              onPress={handleTripPress}
              style={({ pressed }) => [
                styles.startButton,
                isRecording && styles.stopButton,
                buttonDisabled && styles.busyButton,
                pressed &&
                  !buttonDisabled &&
                  (isRecording ? styles.stopButtonPressed : styles.startButtonPressed),
              ]}>
              <SymbolView
                name={
                  isRecording
                    ? { ios: 'stop.fill', android: 'stop', web: 'stop' }
                    : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                }
                tintColor="#FFFFFF"
                size={16}
              />
              <Text style={styles.startButtonText}>
                {buttonDisabled ? 'Please wait…' : isRecording ? 'Stop Trip' : 'Start Trip'}
              </Text>
            </Pressable>

            <TripSaveStatus status={saveStatus} onRetry={retrySave} errorMessage={saveError} warningMessage={saveWarning} />
            <PendingTripsBanner
              pendingCount={pending.pendingCount}
              uploading={pending.uploading}
              lastResult={pending.lastResult}
              failureMessage={pending.failureMessage}
              failureRetryable={pending.failureRetryable}
              qualityMessage={pending.qualityMessage}
              retryScheduled={pending.retryScheduled}
              onUpload={pending.uploadPending}
              onSignIn={signInAgain}
            />
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Recent Trips</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="View all trips"
                onPress={() => router.push('/history')}
                style={({ pressed }) => [styles.viewAll, pressed && styles.pressed]}>
                <Text style={styles.viewAllText}>View All</Text>
                <SymbolView
                  name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                  tintColor={TripColors.green}
                  size={12}
                />
              </Pressable>
            </View>

            {recentTrips.map((trip, index) => (
              <View key={trip.trip_id}>
                {index > 0 ? <View style={styles.separator} /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Trip on ${formatTripDate(trip.start_time)}`}
                  onPress={() =>
                    router.push({
                      pathname: '/history/[tripId]',
                      params: { tripId: trip.trip_id },
                    })
                  }
                  style={({ pressed }) => [styles.tripRow, pressed && styles.pressed]}>
                  <View style={styles.tripIcon}>
                    <SymbolView
                      name={{ ios: 'car.fill', android: 'directions_car', web: 'directions_car' }}
                      tintColor={TripColors.green}
                      size={20}
                    />
                  </View>
                  <View style={styles.tripCopy}>
                    <Text style={styles.tripTitle}>{formatTripDate(trip.start_time)}</Text>
                    <Text style={styles.tripMeta}>
                      {formatTripTime(trip.start_time)} – {formatTripTime(trip.end_time)} ·{' '}
                      {formatTripDuration(trip.start_time, trip.end_time)}
                    </Text>
                  </View>
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                    tintColor="#C5CAD3"
                    size={14}
                  />
                </Pressable>
              </View>
            ))}
            {recentTrips.length === 0 ? (
              <Text style={styles.recentEmpty}>
                {tripsStatus === 'loading'
                  ? 'Loading recent trips…'
                  : tripsStatus === 'error'
                    ? 'Recent trips could not be loaded.'
                    : 'No completed trips yet.'}
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function RouteMark() {
  return (
    <View style={styles.routeCircle}>
      <View style={styles.routeCurveTop} />
      <View style={styles.routeCurveBottom} />
      <SymbolView
        name={{ ios: 'mappin', android: 'location_on', web: 'location_on' }}
        tintColor={TripColors.green}
        size={26}
        style={styles.pinStart}
      />
      <SymbolView
        name={{ ios: 'mappin', android: 'location_on', web: 'location_on' }}
        tintColor={TripColors.green}
        size={26}
        style={styles.pinEnd}
      />
    </View>
  );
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
    paddingTop: Spacing.two,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.one,
    paddingBottom: Spacing.one,
  },
  headerCopy: {
    gap: 2,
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
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: TripColors.avatar,
    borderWidth: 1,
    borderColor: TripColors.avatarBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: TripColors.card,
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 18,
    ...Platform.select({
      web: {
        boxShadow: '0 10px 30px rgba(21, 27, 40, 0.06)',
      },
      default: {
        shadowColor: '#151B28',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.06,
        shadowRadius: 18,
        elevation: 3,
      },
    }),
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: {
    color: TripColors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  badge: {
    backgroundColor: TripColors.badge,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeText: {
    color: '#8B95A8',
    fontSize: 12,
    fontWeight: '600',
  },
  badgeActive: {
    backgroundColor: TripColors.greenSoft,
  },
  badgeTextActive: {
    color: TripColors.green,
  },
  routeCircle: {
    width: 116,
    height: 116,
    borderRadius: 58,
    backgroundColor: TripColors.greenSoft,
    alignSelf: 'center',
    marginTop: 22,
    marginBottom: 8,
  },
  routeCurveTop: {
    position: 'absolute',
    left: 38,
    top: 40,
    width: 28,
    height: 22,
    borderTopWidth: 2.5,
    borderRightWidth: 2.5,
    borderColor: TripColors.green,
    borderTopRightRadius: 16,
  },
  routeCurveBottom: {
    position: 'absolute',
    left: 50,
    top: 60,
    width: 28,
    height: 22,
    borderBottomWidth: 2.5,
    borderLeftWidth: 2.5,
    borderColor: TripColors.green,
    borderBottomLeftRadius: 16,
  },
  pinStart: {
    position: 'absolute',
    left: 22,
    top: 62,
  },
  pinEnd: {
    position: 'absolute',
    right: 22,
    top: 24,
  },
  readyTitle: {
    color: TripColors.text,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.4,
    marginTop: 8,
  },
  readySubtitle: {
    color: TripColors.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 6,
  },
  stats: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  stat: {
    flex: 1,
    backgroundColor: TripColors.stat,
    borderRadius: 14,
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 4,
    gap: 2,
  },
  statValue: {
    color: TripColors.text,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  statLabel: {
    color: TripColors.muted,
    fontSize: 12,
    fontWeight: '500',
  },
  startButton: {
    marginTop: 16,
    height: 54,
    borderRadius: 14,
    backgroundColor: TripColors.green,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  startButtonPressed: {
    backgroundColor: '#16653C',
  },
  stopButton: {
    backgroundColor: '#B42318',
  },
  stopButtonPressed: {
    backgroundColor: '#912018',
  },
  busyButton: {
    opacity: 0.7,
  },
  startButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  viewAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  viewAllText: {
    color: TripColors.green,
    fontSize: 14,
    fontWeight: '700',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: TripColors.divider,
    marginLeft: 60,
  },
  tripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  tripIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: TripColors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tripCopy: {
    flex: 1,
    gap: 2,
  },
  tripTitle: {
    color: TripColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  tripMeta: {
    color: TripColors.muted,
    fontSize: 13,
    fontWeight: '500',
  },
  recentEmpty: {
    color: TripColors.muted,
    fontSize: 14,
    lineHeight: 20,
    paddingVertical: 18,
    textAlign: 'center',
  },
  
  permissionMessage: {
  color: '#B42318',
  fontSize: 14,
  lineHeight: 20,
  textAlign: 'center',
  marginTop: 12,
},

captureInfo: {
  color: TripColors.muted,
  fontSize: 13,
  lineHeight: 19,
  textAlign: 'center',
  marginTop: 12,
},

  pressed: {
    opacity: 0.7,
  },
    backgroundNotice: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#FEF0C7',
    gap: 6,
  },
  backgroundNoticeText: {
    color: '#B54708',
    fontSize: 14,
    lineHeight: 20,
  },
  backgroundNoticeAction: {
    color: '#B54708',
    fontSize: 14,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});



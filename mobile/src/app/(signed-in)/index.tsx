import { useFocusEffect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useRef } from 'react';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { isAccountBusy } from '@/auth/account-activity';
import { supabase } from '@/auth/supabase';
import { DriveRecorder } from '@/components/drive-recorder';
import { DriveRoutePreview, SavedDriveRoute } from '@/components/drive-route-preview';
import { PendingTripsBanner } from '@/components/pending-trips-banner';
import { RecentDriveTrips } from '@/components/recent-drive-trips';
import { TripSaveStatus } from '@/components/trip-save-status';
import { DriveColors, ScreenColumn } from '@/constants/theme';
import { useCompletedTrips } from '@/hooks/use-completed-trips';
import { usePendingTrips, type PendingUploadResult } from '@/hooks/use-pending-trips';
import { useRecordingAccountId } from '@/hooks/use-recording-account';
import { useTripSession, type SaveStatus } from '@/hooks/use-trip-session';

function showTripAlert(title: string, message: string) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

export default function DriveScreen() {
  const router = useRouter();
  const accountId = useRecordingAccountId();
  const { trips, status: tripsStatus, refreshQuietly } = useCompletedTrips();
  const recentTrips = trips.slice(0, 2);
  const latestTrip = recentTrips[0];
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
    currentSavedTripId,
    reachedDurationLimit,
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

  const pending = usePendingTrips(accountId, {
    excludeStartTime: currentTripStartTime,
    refreshKey: saveStatus,
  });

  const buttonDisabled = busy || (!isRecording && savePending);
  const uploadStatus = getUploadStatus(saveStatus, pending);
  const recorderStatus = isRecording ? 'recording' : currentTripStartTime ? 'ended' : 'ready';
  const recorderNote = isRecording
    ? (recordingInBackground ? 'Background recording: on' : 'Background recording: off (keep the app open)')
    : (reachedDurationLimit ? 'This trip reached the two-hour recording limit.' : 'GPS and motion recording');
  const backgroundPermission = Platform.OS === 'android' ? 'Allow all the time' : 'Always';
  const hasRoutePoints = readings.length > 0;
  const localRouteContext = isRecording
    ? `${readings.length} GPS ${readings.length === 1 ? 'point' : 'points'} recorded`
    : currentSavedTripId
      ? `${stats.duration} elapsed · ${stats.distance}`
      : 'View the map after this trip uploads.';

  function openTrip(tripId: string, view?: 'map') {
    router.push({
      pathname: '/history/[tripId]',
      params: view ? { tripId, view } : { tripId },
    });
  }

  // Sign out on this phone so the driver can sign in and resume pending uploads.
  async function signInAgain() {
    if (isAccountBusy() || !supabase) return;
    await supabase.auth.signOut({ scope: 'local' }).catch((error) =>
      console.warn('Could not sign out to sign in again:', error),
    );
  }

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
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <View style={styles.brand}>
              <View style={styles.brandMark}>
                <SymbolView
                  name={{ ios: 'mappin', android: 'location_on', web: 'location_on' }}
                  tintColor={DriveColors.surface}
                  size={17}
                />
              </View>
              <Text style={styles.brandName} accessibilityRole="header">DriveSense</Text>
            </View>
            {uploadStatus ? <Text style={styles.uploadStatus}>{uploadStatus}</Text> : null}
          </View>

          <DriveRecorder
            status={recorderStatus}
            disabled={buttonDisabled}
            elapsed={stats.duration}
            distance={stats.distance}
            speed={lastReading?.speed_mps == null ? '—' : stats.speed}
            note={recorderNote}
            onPress={handleTripPress}
          />

          {permissionDenied ? (
            <Text accessibilityRole="alert" style={styles.permissionMessage}>
              Location access is needed to record a trip.{' '}
              {canAskAgain
                ? 'Tap Start Trip and allow location access.'
                : 'Turn on location for DriveSense in your phone settings, then try again.'}
            </Text>
          ) : null}
          {backgroundDenied ? (
            <View style={styles.backgroundNotice}>
              <Text style={styles.backgroundNoticeText}>
                Keep DriveSense open during your trip. For locked-screen GPS, choose {backgroundPermission} for location in Settings.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  Linking.openSettings().catch(() => {});
                }}
                style={({ pressed }) => [styles.settingsLink, pressed && styles.pressed]}>
                <Text style={styles.backgroundNoticeAction}>Open Settings</Text>
              </Pressable>
            </View>
          ) : null}

          <TripSaveStatus
            status={saveStatus}
            onRetry={retrySave}
            errorMessage={saveError}
            warningMessage={saveWarning}
          />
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

          {isRecording || currentTripStartTime ? (
            <DriveRoutePreview
              readings={readings}
              label={isRecording ? 'Current route' : 'Last trip route'}
              context={localRouteContext}
              emptyMessage={isRecording ? 'Waiting for GPS readings' : 'No GPS readings recorded'}
              action={!isRecording && currentSavedTripId ? {
                label: hasRoutePoints ? 'View map' : 'View trip',
                onPress: () => openTrip(currentSavedTripId, hasRoutePoints ? 'map' : undefined),
              } : undefined}
            />
          ) : latestTrip ? (
            <SavedDriveRoute
              summary={latestTrip}
              onOpen={showMap => openTrip(latestTrip.trip_id, showMap ? 'map' : undefined)}
            />
          ) : (
            <DriveRoutePreview
              label="Last trip route"
              emptyMessage={tripsStatus === 'loading' ? 'Loading trips…'
                : tripsStatus === 'error' ? 'Could not load recent routes'
                  : 'No saved route yet'}
            />
          )}

          <RecentDriveTrips
            trips={recentTrips}
            status={tripsStatus}
            onShowHistory={() => router.push('/history')}
            onOpenTrip={openTrip}
          />

          {lastReading || motionUnavailable || motionCapturing || motionReadingCount > 0 ? (
            <View style={styles.sensorDetails}>
              {lastReading ? (
                <Text style={styles.captureInfo}>
                  GPS readings: {readings.length} ·{' '}
                  {lastReading.latitude.toFixed(5)}, {lastReading.longitude.toFixed(5)}
                </Text>
              ) : null}
              {motionUnavailable ? (
                <Text style={styles.captureInfo}>Motion sensor unavailable. Recording uses GPS only.</Text>
              ) : motionCapturing ? (
                <Text style={styles.captureInfo}>Motion sensor: recording</Text>
              ) : motionReadingCount > 0 ? (
                <Text style={styles.captureInfo}>
                  Motion readings: {motionReadingCount}
                  {lastMotionReading ? (
                    <> · {lastMotionReading.accel_x.toFixed(2)}, {lastMotionReading.accel_y.toFixed(2)}, {' '}
                      {lastMotionReading.accel_z.toFixed(2)} {lastMotionReading.unit}</>
                  ) : null}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function getUploadStatus(
  saveStatus: SaveStatus,
  { uploading, lastResult, pendingCount }: {
    uploading: boolean;
    lastResult: PendingUploadResult;
    pendingCount: number;
  },
) {
  if (saveStatus === 'saving' || uploading) return 'Uploading';
  if (saveStatus === 'failed' || lastResult === 'read-failed') return 'Check uploads';
  if (pendingCount > 0) return `${pendingCount} pending`;
  return lastResult === 'all-uploaded' || saveStatus === 'saved' ? 'Trips synced' : null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: DriveColors.background },
  safeArea: { flex: 1 },
  content: {
    ...ScreenColumn,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    minHeight: 50,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: DriveColors.border,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandMark: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: DriveColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: { color: DriveColors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.6 },
  uploadStatus: { color: DriveColors.primary, backgroundColor: DriveColors.primarySoft, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, fontSize: 12, fontWeight: '600' },
  permissionMessage: { color: '#A2281C', fontSize: 14, lineHeight: 20 },
  backgroundNotice: { padding: 12, borderRadius: 12, backgroundColor: '#FFF0D6' },
  backgroundNoticeText: { color: '#794815', fontSize: 14, lineHeight: 20 },
  settingsLink: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  backgroundNoticeAction: { color: '#794815', fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  sensorDetails: { gap: 3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: DriveColors.border, paddingTop: 10 },
  captureInfo: { color: DriveColors.secondaryText, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.72 },
});



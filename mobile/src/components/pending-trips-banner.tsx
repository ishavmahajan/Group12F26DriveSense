import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { PendingUploadResult } from '@/hooks/use-pending-trips';

type PendingTripsBannerProps = {
  pendingCount: number;
  uploading: boolean;
  lastResult: PendingUploadResult;
  failureMessage?: string | null;
  failureRetryable?: boolean;
  qualityMessage?: string | null;
  // An automatic retry is scheduled after a temporary failure
  retryScheduled: boolean;
  onUpload: () => void;
  // Sign out on this phone so the driver can sign in again (trips stay saved)
  onSignIn: () => void;
};

const WARNING_COLOR = '#B54708';
const WARNING_SOFT = '#FEF0C7';

function tripsLabel(count: number) {
  return `${count} ${count === 1 ? 'trip' : 'trips'}`;
}

// Shown on Home when earlier trips are still stored on the phone waiting to
// upload, with a button to try uploading them again. Also shows when the
// phone's saved trips can't be read, with a button to try again.
export function PendingTripsBanner({
  pendingCount,
  uploading,
  lastResult,
  failureMessage,
  failureRetryable,
  qualityMessage,
  retryScheduled,
  onUpload,
  onSignIn,
}: PendingTripsBannerProps) {
  if (uploading) {
    return (
      <View style={styles.banner} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={WARNING_COLOR} />
        <Text style={styles.text}>
          {pendingCount > 0 ? `Uploading ${tripsLabel(pendingCount)}…` : 'Checking saved trips…'}
        </Text>
      </View>
    );
  }

  // The session expired or was rejected. Uploads stopped; the trips stay on
  // the phone for this account and upload after signing in again.
  if (lastResult === 'sign-in-required' && pendingCount > 0) {
    return (
      <View style={styles.banner} accessibilityRole="alert">
        <SymbolView
          name={{ ios: 'person.crop.circle.badge.exclamationmark', android: 'account_circle', web: 'account_circle' }}
          tintColor={WARNING_COLOR}
          size={16}
        />
        <Text style={styles.text}>
          Your sign-in has expired. Sign in again to upload {tripsLabel(pendingCount)} saved on this
          phone.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign in again to upload saved trips"
          hitSlop={8}
          onPress={onSignIn}
          style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.action}>Sign in again</Text>
        </Pressable>
      </View>
    );
  }

  // The phone's saved trips couldn't be read, so it's unknown what's waiting.
  // Never fall through to "all uploaded" here.
  if (lastResult === 'read-failed') {
    return (
      <View style={styles.banner} accessibilityRole="alert">
        <SymbolView
          name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
          tintColor={WARNING_COLOR}
          size={16}
        />
        <Text style={styles.text}>Couldn&apos;t read the trips saved on this phone.</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Try reading and uploading saved trips again"
          hitSlop={8}
          onPress={onUpload}
          style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.action}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (pendingCount === 0) {
    if (lastResult !== 'all-uploaded') return null;
    return (
      <View style={[styles.banner, styles.doneBanner]} accessibilityLiveRegion="polite">
        <SymbolView
          name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }}
          tintColor={TripColors.green}
          size={16}
        />
        <Text style={[styles.text, styles.doneText]}>All saved trips are uploaded.{qualityMessage ? `\n${qualityMessage}` : ''}</Text>
      </View>
    );
  }

  const message =
    lastResult === 'some-failed' && failureRetryable === false
      ? `${tripsLabel(pendingCount)} saved on this phone ${pendingCount === 1 ? 'needs' : 'need'} attention before uploading.`
      : lastResult === 'some-failed' && retryScheduled
      ? `${tripsLabel(pendingCount)} still waiting to upload. Trying again automatically.`
      : lastResult === 'some-failed'
      ? `${tripsLabel(pendingCount)} still waiting to upload. Check your connection and try again.`
      : `${tripsLabel(pendingCount)} saved on this phone ${pendingCount === 1 ? 'is' : 'are'} waiting to upload.`;

  return (
    <View style={styles.banner} accessibilityRole={lastResult === 'some-failed' ? 'alert' : undefined}>
      <SymbolView
        name={{ ios: 'icloud.and.arrow.up', android: 'cloud_upload', web: 'cloud_upload' }}
        tintColor={WARNING_COLOR}
        size={16}
      />
      <Text style={styles.text}>{message}{failureMessage ? `\n${failureMessage}` : ''}{qualityMessage ? `\n${qualityMessage}` : ''}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Upload saved trips now"
        hitSlop={8}
        onPress={onUpload}
        style={({ pressed }) => pressed && styles.pressed}>
        <Text style={styles.action}>Upload now</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: WARNING_SOFT,
  },
  doneBanner: {
    backgroundColor: TripColors.greenSoft,
  },
  text: {
    flex: 1,
    color: WARNING_COLOR,
    fontSize: 14,
    fontWeight: '600',
  },
  doneText: {
    color: TripColors.green,
  },
  action: {
    color: WARNING_COLOR,
    fontSize: 14,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  pressed: {
    opacity: 0.7,
  },
});


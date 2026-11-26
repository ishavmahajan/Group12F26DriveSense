import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { SaveStatus } from '@/hooks/use-trip-session';

type TripSaveStatusProps = {
  status: SaveStatus;
  onRetry: () => void;
  errorMessage?: string | null;
  warningMessage?: string | null;
};

const ERROR_COLOR = '#B42318';

// Shown under the Start/Stop button after a trip is stopped: whether the trip
// is being saved, was saved, or couldn't be saved (with a Retry button).
export function TripSaveStatus({ status, onRetry, errorMessage, warningMessage }: TripSaveStatusProps) {
  if (status === 'idle') return null;

  if (status === 'saving') {
    return (
      <View style={styles.row} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={TripColors.muted} />
        <Text style={styles.text}>Saving trip…</Text>
      </View>
    );
  }

  if (status === 'saved') {
    return (
      <View style={styles.row} accessibilityLiveRegion="polite">
        <SymbolView
          name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }}
          tintColor={TripColors.green}
          size={16}
        />
        <View style={styles.statusCopy}>
          <Text style={[styles.text, styles.savedText]}>Trip saved to History.</Text>
          {warningMessage ? <Text style={styles.qualityWarning}>{warningMessage}</Text> : null}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.row} accessibilityRole="alert">
      <SymbolView
        name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
        tintColor={ERROR_COLOR}
        size={16}
      />
      <View style={styles.statusCopy}>
        <Text style={[styles.text, styles.failedText]}>Couldn&apos;t save this trip.</Text>
        {errorMessage ? <Text style={[styles.text, styles.failedText]}>{errorMessage}</Text> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry saving the trip"
        hitSlop={8}
        onPress={onRetry}
        style={({ pressed }) => pressed && styles.pressed}>
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  qualityWarning: { color: '#B54708', fontSize: 13 },
  statusCopy: { flexShrink: 1, gap: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
  },
  text: {
    color: TripColors.muted,
    fontSize: 14,
    fontWeight: '500',
  },
  savedText: {
    color: TripColors.green,
    fontWeight: '600',
  },
  failedText: {
    color: ERROR_COLOR,
    fontWeight: '600',
  },
  retryText: {
    color: ERROR_COLOR,
    fontSize: 14,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  pressed: {
    opacity: 0.7,
  },
});


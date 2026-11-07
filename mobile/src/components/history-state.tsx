import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';

type HistoryMessageProps = {
  icon: SymbolViewProps['name'];
  tone?: 'neutral' | 'error';
  title: string;
  message: string;
  action?: { label: string; onPress: () => void };
};

// Centered message for when History has nothing to show: no trips saved yet,
// a trip that doesn't exist, or trips that could not be loaded.
export function HistoryMessage({ icon, tone = 'neutral', title, message, action }: HistoryMessageProps) {
  const isError = tone === 'error';

  return (
    <View style={styles.container} accessibilityRole={isError ? 'alert' : undefined}>
      <View style={[styles.icon, isError && styles.iconError]}>
        <SymbolView name={icon} tintColor={isError ? TripErrorColors.text : TripColors.green} size={28} />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
      {action ? (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
          <Text style={styles.buttonText}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function HistoryLoading({ message = 'Loading trips…' }: { message?: string }) {
  return (
    <View style={styles.container} accessibilityLabel={message}>
      <ActivityIndicator size="large" color={TripColors.green} />
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}

// Shown above the list when a refresh fails but older trips are still on screen
export function HistoryRefreshError({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <SymbolView
        name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
        tintColor={TripErrorColors.text}
        size={16}
      />
      <Text style={styles.bannerText}>Couldn&apos;t refresh trips.</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry refreshing trips"
        hitSlop={8}
        onPress={onRetry}
        style={({ pressed }) => pressed && styles.pressed}>
        <Text style={styles.bannerAction}>Retry</Text>
      </Pressable>
    </View>
  );
}

const TripErrorColors = {
  text: '#B42318',
  soft: '#FDECEA',
} as const;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 24,
    paddingVertical: 48,
  },
  icon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: TripColors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  iconError: {
    backgroundColor: TripErrorColors.soft,
  },
  title: {
    color: TripColors.text,
    fontSize: 19,
    fontWeight: '700',
    textAlign: 'center',
  },
  message: {
    color: TripColors.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    maxWidth: 300,
  },
  button: {
    marginTop: 10,
    height: 46,
    paddingHorizontal: 28,
    borderRadius: 14,
    backgroundColor: TripColors.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: {
    backgroundColor: '#16653C',
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: TripErrorColors.soft,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  bannerText: {
    flex: 1,
    color: TripErrorColors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  bannerAction: {
    color: TripErrorColors.text,
    fontSize: 14,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  pressed: {
    opacity: 0.7,
  },
});

import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DriveColors } from '@/constants/theme';
import type { CompletedTripsStatus } from '@/hooks/use-completed-trips';
import type { CompletedTrip } from '@/types/trip';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';

const EMPTY_MESSAGES: Record<CompletedTripsStatus, string> = {
  loading: 'Loading recent trips…',
  error: 'Recent trips could not be loaded.',
  success: 'No completed trips yet.',
};

type RecentDriveTripsProps = {
  trips: CompletedTrip[];
  status: CompletedTripsStatus;
  onShowHistory: () => void;
  onOpenTrip: (tripId: string) => void;
};

export function RecentDriveTrips({ trips, status, onShowHistory, onOpenTrip }: RecentDriveTripsProps) {
  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Recent trips</Text>
        <Pressable
          accessibilityRole="button"
          onPress={onShowHistory}
          style={({ pressed }) => [styles.historyLink, pressed && styles.pressed]}>
          <Text style={styles.historyLinkText}>See history</Text>
        </Pressable>
      </View>
      {trips.length === 0 ? <Text style={styles.empty}>{EMPTY_MESSAGES[status]}</Text> : null}
      {trips.map(trip => {
        const date = formatTripDate(trip.start_time);
        return (
          <Pressable
            key={trip.trip_id}
            accessibilityRole="button"
            accessibilityLabel={`Trip on ${date}`}
            onPress={() => onOpenTrip(trip.trip_id)}
            style={({ pressed }) => [styles.tripRow, pressed && styles.pressed]}>
            <View style={styles.tripIcon}>
              <SymbolView
                name={{ ios: 'car.fill', android: 'directions_car', web: 'directions_car' }}
                tintColor={DriveColors.primary}
                size={18}
              />
            </View>
            <View style={styles.tripCopy}>
              <Text style={styles.tripTitle}>{date}</Text>
              <Text style={styles.tripMeta}>
                {formatTripTime(trip.start_time)} – {formatTripTime(trip.end_time)} ·{' '}
                {formatTripDuration(trip.start_time, trip.end_time)}
              </Text>
            </View>
            <SymbolView
              name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
              tintColor={DriveColors.secondaryText}
              size={14}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 6 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  title: { flexShrink: 1, color: DriveColors.text, fontSize: 17, fontWeight: '700', letterSpacing: -0.3 },
  historyLink: { minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
  historyLinkText: { color: DriveColors.primary, fontSize: 13, fontWeight: '700' },
  tripRow: {
    backgroundColor: DriveColors.surface,
    borderColor: DriveColors.border,
    borderWidth: 1,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 58,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tripIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: DriveColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tripCopy: { flex: 1, gap: 2 },
  tripTitle: { color: DriveColors.text, fontSize: 14, fontWeight: '700' },
  tripMeta: { color: DriveColors.secondaryText, fontSize: 12 },
  empty: { color: DriveColors.secondaryText, fontSize: 14, lineHeight: 20 },
  pressed: { opacity: 0.72 },
});

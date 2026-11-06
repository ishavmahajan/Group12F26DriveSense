import { SymbolView } from 'expo-symbols';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { CompletedTrip } from '@/types/trip';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';

type TripListItemProps = {
  trip: CompletedTrip;
  onPress: () => void;
};

// One row in the History list: the trip's date, its times and how long it lasted.
// Pressing it opens that trip's details.
export function TripListItem({ trip, onPress }: TripListItemProps) {
  const date = formatTripDate(trip.start_time);
  const duration = formatTripDuration(trip.start_time, trip.end_time);
  const times = `${formatTripTime(trip.start_time)} – ${formatTripTime(trip.end_time)}`;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Trip on ${date}, ${times}, ${duration}`}
      accessibilityHint="Opens the trip details">
      <View style={styles.icon}>
        <SymbolView
          name={{ ios: 'car.fill', android: 'directions_car', web: 'directions_car' }}
          tintColor={TripColors.green}
          size={20}
        />
      </View>
      <View style={styles.copy}>
        <Text style={styles.date}>{date}</Text>
        <Text style={styles.times}>{times}</Text>
      </View>
      <View style={styles.durationPill}>
        <Text style={styles.durationText}>{duration}</Text>
      </View>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
        tintColor="#C5CAD3"
        size={12}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: TripColors.card,
    borderRadius: 18,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 14,
    ...Platform.select({
      web: {
        boxShadow: '0 6px 20px rgba(21, 27, 40, 0.05)',
      },
      default: {
        shadowColor: '#151B28',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.05,
        shadowRadius: 12,
        elevation: 2,
      },
    }),
  },
  pressed: {
    opacity: 0.7,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: TripColors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  date: {
    color: TripColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  times: {
    color: TripColors.muted,
    fontSize: 13,
    fontWeight: '500',
  },
  durationPill: {
    backgroundColor: TripColors.badge,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  durationText: {
    color: TripColors.text,
    fontSize: 13,
    fontWeight: '600',
  },
});

import { SymbolView } from 'expo-symbols';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { CompletedTrip } from '@/types/trip';
import { scoringStatusLabel } from '@/services/score-contract';
import { formatTripDate, formatTripDuration, formatTripTime } from '@/utils/trip-format';

type TripListItemProps = {
  trip: Pick<CompletedTrip, 'start_time' | 'end_time'> & Partial<Pick<CompletedTrip, 'scoring_status'>>;
} & (
  | { pending?: false; onPress: () => void }
  // Stored on the phone but not uploaded yet: shown, but can't be opened
  | { pending: true; onPress?: undefined }
);

const PENDING_COLOR = '#B54708';

// One row in the History list: the trip's date, its times and how long it lasted.
// Pressing it opens that trip's details. A pending trip is marked "Waiting to
// upload" and can't be opened, because its details come from the backend.
export function TripListItem({ trip, pending, onPress }: TripListItemProps) {
  const date = formatTripDate(trip.start_time);
  const duration = formatTripDuration(trip.start_time, trip.end_time);
  const times = `${formatTripTime(trip.start_time)} – ${formatTripTime(trip.end_time)}`;

  const content = (
    <>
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
        {!pending && trip.scoring_status ? <Text style={styles.scoreStatus}>{scoringStatusLabel(trip.scoring_status)}</Text> : null}
        {pending ? (
          <View style={styles.pendingLine}>
            <SymbolView
              name={{ ios: 'icloud.and.arrow.up', android: 'cloud_upload', web: 'cloud_upload' }}
              tintColor={PENDING_COLOR}
              size={13}
            />
            <Text style={styles.pendingText}>Waiting to upload</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.durationPill}>
        <Text style={styles.durationText}>{duration}</Text>
      </View>
      {pending ? null : (
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          tintColor="#C5CAD3"
          size={12}
        />
      )}
    </>
  );

  if (pending) {
    return (
      <View
        style={styles.row}
        accessible
        accessibilityLabel={`Trip on ${date}, ${times}, ${duration}, waiting to upload`}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Trip on ${date}, ${times}, ${duration}, ${scoringStatusLabel(trip.scoring_status ?? '')}`}
      accessibilityHint="Opens the trip details">
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scoreStatus: { color: TripColors.green, fontSize: 12, fontWeight: '600', marginTop: 3 },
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
  pendingLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  pendingText: {
    color: PENDING_COLOR,
    fontSize: 12,
    fontWeight: '600',
  },
});


import { StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { TripScore } from '@/types/trip';

export function TripScoreCard({ result }: { result: TripScore | null }) {
  if (!result || result.scoring_status !== 'completed' || !result.score) return null;

  return (
    <View style={styles.card} accessible accessibilityLabel={`Driving score ${result.score.value} out of 100`}>
      <Text style={styles.kicker}>Driving score</Text>
      <View style={styles.scoreLine}>
        <Text style={styles.score}>{Math.round(result.score.value)}</Text>
        <Text style={styles.outOf}>/ 100</Text>
      </View>
      <Text style={styles.label}>
        {result.score.source === 'mock' ? 'Demo score — mock' : 'Verified trip score'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 14,
    borderRadius: 22,
    padding: 20,
    backgroundColor: TripColors.green,
  },
  kicker: {
    color: '#D8F0E4',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  scoreLine: { flexDirection: 'row', alignItems: 'baseline', marginTop: 8 },
  score: { color: '#FFFFFF', fontSize: 52, lineHeight: 58, fontWeight: '800' },
  outOf: { color: '#D8F0E4', fontSize: 18, fontWeight: '700', marginLeft: 6 },
  label: { color: '#FFFFFF', fontSize: 14, fontWeight: '600', marginTop: 4 },
});

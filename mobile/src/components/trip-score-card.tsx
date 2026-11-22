import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { TripScore } from '@/types/trip';
import type { TripScoreLoadStatus } from '@/hooks/use-trip-score';

type Props = {
  result: TripScore | null;
  status: TripScoreLoadStatus;
  onRetry: () => void;
};

export function TripScoreCard({ result, status, onRetry }: Props) {
  if (status === 'loading') {
    return <ScoreState title="Loading driving score…" loading />;
  }
  if (status === 'error') {
    return <ScoreState title="Score unavailable" message="Check your connection and try again." onRetry={onRetry} />;
  }
  if (status === 'not-found') {
    return <ScoreState title="No score for this trip" message="The trip may still be syncing." />;
  }
  if (!result || result.scoring_status === 'pending' || result.scoring_status === 'processing') {
    return <ScoreState title="Score pending" message="DriveSense is processing this completed trip." />;
  }
  if (result.scoring_status === 'failed') {
    return <ScoreState title="Score couldn't be calculated" message="Your trip is saved. Try refreshing the score later." onRetry={onRetry} />;
  }
  if (!result.score) {
    return <ScoreState title="No score for this trip" message="A completed score was not returned." />;
  }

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

function ScoreState({ title, message, loading, onRetry }: { title: string; message?: string; loading?: boolean; onRetry?: () => void }) {
  return (
    <View style={styles.stateCard} accessibilityRole="summary">
      {loading ? <ActivityIndicator color={TripColors.green} /> : null}
      <View style={styles.stateCopy}>
        <Text style={styles.stateTitle}>{title}</Text>
        {message ? <Text style={styles.stateMessage}>{message}</Text> : null}
      </View>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      ) : null}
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
  stateCard: {
    marginBottom: 14,
    borderRadius: 22,
    padding: 18,
    backgroundColor: TripColors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stateCopy: { flex: 1, gap: 3 },
  stateTitle: { color: TripColors.text, fontSize: 16, fontWeight: '700' },
  stateMessage: { color: TripColors.muted, fontSize: 13, lineHeight: 18 },
  retry: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: TripColors.greenSoft },
  retryText: { color: TripColors.green, fontSize: 13, fontWeight: '700' },
});

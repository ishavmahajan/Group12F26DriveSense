import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import { useTripScore } from '@/hooks/use-trip-score';
import { assessmentReasons, needsVersionUpgrade, retryableScoreFailures, scoringStatusLabel } from '@/services/score-contract';

const percent = (value: number | null) => value === null ? 'Unavailable' : `${Math.round(value * 100)}%`;
const eventLabels = { harsh_acceleration: 'Harsh acceleration', harsh_braking: 'Harsh braking', speeding: 'Speeding' };

export function TripScorePanel({ tripId }: { tripId: string }) {
  const { result, busy, message, refresh, request } = useTripScore(tripId);
  const saved = result?.scoring_status === 'completed' ? result.score : result?.scoring_status === 'insufficient_data' ? result.assessment : null;
  const details = saved?.details;
  const canRetry = result?.scoring_status === 'failed' && !!result.failure_code && retryableScoreFailures.includes(result.failure_code);
  const canUpgrade = !!saved && needsVersionUpgrade(saved);
  const source = details?.gps_smoothness ? 'GPS speed smoothness' : saved?.source === 'mock' ? 'Demo score · not a real driving assessment' : saved?.source === 'external' ? 'External score' : 'Experimental rule-based assessment';
  return (
    <View style={styles.card}>
      <View style={styles.heading}>
        <Text style={styles.title} accessibilityRole="header">Driving assessment</Text>
        {busy ? <ActivityIndicator color={TripColors.green} accessibilityLabel="Refreshing assessment" /> : null}
      </View>
      <Text style={styles.label}>{result ? scoringStatusLabel(result.scoring_status) : message && !busy ? 'Assessment unavailable' : 'Loading assessment'}</Text>
      <Text style={styles.copy}>Your trip is saved. Scoring is separate from uploading.</Text>
      {saved ? <>
        <Text style={styles.source}>{source}</Text>
        {saved.value !== null ? <Text style={styles.value} accessibilityLabel={`Score ${saved.value} out of 100`}>{saved.value}<Text style={styles.outOf}> / 100</Text></Text> :
          <Text style={styles.noScore}>No numeric score</Text>}
        {details?.gps_smoothness ? <>
          <Text style={styles.copy}>Speed coverage: {Math.round(details.coverage.gps_fraction * 100)}% · Estimated distance: {details.coverage.distance_km.toFixed(2)} km</Text>
          <Text style={styles.copy}>Harsh acceleration estimates: {details.gps_smoothness.acceleration_events} · Harsh braking estimates: {details.gps_smoothness.braking_events}</Text>
          <Text style={styles.copy}>Accelerometer and posted speed-limit checks unavailable for this score.</Text>
          <Text style={styles.version}>{details.engine_version} · {details.rule_version}</Text>
        </> : details ? <>
          {details.reasons.map(reason => <Text key={reason} style={styles.copy}>• {assessmentReasons[reason] ?? 'Some driving evidence could not be verified.'}</Text>)}
          <Text style={styles.section}>Coverage</Text>
          <Text style={styles.copy}>Usable distance: {details.coverage.distance_km.toFixed(2)} km</Text>
          <Text style={styles.copy}>GPS: {percent(details.coverage.gps_fraction)}</Text>
          <Text style={styles.copy}>Verified motion: {percent(details.coverage.motion_fraction)}</Text>
          <Text style={styles.copy}>Known speed limits: {percent(details.coverage.road_limit_fraction)}</Text>
          <Text style={styles.section}>{saved.value === null ? 'Observed event penalties · overall score unavailable' : 'Event penalties before distance adjustment'}</Text>
          <Text style={styles.copy}>Acceleration: {details.deductions.acceleration} · Braking: {details.deductions.braking} · Speeding: {details.deductions.speeding}</Text>
          <Text style={styles.copy}>Total event penalties: {details.deductions.total}</Text>
          <Text style={styles.section}>Events ({details.events.length})</Text>
          {details.events.length === 0 ? <Text style={styles.copy}>No events detected in the available data. Missing coverage does not mean safe driving.</Text> : null}
          {details.events.slice(0, 20).map((event, i) => <Text key={`${event.start_time}:${i}`} style={styles.copy}>
            {eventLabels[event.type]} · {new Date(event.start_time).toLocaleTimeString()} · {event.evidence === 'uncertain' ? 'Uncertain, no penalty' : 'Confirmed'}
          </Text>)}
          {details.events.length > 20 ? <Text style={styles.copy}>Showing the first 20 of {details.events.length} events.</Text> : null}
          <Text style={styles.version}>{details.engine_version} · {details.rule_version}</Text>
        </> : null}
        <Text style={styles.version}>Assessed {new Date(saved.scored_at).toLocaleString()}</Text>
      </> : null}
      {result?.scoring_status === 'failed' ? <Text style={styles.copy}>{canRetry ? 'A temporary error stopped scoring. You can request another attempt.' : 'Scoring needs attention. Repeating this request will not fix the recorded data.'}</Text> : null}
      {canUpgrade ? <Text style={styles.copy}>Request the current real assessment. The previous result will be kept in score history; the new result may have insufficient data.</Text> : null}
      {message ? <Text style={styles.notice} accessibilityLiveRegion="polite">{message}</Text> : null}
      <View style={styles.actions}>
        <Action label="Refresh assessment" disabled={busy} onPress={refresh} />
        {canRetry ? <Action label="Retry scoring" disabled={busy} onPress={() => request('retry')} /> : null}
        {canUpgrade ? <Action label="Request current assessment" disabled={busy} onPress={() => request('rescore')} /> : null}
      </View>
    </View>
  );
}
function Action({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, (disabled || pressed) && styles.dim]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: TripColors.card, borderRadius: 22, padding: 18, marginTop: 16, gap: 8 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: TripColors.text, fontSize: 20, fontWeight: '700', flexShrink: 1 },
  label: { color: TripColors.green, fontSize: 15, fontWeight: '600' },
  copy: { color: '#586477', fontSize: 14, lineHeight: 21 },
  source: { color: TripColors.text, fontSize: 14, fontWeight: '600', marginTop: 8 },
  value: { color: TripColors.green, fontSize: 42, fontWeight: '700' },
  outOf: { color: '#586477', fontSize: 20 },
  noScore: { color: TripColors.text, fontSize: 24, fontWeight: '700' },
  section: { color: TripColors.text, fontWeight: '600', fontSize: 15, marginTop: 8 },
  version: { color: '#586477', fontSize: 12, marginTop: 4 },
  notice: { color: '#8A460A', fontSize: 14, lineHeight: 21 },
  actions: { gap: 8, marginTop: 8 },
  button: { backgroundColor: TripColors.greenSoft, minHeight: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center', padding: 12 },
  buttonText: { color: TripColors.green, fontWeight: '600', fontSize: 14 },
  dim: { opacity: 0.5 },
});

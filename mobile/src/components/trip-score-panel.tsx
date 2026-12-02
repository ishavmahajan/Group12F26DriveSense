import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { DriveColors, TripColors } from '@/constants/theme';
import { useTripScore } from '@/hooks/use-trip-score';
import { assessmentReasons, gpsDrivingRuleVersion, needsVersionUpgrade, retryableScoreFailures, scoringStatusLabel } from '@/services/score-contract';

const percent = (value: number | null) => value === null ? 'Unavailable' : `${Math.round(value * 100)}%`;
const eventLabels = { harsh_acceleration: 'Harsh acceleration', harsh_braking: 'Harsh braking', speeding: 'Speeding' };

export function TripScorePanel({ tripId }: { tripId: string }) {
  const { result, busy, message, refresh, request } = useTripScore(tripId);
  const saved = result?.scoring_status === 'completed' ? result.score : result?.scoring_status === 'insufficient_data' ? result.assessment : null;
  const details = saved?.details;
  const canRetry = result?.scoring_status === 'failed' && !!result.failure_code && retryableScoreFailures.includes(result.failure_code);
  const canUpgrade = !!saved && needsVersionUpgrade(saved);
  const gps = details?.gps_smoothness;
  const hasDrivingScore = !!gps && details?.rule_version === gpsDrivingRuleVersion && !!details.coverage.road_limit_fraction;
  const partialRoadCoverage = hasDrivingScore && details.coverage.road_limit_fraction! < 1;
  const smoothness = gps && details ? Math.max(0, Math.round(
    100 - (details.deductions.acceleration + details.deductions.braking) / Math.max(1, details.coverage.distance_km),
  )) : null;
  const source = gps ? hasDrivingScore ? partialRoadCoverage ? 'GPS driving score · partial speed-limit coverage' : 'GPS driving score' : 'GPS speed smoothness' : saved?.source === 'mock' ? 'Demo score' : saved?.source === 'external' ? 'External score' : 'Rule-based assessment';
  return (
    <View style={styles.card}>
      <View style={styles.heading}>
        <Text style={styles.title} accessibilityRole="header">Driving assessment</Text>
        {busy ? <ActivityIndicator color={TripColors.green} accessibilityLabel="Refreshing assessment" /> : null}
      </View>
      <Text style={styles.label}>{result ? scoringStatusLabel(result.scoring_status) : message && !busy ? 'Assessment unavailable' : 'Loading assessment'}</Text>
      {saved ? <>
        <View style={styles.score}>
          <Text style={styles.source}>{source}</Text>
          {saved.value !== null ? <Text style={styles.value} accessibilityLabel={`${source}: ${saved.value} out of 100`}>{saved.value}<Text style={styles.outOf}> / 100</Text></Text> :
            <Text style={styles.noScore}>No numeric score</Text>}
        </View>
        {details && gps ? <>
          {hasDrivingScore ? <Text style={styles.section}>GPS speed smoothness {smoothness}/100</Text> : null}
          <Text style={styles.copy}>{gps.acceleration_events} harsh acceleration estimates · {gps.braking_events} harsh braking estimates</Text>
          <Text style={styles.section}>Coverage</Text>
          <Text style={styles.copy}>GPS speed data {percent(details.coverage.gps_fraction)} · {details.coverage.distance_km.toFixed(2)} km estimated</Text>
          <Text style={styles.copy}>Posted speed limits {hasDrivingScore ? percent(details.coverage.road_limit_fraction) + ' of usable moving time' : 'unavailable for this score'}</Text>
          {hasDrivingScore ?
            <Text style={styles.copy}>
              {partialRoadCoverage
                ? 'Speeding was assessed only where TomTom matched a posted limit. Compliance elsewhere is unknown.'
                : 'Speeding was assessed against posted limits matched by TomTom.'}
            </Text> :
            <Text style={styles.copy}>This score measures changes in GPS speed. Speeding could not be assessed.</Text>}
          <Text style={styles.copy}>Acceleration and braking are estimated from GPS speed changes.</Text>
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
        </> : null}
        {details && (!gps || hasDrivingScore) ? <>
          <Text style={styles.section}>{gps ? 'Speeding events' : 'Events'} ({details.events.length})</Text>
          {details.events.length === 0 ? <Text style={styles.copy}>No events detected in the assessed data.</Text> : null}
          {details.events.slice(0, 20).map((event, i) => <Text key={`${event.start_time}:${i}`} style={styles.event}>
            {eventLabels[event.type]} · {new Date(event.start_time).toLocaleTimeString()} · {event.evidence === 'uncertain' ? 'Uncertain, no penalty' : 'Confirmed'}
          </Text>)}
          {details.events.length > 20 ? <Text style={styles.copy}>Showing the first 20 of {details.events.length} events.</Text> : null}
        </> : null}
        <Text style={styles.version}>Assessed {new Date(saved.scored_at).toLocaleString()}</Text>
      </> : null}
      {result?.scoring_status === 'failed' ? <Text style={styles.copy}>{canRetry ? 'A temporary error stopped scoring. You can request another attempt.' : 'Scoring needs attention. Repeating this request will not fix the recorded data.'}</Text> : null}
      {canUpgrade ? <Text style={styles.copy}>Recalculate with the latest scoring rules. Your previous assessment stays in score history.</Text> : null}
      {message ? <Text style={styles.notice} accessibilityLiveRegion="polite">{message}</Text> : null}
      <View style={styles.actions}>
        <Action label="Refresh assessment" disabled={busy} onPress={refresh} />
        {canRetry ? <Action label="Retry scoring" disabled={busy} onPress={() => request('retry')} /> : null}
        {canUpgrade ? <Action label="Recalculate score" disabled={busy} onPress={() => request('rescore')} /> : null}
      </View>
    </View>
  );
}
function Action({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, (disabled || pressed) && styles.dim]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: TripColors.card, borderColor: TripColors.divider, borderWidth: 1, borderRadius: 22, padding: 18, marginTop: 16, gap: 8 },
  score: { backgroundColor: DriveColors.panel, borderRadius: 16, padding: 16, marginVertical: 6 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: TripColors.text, fontSize: 20, fontWeight: '700', flexShrink: 1 },
  label: { color: TripColors.green, fontSize: 15, fontWeight: '600' },
  copy: { color: '#586477', fontSize: 14, lineHeight: 21 },
  source: { color: DriveColors.panelSecondaryText, fontSize: 14, fontWeight: '600' },
  value: { color: DriveColors.accent, fontSize: 42, fontWeight: '700' },
  outOf: { color: DriveColors.panelSecondaryText, fontSize: 20 },
  noScore: { color: DriveColors.panelText, fontSize: 24, fontWeight: '700' },
  event: { color: TripColors.text, backgroundColor: TripColors.stat, borderRadius: 10, padding: 10, lineHeight: 21 },
  section: { color: TripColors.text, fontWeight: '600', fontSize: 15, marginTop: 8 },
  version: { color: '#586477', fontSize: 12, marginTop: 4 },
  notice: { color: '#8A460A', fontSize: 14, lineHeight: 21 },
  actions: { gap: 8, marginTop: 8 },
  button: { backgroundColor: TripColors.greenSoft, minHeight: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center', padding: 12 },
  buttonText: { color: TripColors.green, fontWeight: '600', fontSize: 14 },
  dim: { opacity: 0.5 },
});

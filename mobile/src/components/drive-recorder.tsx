import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DriveColors } from '@/constants/theme';

const RECORDING_LABELS = {
  ready: 'Ready to record',
  recording: 'Recording',
  ended: 'Trip ended',
} as const;

const START_ICON = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const STOP_ICON = { ios: 'stop.fill', android: 'stop', web: 'stop' } as const;
const STOP_TEXT_COLOR = '#FFF5F2';

type DriveRecorderProps = {
  status: keyof typeof RECORDING_LABELS;
  disabled: boolean;
  elapsed: string;
  distance: string;
  speed: string;
  note: string;
  onPress: () => void;
};

export function DriveRecorder({ status, disabled, elapsed, distance, speed, note, onPress }: DriveRecorderProps) {
  const recording = status === 'recording';
  const action = recording ? 'Stop Trip' : 'Start Trip';
  const stats = [
    { label: 'Elapsed', value: elapsed },
    { label: 'Distance', value: distance },
    { label: 'Speed', value: speed },
  ];

  return (
    <View style={styles.panel}>
      <View style={styles.status}>
        <View style={[styles.statusDot, recording && styles.recordingDot]} />
        <Text accessibilityLiveRegion="polite" style={styles.statusLabel}>{RECORDING_LABELS[status]}</Text>
      </View>
      <Text accessibilityRole="header" style={styles.title}>Drive</Text>

      <View style={styles.stats}>
        {stats.map(({ label, value }) => (
          <View key={label} style={styles.stat}>
            <Text style={styles.statValue}>{value}</Text>
            <Text style={styles.statLabel}>{label}</Text>
          </View>
        ))}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action}
        accessibilityState={{ busy: disabled, disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          recording && styles.stopButton,
          (pressed || disabled) && styles.dimmed,
        ]}>
        <SymbolView
          name={recording ? STOP_ICON : START_ICON}
          tintColor={recording ? STOP_TEXT_COLOR : DriveColors.accentText}
          size={16}
        />
        <Text style={[styles.buttonText, recording && styles.stopButtonText]}>
          {disabled ? 'Please wait…' : action}
        </Text>
      </Pressable>
      <Text style={styles.note}>{note}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: DriveColors.panel, borderRadius: 22, padding: 16, gap: 12 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: DriveColors.accent },
  recordingDot: { backgroundColor: '#FFC0A9' },
  statusLabel: { color: DriveColors.accent, fontSize: 13, fontWeight: '700' },
  title: { color: DriveColors.panelText, fontSize: 36, fontWeight: '700', letterSpacing: -1.5 },
  stats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#668273',
  },
  stat: { flexGrow: 1, flexBasis: '30%', gap: 2 },
  statValue: {
    color: DriveColors.panelText,
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  statLabel: { color: DriveColors.panelSecondaryText, fontSize: 12 },
  button: {
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 13,
    backgroundColor: DriveColors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stopButton: { backgroundColor: '#923E35' },
  buttonText: { flexShrink: 1, color: DriveColors.accentText, fontSize: 16, fontWeight: '700' },
  stopButtonText: { color: STOP_TEXT_COLOR },
  dimmed: { opacity: 0.72 },
  note: { color: DriveColors.panelSecondaryText, fontSize: 13, lineHeight: 19 },
});

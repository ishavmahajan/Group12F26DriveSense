import type { ComponentProps } from 'react';
import {
  TabList,
  Tabs,
  TabSlot,
  TabTrigger,
  type TabListProps,
  type TabTriggerSlotProps,
} from 'expo-router/ui';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from './themed-text';

import { Spacing, TripColors } from '@/constants/theme';

const ICONS = {
  Drive: { ios: 'car.fill', android: 'directions_car', web: 'directions_car' },
  History: { ios: 'clock', android: 'schedule', web: 'schedule' },
  Settings: { ios: 'gearshape', android: 'settings', web: 'settings' },
} as const;

export default function AppTabs() {
  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList asChild>
        <TabBar>
          <TabTrigger name="home" href="/" asChild>
            <TabButton>Drive</TabButton>
          </TabTrigger>
          <TabTrigger name="history" href="/history" asChild>
            <TabButton>History</TabButton>
          </TabTrigger>
          <TabTrigger name="settings" href="/settings" asChild>
            <TabButton>Settings</TabButton>
          </TabTrigger>
        </TabBar>
      </TabList>
    </Tabs>
  );
}

function TabBar({ children, style, ...props }: TabListProps) {
  return (
    <View {...props} style={[styles.tabList, style]}>
      <View style={styles.inner}>{children}</View>
    </View>
  );
}

function TabButton({ children, isFocused, ...props }: Omit<TabTriggerSlotProps, 'ref'> & Pick<ComponentProps<typeof Pressable>, 'ref'>) {
  const label = typeof children === 'string' ? children : 'Drive';
  const icon = ICONS[label as keyof typeof ICONS] ?? ICONS.Drive;
  const color = isFocused ? TripColors.green : TripColors.muted;

  return (
    <Pressable {...props} style={({ pressed }) => [styles.tabButton, isFocused && styles.selected, pressed && styles.pressed]}>
      <SymbolView name={icon} tintColor={color} size={22} />
      <ThemedText type="small" style={{ color, fontSize: 12 }}>
        {children}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tabList: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: TripColors.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: TripColors.divider,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.three,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: 480,
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  tabButton: {
    minWidth: 84,
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  selected: { backgroundColor: TripColors.greenSoft },
  pressed: {
    opacity: 0.7,
  },
});

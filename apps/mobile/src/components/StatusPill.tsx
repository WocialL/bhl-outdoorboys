import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius } from '../theme';

export default function StatusPill({ online, pending, peers = 0 }: { online: boolean; pending: number; peers?: number }) {
  const near = peers > 0 ? `, ${peers} obok` : '';
  const text = (online ? 'Online' : 'Offline') + near + (pending > 0 ? `, ${pending} do wysłania` : '');
  return (
    <View style={styles.pill} accessibilityLabel={text}>
      <View style={[styles.dot, { backgroundColor: online || peers > 0 ? colors.primary : colors.warn }]} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 14,
    borderRadius: radius.pill, backgroundColor: colors.bg,
    shadowColor: '#101820', shadowOpacity: 0.14, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 3,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { fontFamily: fonts.bold, fontSize: 16, color: colors.text },
});

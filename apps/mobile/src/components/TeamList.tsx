import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, typo } from '../theme';
import { ago } from '../state/useRoomState';
import type { Member } from '../state/types';

export default function TeamList({ members }: { members: Member[] }) {
  return (
    <View style={styles.list}>
      {members.length === 0 && <Text style={typo.label}>Nikt inny nie zgłosił jeszcze pozycji.</Text>}
      {members.map((m) => (
        <View key={m.id} style={styles.row} accessible accessibilityLabel={`${m.name}, ${ago(m.seenAt)}`}>
          <View style={styles.avatar}>
            <Text style={styles.initial}>{m.name[0]}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{m.name}</Text>
            <Text style={typo.label}>{ago(m.seenAt)}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  initial: { fontFamily: fonts.black, fontSize: 18, color: colors.text },
  name: { fontFamily: fonts.bold, fontSize: 16, color: colors.text },
});

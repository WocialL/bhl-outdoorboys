import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { typo } from '../theme';
import { LEGEND } from '../coverage/colors';

export default function CoverageLegend() {
  return (
    <View style={styles.list}>
      {LEGEND.map((l) => (
        <View key={l.label} style={styles.row}>
          <View style={[styles.swatch, { backgroundColor: l.swatch, borderColor: l.border ?? 'transparent', borderWidth: l.border ? 2 : 0 }]} />
          <Text style={typo.body}>{l.label}</Text>
        </View>
      ))}
      <View style={styles.row}>
        <View style={[styles.pin, { backgroundColor: '#FFD400' }]} />
        <Text style={typo.body}>Ślad (żółta pinezka)</Text>
      </View>
      <View style={styles.row}>
        <View style={[styles.pin, { backgroundColor: '#D93025' }]} />
        <Text style={typo.body}>Znaleziona osoba (czerwona pinezka)</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  swatch: { width: 28, height: 20, borderRadius: 4 },
  pin: { width: 20, height: 20, borderRadius: 10, marginHorizontal: 4, borderWidth: 2, borderColor: '#FFFFFF' },
});

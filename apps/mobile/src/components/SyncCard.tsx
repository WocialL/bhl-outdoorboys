import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius, typo } from '../theme';
import { ago } from '../state/useRoomState';
import type { SyncInfo } from '../state/types';

// Pokazuje prawdziwy stan synchronizacji: połączenie z serwerem, ostatnia wymiana i liczba zmian czekających na wysłanie.
export default function SyncCard({ sync }: { sync: SyncInfo }) {
  return (
    <View style={styles.card}>
      <Line label="Połączenie z serwerem" value={sync.online ? 'jest' : 'brak (dane zapisane na telefonie)'} />
      {sync.ble !== null && <Line label="Telefony obok (Bluetooth)" value={bleText(sync)} />}
      <Line label="Ostatnia wymiana" value={sync.lastSyncAt ? ago(sync.lastSyncAt) : 'jeszcze brak'} />
      <Line label="Czeka na wysłanie" value={`${sync.pending} zmian`} />
    </View>
  );
}

function bleText(s: SyncInfo): string {
  switch (s.ble) {
    case 'on':
      return s.peers > 0 ? `${s.peers} połączone` : 'szukam…';
    case 'off':
      return 'Bluetooth wyłączony';
    case 'unauthorized':
      return 'brak zgody na Bluetooth';
    case 'unsupported':
      return 'niedostępny';
    default:
      return 'uruchamiam…';
  }
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text style={typo.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.tint, borderRadius: radius.tile, padding: 14, gap: 10 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  value: { flexShrink: 1, textAlign: 'right', fontFamily: fonts.bold, fontSize: 14, color: colors.text },
});

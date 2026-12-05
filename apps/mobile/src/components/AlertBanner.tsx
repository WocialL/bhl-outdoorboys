import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius } from '../theme';
import type { IncomingAlert } from '../state/types';

export default function AlertBanner({
  alert, onShow, onDismiss, style,
}: { alert: IncomingAlert; onShow: () => void; onDismiss: () => void; style?: object }) {
  const title = alert.kind === 'sos' ? `SOS: ${alert.by} potrzebuje pomocy` : `Znaleziono osobę: ${alert.by}`;
  return (
    <View style={[styles.banner, style]} accessibilityRole="alert">
      <Text style={styles.title}>{title}</Text>
      <View style={styles.row}>
        {alert.pos && (
        <Pressable onPress={onShow} accessibilityRole="button" accessibilityLabel="Pokaż na mapie" style={styles.show}>
          <Text style={styles.showText}>Pokaż na mapie</Text>
        </Pressable>
        )}
        <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Zamknij alert" style={styles.close}>
          <Text style={styles.closeText}>Zamknij</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', left: 16, right: 16, borderRadius: radius.button, backgroundColor: colors.danger, padding: 14, gap: 10 },
  title: { fontFamily: fonts.black, fontSize: 18, color: '#FFFFFF' },
  row: { flexDirection: 'row', gap: 10 },
  show: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  showText: { fontFamily: fonts.black, fontSize: 16, color: colors.danger },
  close: { minHeight: 48, borderRadius: 12, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontFamily: fonts.bold, fontSize: 16, color: '#FFFFFF' },
});

import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BigButton from './BigButton';
import { colors, radius, typo } from '../theme';
import type { CellAction, CellState } from '../state/types';

type Props = {
  visible: boolean;
  cell: CellState | null;
  onClose: () => void;
  onAction: (a: CellAction) => void;
};

// Menu kontekstowe komórki: manualna korekta pokrycia (budynki, gęste zarośla, teren niedostępny).
export default function HexMenu({ visible, cell, onClose, onAction }: Props) {
  const insets = useSafeAreaInsets();
  const status =
    !cell ? '' :
    cell.flag === 'blocked' ? 'Teren niedostępny, wyłączony z poszukiwań' :
    cell.flag === 'recheck' ? `Pokrycie ${cell.pct}%, wymaga ponownego sprawdzenia` :
    `Pokrycie ${cell.pct}%`;

  const act = (a: CellAction) => {
    onAction(a);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Zamknij menu" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.handle} />
        <Text style={typo.h2}>Komórka</Text>
        <Text style={typo.body}>{status}</Text>

        <View style={styles.group}>
          <BigButton label="Oznacz jako sprawdzony w 100%" onPress={() => act('done')} />
          <Text style={typo.label}>Po przeszukaniu wszystkich pięter lub piwnicy.</Text>
        </View>
        <View style={styles.group}>
          <BigButton label="Wymaga ponownego sprawdzenia / Budynek" variant="secondary" onPress={() => act('recheck')} />
          <Text style={typo.label}>Samo przejście obok nie podniesie pokrycia powyżej 99%.</Text>
        </View>
        <View style={styles.group}>
          <BigButton label="Teren niedostępny (bagno / przepaść)" variant="secondary" onPress={() => act('blocked')} />
        </View>
        {cell && cell.flag !== 'none' && <BigButton label="Cofnij oznaczenie" variant="ghost" onPress={() => act('clear')} />}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(16,24,32,0.35)' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, padding: 20, paddingTop: 12, gap: 12 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: 4 },
  group: { gap: 6 },
});

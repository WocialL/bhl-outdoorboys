import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BigButton from '../components/BigButton';
import { colors, radius, typo } from '../theme';
import { parsePackage } from '../state/rooms';
import type { RoomPackage } from '../state/types';

type Props = { onScanned: (pkg: RoomPackage) => void; onClose: () => void };

export default function ScanQrScreen({ onScanned, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [perm, requestPerm] = useCameraPermissions();
  const [error, setError] = useState<string | null>(null);
  const [handled, setHandled] = useState(false);

  if (!perm) return <View style={styles.root} />;

  if (!perm.granted) {
    return (
      <View style={[styles.root, styles.center, { padding: 24, gap: 16 }]}>
        <Text style={[typo.h2, { color: '#FFFFFF', textAlign: 'center' }]}>Potrzebny jest dostęp do aparatu</Text>
        <Text style={[typo.body, { color: '#D5DCD9', textAlign: 'center' }]}>Aparat służy tylko do zeskanowania kodu QR od innego ratownika.</Text>
        <BigButton label="Zezwól na aparat" onPress={requestPerm} />
        <BigButton label="Wróć" variant="ghost" onPress={onClose} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={
          handled
            ? undefined
            : ({ data }) => {
                const pkg = parsePackage(data);
                if (pkg) {
                  setHandled(true);
                  onScanned(pkg);
                } else {
                  setError('To nie jest kod akcji Siatki. Spróbuj jeszcze raz.');
                }
              }
        }
      />
      <View style={[styles.top, { top: insets.top + 16 }]}>
        <Text style={[typo.h2, { color: '#FFFFFF' }]}>Zeskanuj kod QR</Text>
        <Text style={[typo.body, { color: '#FFFFFF' }]}>Poproś ratownika obok o pokazanie kodu akcji.</Text>
      </View>
      <View style={styles.frameWrap} pointerEvents="none">
        <View style={styles.frame} />
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        {error && <Text style={styles.error}>{error}</Text>}
        <BigButton label="Wpisz kod ręcznie" variant="secondary" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.text },
  center: { alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', left: 20, right: 20, gap: 4 },
  frameWrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 240, height: 240, borderRadius: radius.sheet, borderWidth: 4, borderColor: colors.primary },
  bottom: { position: 'absolute', left: 20, right: 20, bottom: 0, gap: 12 },
  error: { color: '#FFFFFF', backgroundColor: colors.danger, padding: 12, borderRadius: 12, textAlign: 'center', fontSize: 15 },
});

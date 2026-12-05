import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BigButton from '../components/BigButton';
import StatusPill from '../components/StatusPill';
import { colors, fonts, radius, typo } from '../theme';
import { joinByCode } from '../state/rooms';
import type { RoomPackage } from '../state/types';

type Props = { onJoined: (pkg: RoomPackage) => void; onScan: () => void; onCreate: () => void };

export default function JoinScreen({ onJoined, onScan, onCreate }: Props) {
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = code.length === 6;

  const join = async () => {
    setLoading(true);
    setError(null);
    try {
      onJoined(await joinByCode(code));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nie udało się dołączyć');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <MapView
          style={StyleSheet.absoluteFill}
          initialRegion={{ latitude: 52.2297, longitude: 21.0122, latitudeDelta: 0.03, longitudeDelta: 0.03 }}
          scrollEnabled={false}
          zoomEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
        />
      </View>

      <View style={[styles.top, { top: insets.top + 8 }]}>
        <StatusPill online={false} pending={0} />
      </View>

      <KeyboardAvoidingView style={styles.kav} behavior={Platform.OS === 'ios' ? 'padding' : undefined} pointerEvents="box-none">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          <View>
            <Text style={typo.h1}>Dołącz do akcji</Text>
            <Text style={[typo.body, { marginTop: 4 }]}>Wpisz kod od sztabu albo zeskanuj go.</Text>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={typo.label}>Kod akcji</Text>
            <TextInput
              value={code}
              onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder="np. WAW482"
              placeholderTextColor="#7A8288"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={6}
              style={styles.input}
              accessibilityLabel="Kod akcji"
              returnKeyType="go"
              onSubmitEditing={() => ready && join()}
            />
          </View>

          {error && <Text style={[typo.label, { color: colors.danger }]}>{error}</Text>}
          <View style={{ gap: 12 }}>
            <BigButton label={loading ? 'Szukanie akcji…' : 'Dołącz'} onPress={join} disabled={!ready || loading} />
            <BigButton label="Skanuj kod QR" variant="secondary" onPress={onScan} />
          </View>

          <Text style={typo.label}>Bez internetu zeskanuj kod QR od osoby obok. Po dołączeniu aplikacja działa bez internetu.</Text>
          <BigButton label="Utwórz nową akcję" variant="ghost" onPress={onCreate} />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  top: { position: 'absolute', left: 16 },
  kav: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.bg, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, padding: 20, paddingTop: 12, gap: 16,
    shadowColor: '#101820', shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: -6 }, elevation: 12,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line },
  input: { height: 60, borderRadius: radius.button, backgroundColor: colors.surface, paddingHorizontal: 16, fontFamily: fonts.bold, fontSize: 22, letterSpacing: 4, color: colors.text },
});

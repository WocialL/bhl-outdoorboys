import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';
import QRCode from 'react-native-qrcode-svg';
import * as h3 from 'h3-js';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BigButton from '../components/BigButton';
import { colors, fonts, radius, typo } from '../theme';
import { DEFAULT_RES, DEFAULT_RING_K, createRoomLocal } from '../state/rooms';
import type { LatLng, RoomPackage } from '../state/types';

type Props = { onCreated: (pkg: RoomPackage) => void; onBack: () => void };

const START: LatLng = { lat: 52.2297, lng: 21.0122 };

export default function CreateRoomScreen({ onCreated, onBack }: Props) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [ipp, setIpp] = useState<LatLng | null>(null);
  const [pkg, setPkg] = useState<RoomPackage | null>(null);

  // Promień obszaru w metrach: odległość między środkami sąsiednich komórek to bok × √3.
  const radiusM = Math.round(DEFAULT_RING_K * Math.sqrt(3) * h3.getHexagonEdgeLengthAvg(DEFAULT_RES, h3.UNITS.m));
  const canCreate = name.trim().length > 0 && ipp !== null;

  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!ipp || busy) return;
    setBusy(true);
    try {
      setPkg(await createRoomLocal(name.trim(), ipp)); // works with no network; the code appears only if the server answers
    } finally {
      setBusy(false);
    }
  };

  const share = () => {
    if (!pkg) return;
    Share.share({ message: pkg.code ? `Dołącz do akcji „${pkg.name}” w aplikacji Siatka. Kod: ${pkg.code}` : `Dołącz do akcji „${pkg.name}” w aplikacji Siatka (wklej lub zeskanuj): ${pkg.invite}` });
  };

  return (
    <View style={styles.root}>
      <MapView
        style={StyleSheet.absoluteFill}
        initialRegion={{ latitude: START.lat, longitude: START.lng, latitudeDelta: 0.03, longitudeDelta: 0.03 }}
        onPress={(e) => {
          if (pkg) return;
          const { latitude, longitude } = e.nativeEvent.coordinate;
          setIpp({ lat: latitude, lng: longitude });
        }}
      >
        {ipp && (
          <>
            <Circle
              center={{ latitude: ipp.lat, longitude: ipp.lng }}
              radius={radiusM}
              strokeColor={colors.primary}
              strokeWidth={3}
              fillColor="rgba(52,209,134,0.18)"
            />
            <Marker coordinate={{ latitude: ipp.lat, longitude: ipp.lng }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
              <View style={styles.ipp} />
            </Marker>
          </>
        )}
      </MapView>

      <KeyboardAvoidingView style={styles.kav} behavior={Platform.OS === 'ios' ? 'padding' : undefined} pointerEvents="box-none">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />

          {!pkg ? (
            <>
              <View>
                <Text style={typo.h1}>Nowa akcja</Text>
                <Text style={[typo.body, { marginTop: 4 }]}>
                  {ipp ? `Punkt startowy (IPP) ustawiony. Obszar: promień ok. ${radiusM} m.` : 'Dotknij mapy, aby ustawić punkt startowy (IPP).'}
                </Text>
              </View>
              <View style={{ gap: 6 }}>
                <Text style={typo.label}>Nazwa akcji</Text>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="np. Akcja Kampinos"
                  placeholderTextColor="#7A8288"
                  maxLength={40}
                  style={styles.input}
                  accessibilityLabel="Nazwa akcji"
                />
              </View>
              <BigButton label={busy ? 'Tworzenie…' : 'Utwórz akcję'} onPress={create} disabled={!canCreate || busy} />
              <BigButton label="Wróć" variant="ghost" onPress={onBack} />
            </>
          ) : (
            <>
              <View>
                <Text style={typo.h1}>{pkg.name}</Text>
                <Text style={[typo.body, { marginTop: 4 }]}>Pokaż ten kod lub QR ratownikom w terenie. Konto nie jest potrzebne.</Text>
              </View>
              <View style={styles.codeRow}>
                <View style={styles.qr}>
                  <QRCode value={pkg.invite} size={150} color={colors.text} backgroundColor="#FFFFFF" />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={typo.label}>Kod akcji</Text>
                  {pkg.code ? (
                    <Text style={styles.code} accessibilityLabel={`Kod akcji ${pkg.code.split('').join(' ')}`}>{pkg.code}</Text>
                  ) : (
                    <Text style={typo.body}>Brak internetu: kod pojawi się, gdy telefon połączy się z serwerem. Kod QR działa już teraz.</Text>
                  )}
                </View>
              </View>
              <BigButton label="Udostępnij kod" variant="secondary" onPress={share} />
              <BigButton label="Przejdź do akcji" onPress={() => onCreated(pkg)} />
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  kav: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.bg, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, padding: 20, paddingTop: 12, gap: 16,
    shadowColor: '#101820', shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: -6 }, elevation: 12,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line },
  input: { height: 60, borderRadius: radius.button, backgroundColor: colors.surface, paddingHorizontal: 16, fontFamily: fonts.bold, fontSize: 18, color: colors.text },
  ipp: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.text, borderWidth: 4, borderColor: '#FFFFFF' },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  qr: { padding: 8, borderRadius: radius.tile, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line },
  code: { fontFamily: fonts.black, fontSize: 34, letterSpacing: 4, color: colors.text },
});

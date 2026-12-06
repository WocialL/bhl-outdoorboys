import React, { useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as h3 from 'h3-js';
import BigButton from '../components/BigButton';
import StatusPill from '../components/StatusPill';
import SosButton from '../components/SosButton';
import Toast from '../components/Toast';
import AlertBanner from '../components/AlertBanner';
import HexMenu from '../components/HexMenu';
import NoteModal from '../components/NoteModal';
import TeamList from '../components/TeamList';
import SyncCard from '../components/SyncCard';
import CoverageLegend from '../components/CoverageLegend';
import CoverageMap, { CoverageMapHandle } from '../components/CoverageMap';
import { colors, fonts, radius, typo } from '../theme';
import { useRoomState } from '../state/useRoomState';
import type { CellAction, RoomPackage } from '../state/types';

type ToastState = { text: string; onUndo?: () => void };

export default function RoomScreen({ pkg, onLeave }: { pkg: RoomPackage; onLeave: () => void }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const room = useRoomState(pkg);
  const mapRef = useRef<CoverageMapHandle>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [selected, setSelected] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const snap = useMemo(() => ['48%', '90%'], []);

  const show = (t: ToastState) => {
    setToast(t);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 5000);
  };

  const failed = () => show({ text: 'Nie udało się zapisać na telefonie. Spróbuj jeszcze raz.' });

  const undoable = (text: string, pinId: string) =>
    show({
      text,
      onUndo: () => {
        room.removePin(pinId);
        setToast(null);
      },
    });

  // The toast only claims what is true: the alert is stored on this phone and will go out as soon as any link exists.
  const where = room.me ? '' : ' (bez pozycji GPS)';
  const reportPerson = () =>
    room.addPin('person').then((id) => undoable(`Zapisano: Znaleziono osobę${where}. Wyślemy, gdy tylko będzie łączność.`, id), failed);
  const reportTrace = (note: string) => {
    setNoteOpen(false);
    room.addPin('trace', note || undefined).then((id) => undoable(`Zapisano pinezkę śladu${where}`, id), failed);
  };
  const sos = () => room.addPin('sos').then((id) => undoable(`Zapisano SOS${where}. Wyślemy, gdy tylko będzie łączność.`, id), failed);
  const cancelSos = () =>
    Alert.alert('Odwołać SOS?', 'Alarm zniknie u wszystkich w akcji.', [
      { text: 'Nie', style: 'cancel' },
      {
        text: 'Odwołaj SOS',
        style: 'destructive',
        onPress: () => room.cancelSos().then(() => show({ text: 'SOS odwołany. Wyślemy, gdy tylko będzie łączność.' }), failed),
      },
    ]);

  const onCellPress = (id: string) => {
    if (room.cells[id]) setSelected(id);
  };
  const onCellAction = (a: CellAction) => {
    if (selected) room.markCell(selected, a);
    setSelected(null);
  };

  const topSos = insets.top + 8 + 56 + 64; // below the SOS button and its two-line hint
  const topAlert = room.sosActive ? topSos + 84 : insets.top + 8 + 56 + 24;
  const topToast = topAlert + (room.alert ? 130 : 0);
  const ha = room.stats.areaHa.toFixed(1).replace('.', ',');

  return (
    <View style={styles.root}>
      <CoverageMap
        ref={mapRef}
        center={pkg.ipp}
        res={pkg.res}
        ids={room.ids}
        cells={room.cells}
        members={room.members}
        pins={room.pins}
        me={room.me}
        trail={room.trail}
        selectedId={selected}
        controlsTop={room.sosActive ? topSos + 84 : insets.top + 150}
        bottomInset={Math.round(height * 0.48)}
        onCellPress={onCellPress}
      />

      <View style={[styles.top, { top: insets.top + 8 }]} pointerEvents="box-none">
        <StatusPill online={room.sync.online} pending={room.sync.pending} peers={room.sync.peers} />
        <View style={styles.sos}>
          <SosButton onTrigger={sos} />
          <Text style={styles.hint}>Przytrzymaj 2 s</Text>
        </View>
      </View>

      {room.sosActive && (
        <View style={[styles.mySos, { top: topSos }]} accessibilityRole="alert">
          <Text style={styles.mySosText}>Twój SOS jest aktywny</Text>
          <Pressable onPress={cancelSos} accessibilityRole="button" accessibilityLabel="Odwołaj SOS" style={styles.mySosBtn} hitSlop={4}>
            <Text style={styles.mySosBtnText}>Odwołaj</Text>
          </Pressable>
        </View>
      )}

      {room.alert && (
        <AlertBanner
          style={{ top: topAlert }}
          alert={room.alert}
          onShow={() => {
            if (room.alert!.pos) mapRef.current?.focusOn(room.alert!.pos.lat, room.alert!.pos.lng);
            room.dismissAlert();
          }}
          onDismiss={room.dismissAlert}
        />
      )}

      {toast && <Toast style={{ top: topToast }} text={toast.text} onUndo={toast.onUndo} />}

      <BottomSheet
        index={0}
        snapPoints={snap}
        backgroundStyle={styles.sheet}
        handleIndicatorStyle={{ backgroundColor: colors.line, width: 40 }}
      >
        <BottomSheetScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]}>
          <View style={styles.header}>
            <Text style={[typo.h1, { flex: 1 }]} numberOfLines={1}>{pkg.name}</Text>
            {room.code && (
              <View style={styles.codeChip} accessibilityLabel={`Kod akcji ${room.code.split('').join(' ')}`}>
                <Text style={styles.codeText}>{room.code}</Text>
              </View>
            )}
          </View>

          <View style={styles.track}>
            <View style={[styles.fill, { width: `${room.stats.coveragePct}%` }]} />
          </View>

          <View style={styles.tiles}>
            <Tile value={`${room.stats.coveragePct}%`} label="Pokrycie" />
            <Tile value={`${ha} ha`} label="Przeszukano" />
            <Tile value={room.battery === null ? '–' : `${room.battery}%`} label="Bateria" />
          </View>

          {room.gps === 'denied' && (
            <Text style={[typo.label, { color: colors.danger }]}>Brak zgody na lokalizację: pokrycie nie jest zapisywane. Włącz ją w ustawieniach telefonu.</Text>
          )}
          {room.gps === 'foreground-only' && (
            <Text style={typo.label}>GPS działa tylko przy włączonej aplikacji. Zezwól na lokalizację „zawsze”, aby zapisywać w kieszeni.</Text>
          )}

          <View style={{ gap: 12 }}>
            <BigButton label="Znaleziono osobę" onPress={reportPerson} />
            <BigButton label="Znaleziono ślad" variant="secondary" onPress={() => setNoteOpen(true)} />
          </View>

          <Section title={`Zespół (${room.members.length + 1})`}>
            <TeamList members={room.members} />
          </Section>
          <Section title="Synchronizacja">
            <SyncCard sync={room.sync} />
          </Section>
          <Section title="Legenda">
            <CoverageLegend />
          </Section>

          <BigButton label="Opuść akcję" variant="ghost" onPress={onLeave} />
        </BottomSheetScrollView>
      </BottomSheet>

      <HexMenu
        visible={selected !== null}
        cell={selected ? room.cells[selected] ?? null : null}
        onClose={() => setSelected(null)}
        onAction={onCellAction}
      />
      <NoteModal visible={noteOpen} onSave={reportTrace} onSkip={() => reportTrace('')} />
    </View>
  );
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.tile}>
      <Text style={typo.value}>{value}</Text>
      <Text style={typo.label}>{label}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 12 }}>
      <Text style={typo.h2}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  top: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  sos: { alignItems: 'center', gap: 4, width: 64 },
  mySos: {
    position: 'absolute', left: 16, right: 16, minHeight: 72, borderRadius: radius.button, backgroundColor: colors.danger,
    paddingVertical: 12, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  mySosText: { flex: 1, fontFamily: fonts.black, fontSize: 17, color: '#FFFFFF' },
  mySosBtn: { minHeight: 48, borderRadius: 12, paddingHorizontal: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  mySosBtnText: { fontFamily: fonts.black, fontSize: 16, color: colors.danger },
  hint: { fontFamily: fonts.medium, fontSize: 12, color: colors.muted, textAlign: 'center', backgroundColor: 'rgba(255,255,255,0.85)', borderRadius: 6, paddingHorizontal: 4 },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, backgroundColor: colors.bg },
  body: { paddingHorizontal: 20, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  codeChip: { backgroundColor: colors.tint, borderRadius: radius.pill, paddingHorizontal: 12, height: 36, justifyContent: 'center' },
  codeText: { fontFamily: fonts.black, fontSize: 16, letterSpacing: 2, color: colors.text },
  track: { height: 10, borderRadius: 5, backgroundColor: '#E3E8E6', overflow: 'hidden' },
  fill: { height: 10, backgroundColor: colors.primary },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, padding: 12, borderRadius: radius.tile, backgroundColor: colors.tint },
});

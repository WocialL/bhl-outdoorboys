import React, { forwardRef, memo, useImperativeHandle, useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polygon, Polyline } from 'react-native-maps';
import * as h3 from 'h3-js';
import { colors, fonts } from '../theme';
import { cellStyle } from '../coverage/colors';
import type { CellFlag, CellState, LatLng, Member, Pin } from '../state/types';

export type CoverageMapHandle = { focusOn: (lat: number, lng: number) => void };

type Coord = { latitude: number; longitude: number };

type Props = {
  center: LatLng;
  res: number;
  ids: string[];
  cells: Record<string, CellState>;
  members: Member[];
  pins: Pin[];
  me: LatLng | null;
  trail: LatLng[];
  selectedId: string | null;
  onCellPress: (id: string) => void;
};

const boundaryOf = (id: string): Coord[] => h3.cellToBoundary(id).map(([latitude, longitude]) => ({ latitude, longitude }));

const Hex = memo(function Hex({ coords, pct, flag }: { coords: Coord[]; pct: number; flag: CellFlag }) {
  const s = cellStyle({ pct, flag });
  return <Polygon coordinates={coords} fillColor={s.fill} strokeColor={s.stroke} strokeWidth={s.width} lineDashPattern={s.dash} />;
});

const CoverageMap = forwardRef<CoverageMapHandle, Props>(function CoverageMap(p, ref) {
  const map = useRef<MapView>(null);
  const coords = useMemo(() => {
    const out: Record<string, Coord[]> = {};
    for (const id of p.ids) out[id] = boundaryOf(id);
    return out;
  }, [p.ids]);

  useImperativeHandle(ref, () => ({
    focusOn: (lat, lng) =>
      map.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: 0.004, longitudeDelta: 0.004 }, 400),
  }));

  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      initialRegion={{ latitude: p.center.lat, longitude: p.center.lng, latitudeDelta: 0.014, longitudeDelta: 0.014 }}
      toolbarEnabled={false}
      onPress={(e) => {
        const { latitude, longitude } = e.nativeEvent.coordinate;
        p.onCellPress(h3.latLngToCell(latitude, longitude, p.res));
      }}
    >
      {p.ids.map((id) => (
        <Hex key={id} coords={coords[id]} pct={p.cells[id]?.pct ?? 0} flag={p.cells[id]?.flag ?? 'none'} />
      ))}

      {p.selectedId && coords[p.selectedId] ? (
        <Polygon coordinates={coords[p.selectedId]} fillColor="rgba(0,0,0,0)" strokeColor={colors.text} strokeWidth={4} zIndex={5} />
      ) : null}

      {p.members.map((m) => (
        <Marker key={m.id} coordinate={{ latitude: m.lat, longitude: m.lng }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          <View style={styles.member}>
            <Text style={styles.memberText}>{m.name[0]}</Text>
          </View>
        </Marker>
      ))}

      {p.pins.map((pin) => (
        <Marker key={pin.id} coordinate={{ latitude: pin.lat, longitude: pin.lng }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          <View style={[styles.pin, pin.kind === 'trace' ? styles.trace : styles.person]} />
        </Marker>
      ))}

      {p.trail.length > 1 && (
        <Polyline coordinates={p.trail.map((t) => ({ latitude: t.lat, longitude: t.lng }))} strokeColor="#2F6BFF" strokeWidth={4} zIndex={4} />
      )}

      {p.me && (
        <Marker coordinate={{ latitude: p.me.lat, longitude: p.me.lng }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          <View style={styles.me} />
        </Marker>
      )}
    </MapView>
  );
});

export default CoverageMap;

const styles = StyleSheet.create({
  member: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.text, borderWidth: 3, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  memberText: { fontFamily: fonts.black, fontSize: 13, color: '#FFFFFF' },
  pin: { borderWidth: 3, borderColor: '#FFFFFF' },
  trace: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFD400' },
  person: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#D93025' },
  me: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#2F6BFF', borderWidth: 4, borderColor: '#FFFFFF' },
});

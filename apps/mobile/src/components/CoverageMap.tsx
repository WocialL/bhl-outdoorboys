import React, { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GeoJSONSource, Layer, Marker } from '@maplibre/maplibre-react-native';
import * as h3 from 'h3-js';
import BaseMap, { type BaseMapHandle } from './BaseMap';
import { colors, fonts } from '../theme';
import { cellStyle } from '../coverage/colors';
import type { CellState, LatLng, Member, Pin } from '../state/types';

export type CoverageMapHandle = { focusOn: (lat: number, lng: number) => void };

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
  controlsTop?: number;
  bottomInset?: number;
  onCellPress: (id: string) => void;
};

/** H3 boundary as a closed GeoJSON ring ([lng, lat]). */
const ringOf = (id: string): [number, number][] => {
  const r = h3.cellToBoundary(id, true) as [number, number][];
  return [...r, r[0]];
};

const CoverageMap = forwardRef<CoverageMapHandle, Props>(function CoverageMap(p, ref) {
  const base = useRef<BaseMapHandle>(null);

  // Geometry depends only on the area; colours are per-feature properties recomputed when coverage changes.
  // One GeoJSON source for all hexes renders in a single draw call instead of hundreds of native views.
  const rings = useMemo(() => {
    const out: Record<string, [number, number][]> = {};
    for (const id of p.ids) out[id] = ringOf(id);
    return out;
  }, [p.ids]);

  const hexes = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: p.ids.map((id) => {
        const s = cellStyle({ pct: p.cells[id]?.pct ?? 0, flag: p.cells[id]?.flag ?? 'none' });
        return {
          type: 'Feature',
          id,
          properties: { fill: s.fill, stroke: s.stroke, width: s.width, dashed: !!s.dash },
          geometry: { type: 'Polygon', coordinates: [rings[id]] },
        };
      }),
    }),
    [p.ids, p.cells, rings],
  );

  const selected = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: p.selectedId && rings[p.selectedId]
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [rings[p.selectedId]] } }]
        : [],
    }),
    [p.selectedId, rings],
  );

  const trail = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: p.trail.length > 1
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: p.trail.map((t) => [t.lng, t.lat]) } }]
        : [],
    }),
    [p.trail],
  );

  useImperativeHandle(ref, () => ({
    focusOn: (lat, lng) => base.current?.flyTo({ lat, lng }),
  }));

  return (
    <BaseMap ref={base} center={p.center} zoom={15} me={p.me} controlsTop={p.controlsTop} bottomInset={p.bottomInset} onPress={({ lat, lng }) => p.onCellPress(h3.latLngToCell(lat, lng, p.res))}>
      <GeoJSONSource id="hexes" data={hexes}>
        <Layer id="hex-fill" type="fill" paint={{ 'fill-color': ['get', 'fill'] }} />
        <Layer id="hex-line" type="line" filter={['!', ['get', 'dashed']]} paint={{ 'line-color': ['get', 'stroke'], 'line-width': ['get', 'width'] }} />
        <Layer id="hex-line-dashed" type="line" filter={['get', 'dashed']} paint={{ 'line-color': ['get', 'stroke'], 'line-width': ['get', 'width'], 'line-dasharray': [2, 1.5] }} />
      </GeoJSONSource>

      <GeoJSONSource id="selected" data={selected}>
        <Layer id="selected-line" type="line" paint={{ 'line-color': colors.text, 'line-width': 4 }} />
      </GeoJSONSource>

      <GeoJSONSource id="trail" data={trail}>
        <Layer id="trail-line" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#2F6BFF', 'line-width': 4 }} />
      </GeoJSONSource>

      {p.pins.map((pin) => (
        <Marker key={pin.id} id={`pin-${pin.id}`} lngLat={[pin.lng, pin.lat]} anchor="center">
          <View style={[styles.pin, pin.kind === 'trace' ? styles.trace : styles.person]} />
        </Marker>
      ))}

      {p.members.map((m) => (
        <Marker key={m.id} id={`member-${m.id}`} lngLat={[m.lng, m.lat]} anchor="center">
          <View style={styles.member}>
            <Text style={styles.memberText}>{m.name[0]}</Text>
          </View>
        </Marker>
      ))}

      {p.me ? (
        <Marker id="me" lngLat={[p.me.lng, p.me.lat]} anchor="center">
          <View style={styles.me} />
        </Marker>
      ) : null}
    </BaseMap>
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

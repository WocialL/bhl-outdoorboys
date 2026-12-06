import React, { type ReactNode, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Camera, type CameraRef, Map, Marker, type MapProps, type MapRef } from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import { colors, fonts } from '../theme';
import type { LatLng } from '../state/types';

// Base map: OpenFreeMap vector tiles rendered by MapLibre. No API key, no account, no Google SDK.
// MapLibre keeps viewed tiles in its on-disk ambient cache, so an area seen once with signal still
// renders later without internet. Coverage hexes are our own GeoJSON layers and never need the network.
export const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

const MIN_ZOOM = 3;
const MAX_ZOOM = 19;
const LOCATE_ZOOM = 17;

export type BaseMapHandle = { flyTo: (p: LatLng, zoom?: number) => void };

type Props = {
  /** Initial camera position; with startAtMyLocation only a fallback until the phone knows where it is. */
  center: LatLng;
  zoom: number;
  /** Move to the phone's own position as soon as it is known and mark it (screens outside a room). */
  startAtMyLocation?: boolean;
  interactive?: boolean;
  /** Last known own position from the session, if any. The locate button falls back to the OS when null. */
  me?: LatLng | null;
  /** Distance of the zoom/locate buttons from the top of the screen. */
  controlsTop?: number;
  /** Height of whatever covers the bottom of the map (a sheet), so "center on me" lands in the visible part. */
  bottomInset?: number;
  onPress?: (p: LatLng) => void;
  ref?: Ref<BaseMapHandle>;
  children?: ReactNode;
};

/** Own position without starting tracking: cached OS fix first (instant, no GPS wake-up), then one fresh fix. */
async function locateOnce(): Promise<LatLng | null> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') return null;
  const last = await Location.getLastKnownPositionAsync({ maxAge: 120_000 });
  const l = last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
  return { lat: l.coords.latitude, lng: l.coords.longitude };
}

/** Metres between two points (equirectangular; fine for "did it move noticeably"). */
const distM = (a: LatLng, b: LatLng) => {
  const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * k) * 111_320;
};

export default function BaseMap({ center, zoom, startAtMyLocation, interactive = true, me, controlsTop = 200, bottomInset = 0, onPress, ref, children }: Props) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const [locating, setLocating] = useState(false);
  const [locateFailed, setLocateFailed] = useState(false);
  // Own position when the parent has no session fix to give (e.g. creating an action). After the locate button
  // finds it we keep following it in the foreground so the dot does not go stale.
  const [here, setHere] = useState<LatLng | null>(null);
  const watch = useRef<Location.LocationSubscription | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
    watch.current?.remove();
  }, []);

  const follow = async () => {
    if (watch.current) return;
    const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 5 }, (l) =>
      setHere({ lat: l.coords.latitude, lng: l.coords.longitude }),
    );
    if (mounted.current && !watch.current) watch.current = sub;
    else sub.remove();
  };

  // Camera moves sent before the native map has finished loading are dropped, and the cached OS position often
  // arrives that early (e.g. on the home screen once location is already allowed). Hold the latest one until then.
  const loaded = useRef(false);
  const pending = useRef<{ p: LatLng; z: number } | null>(null);
  const flyTo = (p: LatLng, z = LOCATE_ZOOM) => {
    if (!loaded.current) return void (pending.current = { p, z });
    camera.current?.easeTo({ center: [p.lng, p.lat], zoom: z, padding: { top: 0, left: 0, right: 0, bottom: bottomInset }, duration: 500 });
  };
  const onMapLoaded = () => {
    loaded.current = true;
    const t = pending.current;
    pending.current = null;
    if (t) flyTo(t.p, t.z);
  };
  useImperativeHandle(ref, () => ({ flyTo }));

  // Any cached OS position first (instant, even if old), then one fresh fix; move again only if it differs noticeably.
  useEffect(() => {
    if (!startAtMyLocation) return;
    let alive = true;
    let shown: LatLng | null = null;
    const show = (p: LatLng) => {
      if (!alive) return;
      if (!shown || distM(shown, p) > 50) flyTo(p, zoom);
      shown = p;
      setHere(p);
    };
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') return;
      const last = await Location.getLastKnownPositionAsync();
      if (last) show({ lat: last.coords.latitude, lng: last.coords.longitude });
      const cur = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      show({ lat: cur.coords.latitude, lng: cur.coords.longitude });
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [startAtMyLocation]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomBy = async (d: number) => {
    const z = (await map.current?.getZoom()) ?? zoom;
    camera.current?.zoomTo(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z) + d)), { duration: 200 });
  };

  const locate = async () => {
    if (locating) return;
    setLocateFailed(false);
    if (me) return flyTo(me);
    if (here && watch.current) return flyTo(here);
    setLocating(true);
    try {
      const p = await locateOnce();
      if (p) {
        flyTo(p);
        setHere(p);
        void follow().catch(() => {});
      } else setLocateFailed(true);
    } catch {
      setLocateFailed(true);
    } finally {
      setLocating(false);
    }
  };

  const lock: Partial<MapProps> = interactive
    ? {}
    : { dragPan: false, touchZoom: false, doubleTapZoom: false, doubleTapHoldZoom: false, touchRotate: false, touchPitch: false };

  return (
    <View style={StyleSheet.absoluteFill}>
      <Map
        ref={map}
        style={StyleSheet.absoluteFill}
        mapStyle={MAP_STYLE}
        logo={false}
        compass={false}
        touchPitch={false}
        attributionPosition={{ bottom: 8, left: 8 }}
        {...lock}
        onDidFinishLoadingMap={onMapLoaded}
        onPress={
          onPress
            ? (e) => {
                const [lng, lat] = e.nativeEvent.lngLat;
                onPress({ lat, lng });
              }
            : undefined
        }
      >
        <Camera ref={camera} minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} initialViewState={{ center: [center.lng, center.lat], zoom }} />
        {children}
        {!me && here && (
          <Marker id="here" lngLat={[here.lng, here.lat]} anchor="center">
            <View style={styles.here} />
          </Marker>
        )}
      </Map>

      {interactive && (
        <View style={[styles.controls, { top: controlsTop }]} pointerEvents="box-none">
          <View style={styles.group}>
            <Pressable style={styles.btn} onPress={() => zoomBy(1)} accessibilityRole="button" accessibilityLabel="Przybliż mapę" hitSlop={4}>
              <Text style={styles.glyph}>+</Text>
            </Pressable>
            <View style={styles.sep} />
            <Pressable style={styles.btn} onPress={() => zoomBy(-1)} accessibilityRole="button" accessibilityLabel="Oddal mapę" hitSlop={4}>
              <Text style={styles.glyph}>−</Text>
            </Pressable>
          </View>
          <Pressable
            style={[styles.group, styles.btn, locateFailed && styles.failed]}
            onPress={locate}
            accessibilityRole="button"
            accessibilityLabel={locateFailed ? 'Brak lokalizacji. Spróbuj ponownie' : 'Pokaż moją lokalizację'}
            hitSlop={4}
          >
            {locating ? <ActivityIndicator color={colors.text} /> : <LocateIcon color={locateFailed ? colors.danger : '#2F6BFF'} />}
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** Crosshair drawn with views (no icon font dependency). */
function LocateIcon({ color }: { color: string }) {
  return (
    <View style={styles.icon}>
      <View style={[styles.ring, { borderColor: color }]} />
      <View style={[styles.dot, { backgroundColor: color }]} />
      <View style={[styles.tick, styles.tickV, { top: 0, backgroundColor: color }]} />
      <View style={[styles.tick, styles.tickV, { bottom: 0, backgroundColor: color }]} />
      <View style={[styles.tick, styles.tickH, { left: 0, backgroundColor: color }]} />
      <View style={[styles.tick, styles.tickH, { right: 0, backgroundColor: color }]} />
    </View>
  );
}

/** Circle of `radiusM` metres around `c` as a GeoJSON polygon (MapLibre has no metric circle primitive). */
export function circlePolygon(c: LatLng, radiusM: number, steps = 64): GeoJSON.Feature<GeoJSON.Polygon> {
  const dLat = radiusM / 111_320;
  const dLng = dLat / Math.cos((c.lat * Math.PI) / 180);
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([c.lng + dLng * Math.cos(a), c.lat + dLat * Math.sin(a)]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

const BTN = 52;
const styles = StyleSheet.create({
  controls: { position: 'absolute', right: 16, gap: 12, alignItems: 'center' },
  here: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#2F6BFF', borderWidth: 3, borderColor: '#FFFFFF' },
  group: {
    width: BTN, borderRadius: 14, backgroundColor: '#FFFFFF', overflow: 'hidden',
    shadowColor: '#101820', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  btn: { width: BTN, height: BTN, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  failed: { borderWidth: 2, borderColor: colors.danger },
  sep: { height: 1, backgroundColor: colors.line, marginHorizontal: 8 },
  glyph: { fontFamily: fonts.black, fontSize: 28, lineHeight: 32, color: colors.text },
  icon: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 18, height: 18, borderRadius: 9, borderWidth: 2.5 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  tick: { position: 'absolute', borderRadius: 1 },
  tickV: { width: 2.5, height: 5, left: 11.75 },
  tickH: { height: 2.5, width: 5, top: 11.75 },
});

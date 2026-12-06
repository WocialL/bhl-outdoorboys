# Hextrop mobile app (Expo / React Native)

Dev build (not Expo Go): `npm install`, then `npm run android` (see the root README for Windows notes) or `npx expo run:ios` on a Mac.

## Map

MapLibre (`@maplibre/maplibre-react-native`) with the [OpenFreeMap](https://openfreemap.org) "liberty" vector style. No API key and no Google SDK. Viewed tiles stay in MapLibre's disk cache, so an area seen once online renders offline. Hexes, the trail and markers are local GeoJSON layers that need no network.

## Layout

- `App.tsx`: fonts, restores the current room from SQLite, switches between 4 screens (no navigator)
- `src/screens/`: `JoinScreen`, `ScanQrScreen`, `CreateRoomScreen`, `RoomScreen` (map + bottom sheet)
- `src/components/`: `BaseMap` (MapLibre + OpenFreeMap), `CoverageMap` (H3 hexes, trail, markers), SOS button (2 s hold), cell menu, team, sync card, legend
- `src/coverage/colors.ts`: coverage colour scale (0% / 1-49% / 50-99% / 100%), derived from coverage, never stored
- `src/state/`: `useRoomState` (hook over `RoomSession` from `@hextrop/core`), `rooms.ts` (create/join/invite, current room)
- `src/platform/`: SQLite op store, GPS (foreground + background task), RNG, battery
- `plugins/with-short-cxx-dir.js`, `scripts/android.mjs`: Windows build workaround for the 260-character path limit

## Tests

Run the mobile tests from the repository root with `npm run test:mobile`. Run `npm run test:coverage` from the root for one combined core and mobile report at `packages/core/coverage/index.html`. A mobile-only report, when needed, is written to `apps/mobile/coverage/index.html`.

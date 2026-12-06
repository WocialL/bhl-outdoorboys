# Hextrop audit (Phase 0)

Scope: the four repos that were dropped into this folder. (The three prototype repos were later kept under `legacy/` and then deleted; they remain in git history before the commit that removed them.) Findings are what the code does today, not what the READMEs hope for.

**Verdict on the stated assumptions: they hold.** The target UI is React Native + Expo (dev build). The server does not exist yet in any language (the only backend is a throw-away Node prototype), so choosing Go contradicts nothing. The one repo that is *not* RN (`hextrop-demo`) is a Capacitor/web lab plus an iOS CoreBluetooth module, and it is the P2P reference for the next iteration. No STOP condition.

## Repos at a glance

| Folder (original) | Now at | Purpose | Stack | Role in the merge |
|---|---|---|---|---|
| `hextrop-ui` | `apps/mobile` | The **target UI**: join/scan/create screens, room screen with map, bottom sheet, SOS, cell menu | RN + Expo, `react-native-maps`, `h3-js`, `@gorhom/bottom-sheet`, `expo-camera` | Becomes the mobile app. Look and flows are frozen. |
| `hextrop-czesc3` ("osoba 3") | `legacy/hextrop-czesc3` | Use-case logic (controller), H3 coverage index, IndexedDB outbox, Node prototype server, Leaflet test UI | TS (Node 24 type-stripping), Vite, Leaflet, `h3-js`, `node:test` | Source of ideas and test scenarios. Replaced by `packages/core` + Go server. |
| `hextrop-h3` | `legacy/hextrop-h3` | Leaflet + H3 map starter, G-Set coverage, delta+varint cell codec | TS, Vite, Leaflet, `h3-js` | Seed of the cell codec (the Leaflet map is not carried over: the product is the mobile app only). |
| `hextrop-demo` | `legacy/hextrop-demo` | "Sync lab": data-mule engine, bot swarm, QR frame exchange, BLE bridge | React 18 + Tailwind + Capacitor 9, Swift `HextropBleManager` (869 lines) | Reference for the P2P iteration (GATT UUIDs, frame idea, bots). Not merged. |
| `DOCS.md` | `docs/product/DOCS.md` | Product notes: use cases, entities, frame sketch | Markdown (Polish) | Requirements source. |

Git history: `hextrop-czesc3` and `hextrop-demo` were already tracked and were moved with `git mv` (history follows via rename detection). `hextrop-ui` and `hextrop-h3` were untracked, so they have no history to preserve. Leftover empty `hextrop-demo/` shell with a locked `node_modules` is untracked and can be deleted by hand.

## 1. `hextrop-ui` (target UI)

### Screens and components

| File | What it is | Real or mock |
|---|---|---|
| `App.tsx` | Font loading, 4-route switch (`join`/`scan`/`create`/`room`), no navigator | Real |
| `screens/JoinScreen` | 6-char code input, "Join", "Scan QR", "Create" over a static map | Calls `joinByCode` = **MOCK** (700 ms sleep, fixed "Akcja Kampinos") |
| `screens/ScanQrScreen` | `expo-camera` QR scanner, parses `RoomPackage` JSON | Real camera; `parsePackage` expects plain JSON |
| `screens/CreateRoomScreen` | Name + tap-to-set IPP, shows QR and code | Code from `Math.random` (`makeCode`) = **MOCK**, nothing persisted anywhere |
| `screens/RoomScreen` | Map, status pill, SOS, bottom sheet (stats, report buttons, team, sync, legend) | Entirely driven by `useRoomState` = **MOCK** |
| `components/CoverageMap` | `react-native-maps` + one `Polygon` per H3 cell, member/pin/me markers | Real rendering; **no GPS trail yet** (DOCS.md asks for one) |
| `components/HexMenu`, `SosButton` (2 s hold), `NoteModal`, `AlertBanner`, `Toast`, `TeamList`, `SyncCard`, `StatusPill`, `CoverageLegend`, `BigButton` | Presentational | Real, props only |
| `coverage/colors.ts` | pct to colour (0 / 1-49 / 50-99 / 100, recheck dashed purple, blocked grey) | Real. Colour is derived from `pct`, never stored. Good. |
| `state/rules.ts` | `applyAutoVisit` (+10 pts per visit), `applyAction` | **Wrong model for sync**: a per-visit counter is not a CRDT (see protocol doc). Replaced by derived coverage. |
| `state/useRoomState.ts` | Seeds fake cells by ring distance, 3 fake members, a fake pin, `pending=148`, fake SOS after 8 s, battery 76 | **MOCK** |
| `state/rooms.ts` | `makeCode`, `packageToQr` (raw JSON in QR), `parsePackage`, `joinByCode` | Partly mock |

### Data models in the UI
`CellState {pct, flag: none|recheck|blocked}`, `Member {id,name,lat,lng,seenAt,via}`, `Pin {kind: trace|person|sos}`, `RoomPackage {code,name,ipp,ringK,res}`, `IncomingAlert`, `SyncInfo {online,pending,carrying[],last}`.

The UI's contract with its state layer is the return value of `useRoomState`: `ids, cells, members, pins, me, alert, stats, sync, battery, markCell, addPin, removePin, dismissAlert`. **That shape is kept**; only its insides change.

### Gaps
No GPS, no persistence, no networking, no room secret, no trail, no battery source, QR payload is unauthenticated JSON, area is a fixed disk (`ringK=12`, res 11), no way to leave cleanly (state is not stored), Polish-only strings (kept, UI copy is out of scope).

## 2. `hextrop-czesc3` (use-case logic + prototype backend)

- `src/controller.ts`: `SearchController` state machine: create/join/restore room, GPS watch, 10 s sampling, alerts with `FRESH/STALE/UNKNOWN` location status, manual overrides, peers, outbox hand-off. Good ideas: alerts never block on GPS, SOS is separate from sampling, local write acknowledged before delivery.
- `src/coverage.ts`: H3 res 10/11/12 hierarchy, `CoverageIndex` = **union of unique leaf cells** (correct CRDT), percent derived from `visited / cellToChildrenSize`, colour derived (never stored). Matches the pitfalls list.
- `src/types.ts`: events `OBSERVATION | ALERT | MANUAL`, priorities 0..3, `userId` uint16 **server-assigned**.
- `server/room-api.mjs`: in-memory Node server. `POST /api/rooms`, `/api/rooms/join`, `/api/sync` (cursor pull + batch push, dedup by event id, max 100 users / 20k events). Bearer token per user. Everything lost on restart.
- `web/*`: Leaflet harness, IndexedDB store, `room-sync.ts` HTTP poll every ~3 s.
- Tests (`node --test`): controller, coverage, H3 reality checks, rooms, storage, map path.

Problems found: `userId = users.size + 1` (server-assigned, breaks offline QR join), timestamps are phone wall-clock ms and used for peer ordering, whole GPS positions (lat/lng/accuracy) travel with every OBSERVATION event (raw track leaves the phone), 6-char code is the only secret, no rate limit, JSON on the wire (hundreds of bytes per sample), manual overrides carry only the sender's wall-clock time.

## 3. `hextrop-h3` (map starter)

`coverage.ts`: `CoverageSet` (G-Set, `merge` is idempotent/commutative) and `encodeCells/decodeCells` (sorted BigInt, delta, LEB128 varint). **This codec is the seed of the protocol's cell-set encoding.** `main.ts`: Leaflet map, draws H3 hexes, "paint" mode, simulated sync. OSM tiles need internet (offline tiles are out of scope).

## 4. `hextrop-demo` (sync lab, Capacitor)

- `lib/syncEngine.ts`: binary frame (8-byte header, 8 bytes GPS, 9 bytes per `HexDelta`), base64 for QR/BLE, data-mule outbox, `receiveP2PFrame`.
- **Pitfall present**: `HexDelta` stores `color` (derived value) and `updatedAt` (wall clock) and merges by timestamp. That is exactly the "do not store derived values / do not trust phone time" problem. The *concept* (reactive colours from coverage) is kept in the UI via derived `pct`; the storage model is not.
- `lib/botSimulator.ts`: random-walk bots that emit frames. Idea reused for the E2E bots in `packages/core/test/e2e`.
- `lib/apiSyncAdapter.ts`: POST to `/rooms/:code/sync` with a localStorage fallback; no server ever existed.
- iOS: `HextropBleManager.swift` (CBCentral + CBPeripheral, service `7A1D0001-...`, rx/tx/identity characteristics) and a Capacitor plugin. **Not RN**, so it cannot be dropped into the Expo app; it is the starting point for the native module next iteration.

## What is mocked / missing (whole project)

| Area | State today |
|---|---|
| Go server | does not exist (Node prototype only, in-memory) |
| Persistence | none server-side; IndexedDB in the web prototypes only; nothing in the RN app |
| GPS in the RN app | none (mock position `ipp + offset`) |
| Cell derivation from track | prototype samples 1 fix per 10 s, no interpolation (a walking person skips cells) |
| Identity | server-assigned small int, breaks offline join |
| Sync | JSON POST poll, cursor into a server array |
| Realtime push between phones | none |
| QR join | unauthenticated JSON blob, no secret |
| Auth | per-user bearer token from the server only |
| P2P | iOS-only experimental CoreBluetooth in the Capacitor lab |
| Offline tiles | none (out of scope) |

## Proposed monorepo layout

```
apps/mobile        RN + Expo app (the target UI, wired to real state)
packages/core      @hextrop/core: protocol codec, ops, merge/derive, geo (track to cells), sync engine, transports
docs/protocol-vectors.json  shared test vectors, run by BOTH the TS and Go suites
server             Go: rooms, sync, WebSocket hub, SQLite persistence
packages/core/test/e2e      simulated phones + E2E scenario (spawns the Go server)
legacy/            the three other repos, untouched (history preserved)
docs/              AUDIT, PROTOCOL, ARCHITECTURE, product notes
```

## Migration plan (maps to the commit stages)

1. **Audit + plan** (this commit): moves + this file.
2. **Shared protocol/core + tests**: `docs/PROTOCOL.md`, `packages/core` (codec, merge, geo, vectors), property tests.
3. **Server**: Go module, codec parity against vectors, store, REST + WS hub, rate limiting, Dockerfile/compose.
4. **Client integration**: `OpStore`, `SyncEngine`, `Transport` abstraction, HTTP/WS transport, GPS recorder, `RoomSession` facade.
5. **UI on real data**: `useRoomState` and `rooms.ts` become selectors/hooks over `RoomSession`; GPS trail added; QR carries a signed-by-secret invite.
6. **E2E + docs**: bots, two-offline-clients scenario, alert-before-coverage assertion, final report.

## Scope decision (from the team, after this audit)

There is **no dashboard and no coordinator role**. The product is the iOS/Android app only; every phone is an equal peer that shows the same map, and nothing in the UI may show invented data. The server is only a durable peer for relaying between phones when some of them have an internet connection.

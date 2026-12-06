# Architecture and decision log

## Product shape

One iOS/Android app (React Native + Expo dev build). Every phone is an equal peer. **There is no dashboard and no coordinator role**; the room creator has no special powers. The Go server is just another peer with durable storage that relays between phones when some of them have internet. Nothing in the UI is simulated: members, alerts, battery, sync state all come from real local or received data.

```
apps/mobile ──uses──> packages/core ──speaks──> server (Go, SQLite)
   Expo UI            protocol, merge,           rooms, HTTP+WS relay,
   SQLite, GPS        GPS->cells, sync engine    rate limits, persistence
                      Transport interface  <── future: native BLE/Multipeer/Nearby module
```

## Resilience properties (what this is built for)

| Crisis constraint | How it is handled |
|---|---|
| No cloud / no cell coverage | Local-first. All state is derived from an op log in on-device SQLite. Rooms can be created and joined offline (invite in QR carries the secret and area). App reopens straight into the action with no network. |
| Unstable links | Every op is idempotent; sync is by version vector, so interrupted transfers resume exactly where they stopped. Reconnect with capped exponential backoff. |
| Minimal transfer | Only H3 cells (delta+varint, about 2-3 bytes per cell), never GPS tracks. Alerts are about 30-60 bytes. Presence at most once a minute. Standing still produces no data. |
| Battery | No polling loop on the WebSocket; GPS uses a 5 m distance filter, so a stationary phone is not woken; bulk ops are batched; presence is rate limited. |
| Priority | Alerts (SOS, person found, trace) travel in their own frame and overtake any queued coverage, on the phone and on the server (E2E test proves it: alert delivered with 0 of 72 pending cover ops). |
| False data | Every op carries an HMAC tag from the room secret; outsiders cannot inject. GPS fixes worse than 30 m, impossible speeds and long gaps are not turned into coverage. Alerts can be withdrawn (RESOLVE). |

## Decisions (simpler option chosen when ambiguous)

| Decision | Reason |
|---|---|
| SQLite on the server, not Postgres | `docker compose up` stays one container; the store is a small interface, swapping is local to `server/internal/store`. Pure Go driver, no cgo. |
| HMAC with a shared room key instead of per-user signatures | 8-byte tags keep BLE frames tiny. Cost: members can impersonate each other (documented in PROTOCOL.md section 10). |
| Shared `@siatka/core` in TypeScript, Go only validates and relays | Merge logic is needed on phones; the server never derives state. This avoids a second implementation of merge. Cross-language parity is guaranteed for what both implement (codec, tags, frames; the server does not interpret H3 cells, phones validate them) by `docs/protocol-vectors.json`. |
| Coverage leaf = H3 res 12, display = res 11 (7 children) | Matches the UI's existing 25 m cells; percentages are derived from 7 sub-cells. Pentagons are approximated. |
| Visibility radius 10 m, interpolation every 5 m | One fix per 10 s is about 14 m of walking; without interpolation most cells on the way would be missed. |
| Raw track never stored in ops. The blue trail on the map is kept in memory on the phone | Privacy and size. It is lost on app restart (could be persisted locally later; still never transmitted). |
| Room code is a lookup on the server, QR is the strong path | A 6-char code is weak; it is rate limited (token bucket per IP plus global). Offline joining needs the QR. |
| Server-side presence is only the latest record per author | A track must not be reconstructible from server data. |
| WebSocket primary, HTTP long-poll style fallback transport implemented (`HttpTransport`) | Some networks block WS; both use the same frames. |
| Expo dev build, `expo-location` task for background GPS | No Expo Go (native location task). iOS needs "Always" permission for pocket tracking; it falls back to foreground-only and tells the user. |

## Extension points for the P2P iteration

`packages/core/src/sync/transport.ts`: `Transport` produces `Link`s and exchanges opaque byte frames. A native BLE module only has to implement it: for each connected peer call `linkUp(link)`, forward received bytes with `frame(link, bytes)`, and implement `link.send` (fragmenting to the MTU below `maxFrame`). The engine already: sends `SYNC(vector)` on `peer` links, answers with exactly the ops the peer lacks, sends alerts first, and forwards nothing it does not own the semantics of. Unknown op types are carried verbatim, so old phones relay new features. Flooding alerts is then "send urgent ops on every link" using the existing `notifyLocalOp` path plus relay on receive (not implemented: the engine does not yet re-broadcast received ops to other peer links).

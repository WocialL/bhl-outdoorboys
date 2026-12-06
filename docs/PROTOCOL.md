# Hextrop Sync Protocol v1

Status: normative for iteration 1. Keywords MUST/SHOULD/MAY are used in the RFC 2119 sense.
Reference implementations: `packages/core` (TypeScript, everything) and `server/internal/proto` (Go, the relay subset: invite, keys, op/presence/frame codec and tags; it does not interpret cells). Shared test vectors: `docs/protocol-vectors.json` (both suites run the parts they implement; a Swift/Kotlin port of the phone side MUST pass all of them).

A transport (HTTP, WebSocket, Bluetooth LE) carries **opaque byte frames**. It never parses them.

## 0. Design in one paragraph

A room is a set of **ops**. An op is an immutable, authenticated record created by one device. All room state (coverage map, manual overrides, alerts) is a **pure function of the set of ops**, built only from commutative, associative, idempotent merges. Therefore any delivery order, duplication, or batching gives the same state. Devices exchange ops by comparing **version vectors** (per author: contiguous sequence number). Rescuer positions are not ops; they are ephemeral **presence** records so the durable log never contains a walking track.

## 1. Decisions and why

| Topic | Decision | Reason |
|---|---|---|
| Encoding | Hand-rolled binary: big-endian fixed ints, LEB128 varints, length-prefixed payloads | Smallest frames for BLE; trivially portable; no schema runtime on a phone. CBOR/protobuf were rejected: extra dependency and no canonical-form guarantee. |
| Identity | `author` = 8 random bytes, generated on the device **per room** at join | No server round trip, so joining offline through a neighbour's QR works. 64 random bits: collision negligible for <10^4 authors. Per-room ids prevent linking a person across rooms. |
| Op identity | `(author, seq)`; `seq` starts at 1 and increases by 1 per op, persisted before the op is used | Dedup is an exact key lookup; gaps are detectable; vectors are tiny. |
| Clocks | Lamport clock `lc` in every op. **Wall-clock time is never used to order, merge or dedup.** `t` fields are display-only. | Phone clocks are unreliable; Lamport order is causal and deterministic. Ties are broken by author bytes. |
| Coverage | Grow-only **set of H3 res-12 cells** (union) | Idempotent under duplicates. Counters (sum/max) are not safe when ops can be relayed twice. Percentages and colours are derived, never stored. |
| Manual cell state | LWW-register per res-11 cell, order `(lc, author, seq)` | Deterministic, no wall clock. |
| Alerts | Add-only set + tombstone set (2P-set). `RESOLVE` wins over any ordering. | An alert can be dismissed ("undo") without needing ordering with its creation. |
| Raw GPS | Never transmitted. Only cells, alert points and (at most once a minute) a presence point. | Privacy and size. |
| Auth | Per-op `HMAC-SHA256(macKey, rid ‖ op)` truncated to 8 bytes, key from a room secret distributed in the invite/QR | 64-bit tag keeps ops small; Ed25519 signatures (64 B) would dominate a 40-byte alert. Cost: any member can impersonate any other member (shared key). Accepted for v1, see Threat model. |
| Join code | 6 chars, only a *server-side lookup* that returns the invite. Rate limited. The QR/invite carries the real 128-bit secret. | A 6-char code is 30 bits; it must not be the only secret on an open server. Offline joins use the QR. |
| Versioning | `ver` byte in every frame; unknown op types are stored and relayed opaque; decoders ignore trailing payload bytes | Old phones must keep relaying new ops without understanding them. |

## 2. Primitives

- `u8`, `u16`, `u32`, `i32`: big-endian. `uvarint`: LEB128, max 10 bytes, **canonical** (no redundant trailing zero groups); decoders MUST reject non-canonical and values ≥ 2^64. Values used as JS numbers (seq, lc, counters) MUST be < 2^53.
- `bytes[n]`: exactly n bytes. `str`: UTF-8, length-prefixed by `uvarint` when not last.
- Coordinates: `i32` degrees × 10^7 (`E7`, ≈1 cm). Latitude ±90°, longitude ±180°; out of range is invalid.
- `cell`: H3 index as 64-bit big-endian (`bytes[8]`) when fixed, as `uvarint` inside cell sets.

### H3 index validity (no H3 library needed)

A cell of resolution `R` is valid iff: bit 63 = 0; mode bits `(c>>59)&0xF` = 1; reserved `(c>>56)&7` = 0; `(c>>52)&0xF` = R; base cell `(c>>45)&0x7F` ≤ 121; for digits `r = 1..R` (`(c >> 3*(15-r)) & 7`) value ≤ 6; for `r = R+1..15` value = 7. (Pentagon deleted-subsequence rule is not checked.)

`parent(c, R')` for R' < R: replace the resolution field by R' and set all digit bits of digits R'+1..15 to 1. Verified against `h3-js` in vectors (`cells.json`).

Each res-11 cell has exactly 7 res-12 children (pentagon parents have 6; the protocol ignores this and always divides by 7, a documented approximation).

## 3. Room invite

```
invite  = "S1." base64url_nopad( ver u8 = 1 | rid bytes[8] | secret bytes[16]
          | originLat i32 | originLng i32 | ringK u8 | res u8 | name str(rest of bytes) )
```
- `rid` and `secret` are random, created by the room creator (works offline).
- `res` MUST be 11 in v1. `ringK` = radius of the search area in display cells. Name ≤ 40 bytes.
- Derived keys (HMAC-SHA256):
  - `macKey = HMAC(secret, "hextrop/v1/mac")` (32 bytes)
  - `token = HMAC(secret, "hextrop/v1/access" ‖ rid)[0:16]` (access token for the server, hex on HTTP)

## 4. Op

```
op   = author bytes[8] | seq uvarint | lc uvarint | type u8 | plen uvarint | payload bytes[plen] | tag bytes[8]
tag  = HMAC-SHA256(macKey, rid ‖ author ‖ seq ‖ lc ‖ type ‖ plen ‖ payload  (exactly the op bytes before tag))[0:8]
```
Receivers MUST verify `tag` and drop ops that fail. `seq ≥ 1`. `plen ≤ 16384`.

`(author, seq)` is the op id. If two different ops share an id (only possible with a malicious member), every replica keeps the one with the **lexicographically smaller encoded byte string**, so replicas still converge.

### Op types

| type | name | class | payload |
|---|---|---|---|
| 1 | COVER | bulk | `n uvarint` (1..1000) , then n cells res 12, ascending, strictly increasing, encoded as `first uvarint` then `delta uvarint` (each > 0) |
| 2 | ALERT | urgent | `kind u8` (1 trace, 2 person, 3 sos) , `flags u8` (bit0 = has position), `[lat i32, lng i32]` if bit0, `t uvarint` (unix seconds, display only), `note str` (rest, ≤ 140 bytes UTF-8) |
| 3 | RESOLVE | urgent | `target_author bytes[8]`, `target_seq uvarint` |
| 4 | MANUAL | normal | `cell bytes[8]` (res 11), `mode u8` (0 clear, 1 confirmed 100%, 2 recheck, 3 blocked) |

Rules:
- **Unknown `type`**: the op MUST be stored and forwarded unchanged, and MUST NOT affect derived state.
- **Trailing bytes** after the defined fields of a known type MUST be ignored (forward-compatible extension).
- **Malformed payload of a known type** (bad cell, count out of range, bad enum): the op is still stored and relayed (it is authenticated and part of the log) but contributes nothing. Servers MAY reject it on ingress; clients MUST NOT crash.

## 5. State (normative merge)

Let `S` be the set of valid ops. Derived state:

- `cover` = union of cells of all COVER ops.
- `manual[cell]` = the MANUAL op with greatest `(lc, author, seq)` (author compared as bytes; `seq` only breaks ties of a misbehaving author) among ops for that cell. Mode 0 = no override.
- `resolved` = set of `(target_author, target_seq)` of all RESOLVE ops. `alerts` = ALERT ops whose id is not in `resolved`. (A RESOLVE may arrive before its ALERT.)

Everything is a set-union or a max over a total order, hence: for any permutation, duplication or partition into batches of the same op set, the state is identical. Property tests in `packages/core/test/convergence.test.ts` enforce it, and `vectors/state.json` pins expected outputs.

### Derived views (presentation, not wire)

For a res-11 cell `c`, `n` = number of its 12-children in `cover`. `pct = floor(100·n/7)`. Effective view with `manual[c]`:
`confirmed` → pct 100, no flag · `recheck` → `min(pct, 99)`, flag recheck · `blocked` → flag blocked · else automatic. Colour from pct: 0 unvisited; 1–49 light coverage; 50–99 partial; 100 complete. **Colours and percentages MUST NOT be stored or sent.**

## 6. Frames

```
frame = ver u8 (= 1) | kind u8 | rid bytes[8] | body
```
| kind | name | body |
|---|---|---|
| 1 | HELLO | `token bytes[16]` , `vector` |
| 2 | SYNC | `vector` , `count uvarint` , `op × count` |
| 3 | OPS | `count uvarint` , `op × count` |
| 4 | VECTOR | `vector` |
| 5 | ERROR | `code u8` (1 bad version, 2 auth, 3 rate limit, 4 malformed, 5 too large, 6 not found) , `msg str` |
| 6 | PRESENCE | `count uvarint` , `presence × count` |

`vector = n uvarint (≤ 4096) , (author bytes[8], upTo uvarint) × n` meaning "I hold ops `(author, 1..upTo)` with no gap". Peers send ops with `seq > upTo` for every author in their store (authors absent from the vector have `upTo = 0`).

Frame size: implementations SHOULD keep frames ≤ 64 KiB on IP transports. A BLE transport fragments/reassembles opaquely below this layer. Receivers MUST reject frames with unknown `ver` using ERROR code 1 (when the transport allows a reply) and ignore unknown `kind`.

### Presence (ephemeral)

```
presence = author bytes[8] | pn uvarint | lat i32 | lng i32 | acc uvarint (metres) | t uvarint (unix s, display) | nick str(len uvarint + bytes ≤ 32) | tag bytes[8]
tag      = HMAC(macKey, rid ‖ bytes before tag)[0:8]
```
Last-writer-wins per author by greatest `pn` (a counter the device increments; not time). Presence is **not** part of vectors or durable history: servers keep only the latest per author. Senders SHOULD emit presence at most once per 60 s.

## 7. Ordering of delivery (priority)

Class by type: **urgent** (ALERT, RESOLVE) > presence > **normal** (MANUAL) > **bulk** (COVER). Senders MUST put urgent ops in their own frame and send it before any bulk frame, even when the bulk backlog is larger. Servers and relays MUST forward urgent ops ahead of queued bulk data. Because delivery order never affects state, priority only affects latency.

## 8. Sync procedure

1. On link up the device sends `HELLO(token, myVector)`.
2. The peer answers `SYNC(peerVector, ops I lack)` (urgent first, then by class, then `(author, seq)`; chunked, later chunks as `OPS`).
3. The device sends every op with `seq > peerVector[author]` as `OPS`; the peer acks each with `VECTOR`. An op is **acknowledged** when `peerVector[author] ≥ seq`. Devices MUST keep ops until acknowledged and SHOULD keep them forever (they are the local database).
4. New local ops are pushed immediately as `OPS` (urgent) or after a short batching delay (bulk).
5. Every device and the server relay: an op accepted as new from one link is forwarded to all other links (urgent ops at once, bulk after the batching delay), and newer presence likewise. A link never gets back what it sent, and a device only forwards what was new to it, so floods die out. Ops therefore hop across phones that never meet directly, and a phone with internet carries its neighbours' ops to the server.

On `peer` links (BLE) both sides send `SYNC(myVector, [])` instead of `HELLO` (there is no token between members: every op is checked by its tag), followed by all presence records the device knows.

Re-delivery is harmless by construction (idempotent). Holes (op delivered before its predecessors) are tolerated; the vector only advances over contiguous prefixes, so missing predecessors are re-requested automatically.

## 9. Server HTTP/WS binding (one possible transport)

- `POST /v1/rooms` body `invite` (text) → `{ "code": "KMP842" }`. Registers the room (idempotent for the same `rid`+`secret`; 409 for the same `rid` with another secret).
- `POST /v1/join` `{ "code": "KMP842" }` → `{ "invite": "S1...." }`. Rate limited (429).
- `POST /v1/sync` header `Authorization: Bearer <token hex>`; body one frame (HELLO → SYNC, OPS → VECTOR, PRESENCE → PRESENCE with everyone's latest). `rid` is read from the frame.
- `GET /v1/ws` binary WebSocket. First client frame MUST be HELLO within 5 s, else close. Then both sides exchange frames as above; the server pushes new ops/presence live.
- `GET /healthz`.

## 10. Bluetooth LE binding (peer to peer, no internet)

Phones of one room sync directly when they are within Bluetooth range. Every phone is at once a GATT **peripheral** (advertises, runs a GATT server) and a **central** (scans, connects).

**Service.** One primary service per room:

```
serviceUuid = HMAC-SHA256(secret, "hextrop/v1/ble")[0..16), then byte 6 = (b & 0x0f) | 0x40, byte 8 = (b & 0x3f) | 0x80
```

formatted as a lowercase 8-4-4-4-12 UUID. Phones scan for exactly this UUID, so they only find phones of the same room, and the advertisement does not reveal `rid`. Two fixed characteristics:

| UUID | Direction | Properties |
|---|---|---|
| `5a7a0001-5349-4154-4b41-000000000001` (RX) | central → peripheral | write with response |
| `5a7a0002-5349-4154-4b41-000000000001` (TX) | peripheral → central | notify (CCCD `0x2902`) |

**Advertising.** Advertisement: flags + the 128-bit service UUID (21 of 31 bytes). Android also puts its 8-byte device id (the room `author`) in the scan response as manufacturer data, company id `0xFFFF`. iOS cannot advertise manufacturer data and omits it.

**Connection setup (central).** Connect, request MTU 517, discover the service, enable notifications on TX by writing `0x0100` to its CCCD. The link is open once the CCCD write succeeds (central) or is received (peripheral).

**Stream.** Each direction of a connection is a byte stream of records:

```
record = type u8 , len u32 big-endian , payload bytes[len]      len ≤ 262144
type 1 = ID     payload = 8-byte device id; MUST be the first record each side sends
type 2 = DATA   payload = one frame (section 6)
other types: ignore
```

Records are cut into chunks of at most `ATT_MTU − 3` bytes (max 512). A sender keeps one chunk in flight: the next write waits for the write response; the next notification waits for "notification sent" (Android) or "ready to update subscribers" (iOS). Receivers reassemble across chunk boundaries.

**Who connects.** A central that knows the peer's id from the scan response connects only if its own id is smaller, or if the peer has not connected to it within 8 s of first being seen. If two links to the same peer still exist after the ID exchange, both sides keep the one whose **central has the smaller id** and drop the other. A peer is reported to the sync engine only after the ID exchange. The id equal to one's own is dropped (self).

**Failure handling.** A link that has not finished the ID exchange within 20 s is dropped. A dropped address is not reconnected for 15 s (this also covers Android's GATT status 133). At most 7 links per phone. Unreachable or slow peers cost nothing: the sync engine resumes from vectors on the next link.

**Security.** BLE pairing is not used. Outsiders who find the service cannot inject anything: every op and presence record is HMAC-tagged with the room secret and verified by the receiver. Frames are not encrypted on air; positions and alerts of a room are visible to a nearby sniffer that knows the protocol (same as the server plaintext note below).

## 11. Threat model and limits

- Outsiders without the secret cannot inject ops or read via the API. 6-char code guessing is rate limited; the QR path has 128 bits.
- Any member can impersonate any member (symmetric MAC) and can spam the room; remedy in v1 is creating a new room. Per-author Ed25519 is the v2 path (new op `type` + frame `ver`).
- The server sees plaintext (positions, alerts). Use TLS in production. Payload encryption with a key derived from the secret is a v2 option.
- Wall-clock `t` values are advisory only and may be wrong.
- Cells are an estimate of visited area, not proof of search.

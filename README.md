# Siatka

Offline-first coordination of a search for a missing person: every phone records where its owner walked as H3 cells, phones share only those cells and alerts, everyone sees the same coverage map. iOS/Android only.

- `apps/mobile` Expo/React Native app. `packages/core` protocol, merge, sync engine (TypeScript). `server` Go relay + SQLite. `tools/bots` simulated phones and E2E tests. `protocol/vectors` cross-language test vectors. `legacy/` original prototypes.
- Docs: [docs/PROTOCOL.md](docs/PROTOCOL.md) (normative), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/AUDIT.md](docs/AUDIT.md).

## Run

```powershell
npm install                       # workspaces: core + bots
docker compose up --build         # server on :8080 (or: cd server; go run ./cmd/siatka-server)
npm test                          # core unit + property tests
(cd server; go test ./...)        # Go tests incl. cross-language vectors
npm run test -w @siatka/bots      # E2E: spawns the Go server, runs bot phones
npm run demo -w @siatka/bots      # two offline phones sync via a running server
```

Mobile (dev build, not Expo Go):

```powershell
cd apps/mobile
npm install
$env:EXPO_PUBLIC_SIATKA_URL = "http://<your-LAN-ip>:8080"
npx expo run:android   # or: npx expo run:ios
```

# Hextrop

Offline-first coordination of a search for a missing person: every phone records where its owner walked as H3 cells, phones share only those cells and alerts, everyone sees the same coverage map. iOS and Android app only, no dashboard. Phones near each other sync directly over **Bluetooth**, with no internet at all; the server is an optional relay between phones that have internet.

| Folder | What |
|---|---|
| `apps/mobile` | The app (Expo SDK 58 / React Native, dev build, map: MapLibre + OpenFreeMap); `modules/hextrop-ble` is the native Bluetooth module (Kotlin + Swift) |
| `packages/core` | Protocol, merge, GPS → cells, sync engine (TypeScript, used by the app); `test/` has unit, property and E2E tests |
| `server` | Go relay: checks op signatures, stores ops in SQLite, pushes them to connected phones |
| `docs` | [PROTOCOL.md](docs/PROTOCOL.md) (normative), [protocol-vectors.json](docs/protocol-vectors.json) (byte-exact examples both TS and Go tests must match), [ARCHITECTURE.md](docs/ARCHITECTURE.md), [AUDIT.md](docs/AUDIT.md) |

**Expo Go does not work.** The app uses native modules that Expo Go does not contain (MapLibre, background location, Bluetooth). You always build the app yourself (a "dev build"), as below.

---

## 1. Dependencies

### Everyone

| Tool | Version | Needed for |
|---|---|---|
| [Git](https://git-scm.com) | any | cloning |
| [Node.js](https://nodejs.org) | 22 LTS or newer | app, core, tests |
| [Go](https://go.dev/dl/) | 1.26 or newer | server and Go tests (optional if you use Docker) |
| [Docker](https://www.docker.com/products/docker-desktop/) | any | optional: run the server without installing Go |

### Android build (Windows, macOS, Linux)

1. Install [Android Studio](https://developer.android.com/studio). It brings the JDK (`jbr`) and the SDK manager.
2. In Android Studio: **Settings → Languages & Frameworks → Android SDK**
   - *SDK Platforms*: the newest Android platform.
   - *SDK Tools*: **Android SDK Build-Tools**, **Android SDK Platform-Tools**, **Android Emulator**, **NDK (Side by side) 27.1.12297006**, **CMake 3.22.1**. (Gradle downloads missing NDK/platforms on the first build, but installing them here avoids a slow first build.)
3. Environment variables (open a **new** terminal afterwards):

   **Windows (PowerShell, once):**
   ```powershell
   [Environment]::SetEnvironmentVariable('ANDROID_HOME', "$env:LOCALAPPDATA\Android\Sdk", 'User')
   [Environment]::SetEnvironmentVariable('JAVA_HOME', 'C:\Program Files\Android\Android Studio\jbr', 'User')
   [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ";$env:LOCALAPPDATA\Android\Sdk\platform-tools;C:\Program Files\Android\Android Studio\jbr\bin", 'User')
   ```
   Also enable long paths once (admin PowerShell): `Set-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem LongPathsEnabled 1`

   **macOS (`~/.zshrc`):**
   ```sh
   export ANDROID_HOME="$HOME/Library/Android/sdk"
   export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
   export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator"
   ```

   **Linux (`~/.bashrc`):**
   ```sh
   export ANDROID_HOME="$HOME/Android/Sdk"
   export JAVA_HOME="$HOME/android-studio/jbr"      # wherever Android Studio is unpacked
   export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator"
   ```
4. Check: `adb version` and `java -version` both print a version.
5. A device:
   - **Phone:** Settings → About phone → tap *Build number* 7× → Developer options → enable **USB debugging**. Connect by USB, accept the prompt, `adb devices` must list it as `device`.
   - **Emulator:** Android Studio → Device Manager → create and start a device (any recent system image).

### iOS build (macOS only)

1. **Xcode** from the App Store (newest), open it once and accept the license, then `xcode-select --install`.
2. **CocoaPods:** `brew install cocoapods` (or `sudo gem install cocoapods`).
3. Simulator: comes with Xcode. A real iPhone: plug in, trust the Mac, enable **Developer Mode** on the phone (Settings → Privacy & Security), and pick your Apple ID team in Xcode the first time (`apps/mobile/ios/Hextrop.xcworkspace` → Signing & Capabilities).

There is no way to build the iOS app on Windows or Linux locally. Use a Mac, or Expo's cloud build (`npx eas-cli build -p ios`, needs an Expo account and an Apple developer account).

---

## 2. Get the code and install

```sh
git clone https://github.com/WocialL/bhl-outdoorboys.git
cd bhl-outdoorboys
npm install                 # root: packages/core + test tooling
cd apps/mobile
npm install                 # the app
```

---

## 3. Run the app

All commands from `apps/mobile`.

### Android: development (hot reload, phone/emulator connected to the PC)

```sh
npm run android                              # one device connected
npm run android -- --device <id>             # several: id from `adb devices`
```

This builds the native app, installs it, starts it and starts Metro (the JS server). Code changes reload live. The first build takes 5–15 minutes, later ones about 1–2 minutes; if only JS changed, just keep Metro running.

**Windows note:** React Native's C++ build breaks on paths longer than 260 characters, which happens in any normal folder like `C:\Users\<name>\Documents\...`. `npm run android` handles it by building the native part in a copy at `C:\s` (change with `HEXTROP_BUILD_DIR`). JavaScript is still served from your repo folder. Nothing to do manually.

### Android: standalone APK (runs without the PC, to give to the team)

```sh
# PowerShell
$env:EXPO_PUBLIC_HEXTROP_URL = "http://<server-ip>:8080"
npm run android -- --variant release
```
```sh
# macOS/Linux
EXPO_PUBLIC_HEXTROP_URL=http://<server-ip>:8080 npm run android -- --variant release
```

The APK lands in `android/app/build/outputs/apk/release/app-release.apk` (on Windows: `C:\s\m\android\app\build\outputs\apk\release\app-release.apk`). Send the file to others; they install it by tapping it (allow "install unknown apps"). Release builds are arm64 only, which covers all phones from about the last 7 years. It is signed with the debug key: fine for testing, not for the Play Store.

### iOS (on a Mac)

```sh
npx expo run:ios                             # simulator
npx expo run:ios --device                    # a connected iPhone (pick from the list)
npx expo run:ios --configuration Release     # standalone, no Metro needed
```

### Sync without internet (Bluetooth)

Phones in the same room find each other over Bluetooth LE and exchange everything directly; each phone also passes on what it received, so data hops across the team, and a phone that has internet carries its neighbours' data to the server. Nothing to configure: open the same room on both phones and allow **Nearby devices** (Android) / **Bluetooth** (iOS) when asked. The status pill then shows e.g. "Offline, 1 obok" (1 nearby). Range is roughly 10–30 m indoors, more outdoors. The app must be open (foreground) on both phones. Needs real phones: emulators and the iOS simulator have no Bluetooth.

To test: two phones, airplane mode on, Bluetooth back on, same room (scan the QR), add a pin on one and see it on the other. Logs on Android: `adb logcat -s HextropBle`.

### Which server the app talks to

The app works fully **offline** with no server at all. To sync between phones, it needs the server address, baked in at build/bundle time:

| Situation | `EXPO_PUBLIC_HEXTROP_URL` |
|---|---|
| Phone on USB, server on this PC | `http://localhost:8080` and run `adb reverse tcp:8080 tcp:8080` |
| Phone on the same Wi-Fi | `http://<PC's LAN IP>:8080` (Windows: `ipconfig`, macOS: `ipconfig getifaddr en0`); allow port 8080 in the firewall |
| Android emulator, server on this PC | `http://10.0.2.2:8080` |
| iOS simulator, server on this Mac | `http://localhost:8080` |
| Public server | `https://your-domain` |

Set it before `npm run android` / `npx expo run:ios` / `npx expo start` (PowerShell: `$env:EXPO_PUBLIC_HEXTROP_URL = "..."`).

Plain `http://` works on both platforms, also to a bare IP: Android allows cleartext traffic (`usesCleartextTraffic`) and iOS has `NSAllowsArbitraryLoads` in `app.json`. With a domain and HTTPS later, the iOS exception can be removed.

---

## 4. Run the server

```sh
docker compose up --build                    # repo root; :8080, data in a Docker volume
```
or with Go:
```sh
cd server
go run ./cmd/hextrop-server                   # :8080, database in server/data/hextrop.db
```

Check: `curl http://localhost:8080/healthz` → `ok`.

| Variable | Default | Meaning |
|---|---|---|
| `HEXTROP_ADDR` | `:8080` | listen address |
| `HEXTROP_DB` | `data/hextrop.db` | SQLite file |
| `HEXTROP_ROOM_TTL_DAYS` | `14` | delete rooms idle this long |
| `HEXTROP_JOIN_PER_MIN` | `10` | join attempts per IP per minute |
| `HEXTROP_TRUST_PROXY` | off | `1` only behind a reverse proxy that sets `X-Forwarded-For` |

---

## 5. Tests

```sh
npm test                    # repo root: core unit + property + cross-language vectors
npm run test:e2e            # spawns the Go server, simulated phones go offline/online, checks convergence (needs Go)
npm run typecheck
cd server && go test ./...  # Go tests incl. the same vectors
```

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| `No Android connected device found` | `adb devices` shows nothing: enable USB debugging, accept the prompt on the phone, or start an emulator |
| `'adb' / 'java' is not recognized`, `gradlew` exit 9009 | environment variables from section 1 missing, open a new terminal |
| `INSTALL_FAILED_USER_RESTRICTED` | Developer options → enable **Install via USB** (some phones have this extra switch) |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | an APK signed with a different key is installed: `adb uninstall pl.hextrop.app` |
| `Filename longer than 260 characters` / `ninja: error` on Windows | use `npm run android` (not `npx expo run:android`), it builds in `C:\s` |
| White screen / `Unable to load script` in a dev build | Metro is not running or unreachable: `npm start` in `apps/mobile`, and for USB `adb reverse tcp:8081 tcp:8081` |
| App shows "offline" though the server runs | wrong `EXPO_PUBLIC_HEXTROP_URL` for your setup (table in section 3); it is baked in, so rebuild or restart Metro with `--clear` after changing it |
| Map is blank | the base map needs internet the first time an area is viewed (it is cached afterwards); hexes and your trail always show |
| Phones do not see each other over Bluetooth | Both need the room open on screen and Bluetooth on. Android: Settings → Apps → Hextrop → Permissions → **Nearby devices** → Allow, then restart the app. `adb logcat -s HextropBle` shows `peer <id> on …` when connected |
| Emulator shows California | set the emulator's location: emulator `…` → Location |

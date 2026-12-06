# Hextrail

> **Współpraca w terenie. Wspólna mapa poszukiwań. Łączność nawet bez dostępu do internetu.**

Hextrail to aplikacja mobilna na **Android i iOS**, wspierająca koordynację poszukiwań osób zaginionych. Każdy telefon rejestruje obszary odwiedzone przez ratownika za pomocą hierarchicznej siatki heksagonów **H3**. Urządzenia wymieniają informacje o pokryciu terenu i alertach, dzięki czemu uczestnicy akcji mogą korzystać ze wspólnej, aktualizowanej mapy.

Aplikację zaprojektowano zgodnie z podejściem **offline-first**. Telefony znajdujące się w pobliżu komunikują się bezpośrednio przez Bluetooth Low Energy (BLE), bez internetu. Serwer jest opcjonalnym pośrednikiem między urządzeniami, które mają dostęp do sieci. Projekt obejmuje aplikację mobilną — bez oddzielnego panelu webowego.

| Android i iOS | Offline-first | Bluetooth LE | Siatka H3 |
| :---: | :---: | :---: | :---: |
| Aplikacja natywna | Zapis i wymiana danych | Synchronizacja P2P | Wspólne pokrycie terenu |

**Expo Go nie obsługuje tego projektu.** Hextrail wykorzystuje natywne moduły MapLibre, lokalizacji w tle oraz Bluetooth, których Expo Go nie zawiera. Należy samodzielnie zbudować aplikację w trybie deweloperskim (`dev build`).

---

Nazwa projektu to **Hextrail**. Identyfikatory techniczne, ścieżki i zmienne środowiskowe zawierające `hextrop` lub `HEXTROP` są pozostałością po starej nazwie i w najbliższej przyszłości zostaną zmienione, aby zachować jednoznaczność i integralność projektu.

## Spis treści

1. [Architektura i struktura projektu](#1-architektura-i-struktura-projektu)
2. [Wymagania i przygotowanie środowiska](#2-wymagania-i-przygotowanie-środowiska)
3. [Pobranie kodu i instalacja](#3-pobranie-kodu-i-instalacja)
4. [Uruchamianie aplikacji](#4-uruchamianie-aplikacji)
5. [Synchronizacja i konfiguracja połączenia](#5-synchronizacja-i-konfiguracja-połączenia)
6. [Uruchamianie serwera](#6-uruchamianie-serwera)
7. [Testy](#7-testy)
8. [Rozwiązywanie problemów](#8-rozwiązywanie-problemów)

---

## 1. Architektura i struktura projektu

### Przepływ danych

Telefon zapisuje informacje o odwiedzonych komórkach H3. Zamiast wymieniać pełne ślady GPS, urządzenia przesyłają dane o komórkach oraz alerty. Synchronizacja może odbywać się bezpośrednio przez Bluetooth lub za pośrednictwem serwera.

```mermaid
flowchart TD
    GPS["Pozycja GPS"] --> H3["Wyznaczenie komórek H3"]
    H3 --> LOCAL["Lokalny zapis pokrycia"]
    ALERT["Alert ratownika"] --> LOCAL
    LOCAL --> MAP["Mapa pokrycia na telefonie"]
    LOCAL <--> SYNC["Silnik synchronizacji"]
    SYNC <-->|"Bluetooth LE · bez internetu"| PHONE["Inne telefony w pokoju"]
    SYNC <-->|"Internet · opcjonalnie"| RELAY["Serwer pośredniczący"]
    RELAY <--> PHONE
```

### Moduły projektu

| Katalog | Odpowiedzialność | Technologie |
| --- | --- | --- |
| `apps/mobile` | Aplikacja mobilna, ekran mapy, lokalizacja i integracja z silnikiem synchronizacji | Expo SDK 58, React Native, MapLibre, OpenFreeMap |
| `apps/mobile/modules/hextrop-ble` | Natywny moduł komunikacji Bluetooth | Kotlin, Swift |
| `packages/core` | Protokół, scalanie danych, przeliczanie GPS na komórki H3 i synchronizacja; katalog `test/` obejmuje testy jednostkowe, właściwości i E2E | TypeScript |
| `server` | Weryfikacja podpisów operacji, ich przechowywanie i przekazywanie połączonym telefonom | Go, SQLite |
| `docs` | Specyfikacja protokołu, architektury, wektory testowe i audyt | Markdown, JSON |

### Dokumentacja techniczna

- [PROTOCOL.md](docs/PROTOCOL.md) — normatywna specyfikacja protokołu.
- [protocol-vectors.json](docs/protocol-vectors.json) — przykłady wymagające identycznej reprezentacji bajtowej w testach TypeScript i Go.
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — architektura systemu.
- [AUDIT.md](docs/AUDIT.md) — audyt projektu.

---

## 2. Wymagania i przygotowanie środowiska

### Narzędzia wspólne dla zespołu

| Narzędzie | Wersja | Zastosowanie |
| --- | --- | --- |
| [Git](https://git-scm.com) | Dowolna | Klonowanie repozytorium |
| [Node.js](https://nodejs.org) | 22 LTS lub nowsza | Aplikacja, pakiet core i testy |
| [Go](https://go.dev/dl/) | 1.26 lub nowsza | Serwer i testy Go; opcjonalnie, jeśli korzystasz z Dockera |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Dowolna | Opcjonalne uruchomienie serwera bez instalacji Go |

### Wybór platformy

| System komputera | Android | iOS |
| --- | :---: | :---: |
| Windows | Lokalna kompilacja | Kompilacja w chmurze |
| macOS | Lokalna kompilacja | Lokalna kompilacja |
| Linux | Lokalna kompilacja | Kompilacja w chmurze |

### Android — Windows, macOS i Linux

#### Krok 1. Zainstaluj Android Studio

Pobierz [Android Studio](https://developer.android.com/studio). Instalacja zapewnia środowisko JDK (`jbr`) oraz menedżer SDK.

Otwórz **Settings → Languages & Frameworks → Android SDK** i zaznacz:

| Zakładka | Element |
| --- | --- |
| SDK Platforms | Najnowsza platforma Android |
| SDK Tools | Android SDK Build-Tools |
| SDK Tools | Android SDK Platform-Tools |
| SDK Tools | Android Emulator |
| SDK Tools | NDK (Side by side) **27.1.12297006** |
| SDK Tools | CMake **3.22.1** |

Gradle może pobrać brakujące platformy i NDK podczas pierwszej kompilacji. Wcześniejsza instalacja tych komponentów skraca czas pierwszego uruchomienia.

#### Krok 2. Skonfiguruj zmienne środowiskowe

**Windows — PowerShell (jednorazowo):**

```powershell
[Environment]::SetEnvironmentVariable('ANDROID_HOME', "$env:LOCALAPPDATA\Android\Sdk", 'User')
[Environment]::SetEnvironmentVariable('JAVA_HOME', 'C:\Program Files\Android\Android Studio\jbr', 'User')
[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ";$env:LOCALAPPDATA\Android\Sdk\platform-tools;C:\Program Files\Android\Android Studio\jbr\bin", 'User')
```

W razie potrzeby włącz także obsługę długich ścieżek w PowerShell uruchomionym jako administrator:

```powershell
Set-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem LongPathsEnabled 1
```

**macOS — dopisz do `~/.zshrc`:**

```sh
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator"
```

**Linux — dopisz do `~/.bashrc`:**

```sh
export ANDROID_HOME="$HOME/Android/Sdk"
export JAVA_HOME="$HOME/android-studio/jbr"
export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator"
```

Dostosuj `JAVA_HOME` do rzeczywistej lokalizacji Android Studio, jeśli została zmieniona.

Po zapisaniu zmiennych środowiskowych otwórz nowy terminal. Sprawdź konfigurację:

```sh
adb version
java -version
```

Obie komendy powinny wyświetlić informacje o wersji.

#### Krok 3. Przygotuj urządzenie

| Telefon z Androidem | Emulator |
| --- | --- |
| Otwórz **Ustawienia → Informacje o telefonie**. Stuknij 7 razy **Numer kompilacji**. W opcjach programistycznych włącz **Debugowanie USB**, podłącz telefon do komputera i zaakceptuj komunikat. | W Android Studio otwórz **Device Manager**, utwórz urządzenie wirtualne z aktualnym obrazem systemu i je uruchom. |

Sprawdź, czy urządzenie jest dostępne:

```sh
adb devices
```

Podłączony telefon powinien mieć status `device`.

### iOS — lokalna kompilacja wyłącznie na macOS

1. Zainstaluj najnowszą wersję **Xcode** z App Store, uruchom program i zaakceptuj licencję.
2. Zainstaluj narzędzia wiersza poleceń Xcode:

   ```sh
   xcode-select --install
   ```

3. Zainstaluj **CocoaPods**, wybierając jedną z metod:

   ```sh
   brew install cocoapods
   ```

   lub:

   ```sh
   sudo gem install cocoapods
   ```

4. Symulator iOS jest dostępny w Xcode.
5. Jeśli korzystasz z fizycznego iPhone'a, podłącz go do Maca, zaakceptuj zaufanie do komputera i włącz **Developer Mode** w ustawieniach prywatności i bezpieczeństwa. Przy pierwszej konfiguracji wybierz zespół powiązany z Apple ID w:

   `apps/mobile/ios/Hextrop.xcworkspace` → **Signing & Capabilities**.

Na Windows i Linux nie skompilujesz aplikacji iOS lokalnie. Alternatywą jest Mac lub usługa Expo Application Services:

```sh
npx eas-cli build -p ios
```

Kompilacja w chmurze wymaga konta Expo i konta deweloperskiego Apple.

---

## 3. Pobranie kodu i instalacja

```mermaid
flowchart LR
    A["Sklonuj repozytorium"] --> B["Zainstaluj pakiety core"]
    B --> C["Zainstaluj aplikację mobilną"]
    C --> D["Zbuduj dev build"]
    D --> E["Uruchom na urządzeniu"]
```

W terminalu wykonaj:

```sh
git clone https://github.com/WocialL/bhl-outdoorboys.git
cd bhl-outdoorboys
npm install
cd apps/mobile
npm install
```

Pierwsze `npm install` instaluje zależności pakietu core i narzędzi testowych w głównym katalogu repozytorium. Drugie instaluje zależności aplikacji mobilnej.

Jeżeli PowerShell w Windows blokuje skrypt `npm.ps1`, użyj `npm.cmd` zamiast `npm`, np. `npm.cmd install`. Nie musisz zmieniać systemowej polityki uruchamiania skryptów.

---

## 4. Uruchamianie aplikacji

Wszystkie polecenia z tej sekcji wykonuj w katalogu **`apps/mobile`**.

### Android — tryb deweloperski

Podłącz telefon lub uruchom emulator:

```sh
npm run android
```

Jeżeli podłączono kilka urządzeń, użyj identyfikatora wyświetlanego przez `adb devices`:

```sh
npm run android -- --device <id>
```

Polecenie kompiluje natywną aplikację, instaluje ją i uruchamia wraz z Metro — serwerem JavaScript. Zmiany kodu JavaScript są widoczne na bieżąco.

**Orientacyjne czasy kompilacji według dokumentacji projektu:**

| Etap | Czas |
| --- | ---: |
| Pierwsza kompilacja | 5–15 min |
| Kolejne kompilacje | ok. 1–2 min |
| Zmiana wyłącznie kodu JavaScript | Odświeżenie przez Metro |

**Windows — długie ścieżki.** Kompilacja C++ w React Native może zakończyć się błędem przy ścieżkach dłuższych niż 260 znaków. Skrypt `npm run android` automatycznie tworzy kopię natywnej części projektu w `C:\s`. Lokalizację można zmienić przez `HEXTROP_BUILD_DIR`. Metro nadal korzysta z JavaScript w oryginalnym repozytorium — nie trzeba kopiować plików ręcznie.

### Android — samodzielny plik APK

Wersja release może działać bez połączenia telefonu z komputerem i nadaje się do przekazania zespołowi do testów. Zastąp `<server-ip>` rzeczywistym adresem serwera, jeśli korzystasz z połączenia sieciowego.

**Windows — PowerShell:**

```powershell
$env:EXPO_PUBLIC_HEXTROP_URL = "http://<server-ip>:8080"
npm run android -- --variant release
```

**macOS / Linux:**

```sh
EXPO_PUBLIC_HEXTROP_URL="http://<server-ip>:8080" npm run android -- --variant release
```

| Środowisko | Lokalizacja pliku APK |
| --- | --- |
| Standardowa | `android/app/build/outputs/apk/release/app-release.apk` |
| Windows (kopia kompilacyjna) | `C:\s\m\android\app\build\outputs\apk\release\app-release.apk` |

Prześlij plik APK zaufanym członkom zespołu. Aby go zainstalować, otwierają plik na telefonie i — jeśli system o to poprosi — zezwalają na instalację aplikacji z danego źródła.

Wersja release jest ograniczona do architektury **ARM64** i podpisana kluczem debugowania. Nadaje się do testów na zgodnych urządzeniach, ale nie do publikacji w Google Play.

### iOS — macOS

| Tryb | Polecenie |
| --- | --- |
| Symulator | `npx expo run:ios` |
| Podłączony iPhone | `npx expo run:ios --device` |
| Samodzielna wersja release, bez Metro | `npx expo run:ios --configuration Release` |

---

## 5. Synchronizacja i konfiguracja połączenia

### Bluetooth — praca bez dostępu do internetu

Telefony należące do tego samego pokoju wykrywają się przez **Bluetooth LE** i bezpośrednio wymieniają dane. Każdy uczestnik może przekazywać dalej informacje otrzymane od innych urządzeń. Gdy jeden telefon odzyska internet, może przesłać dane również do serwera.

```mermaid
flowchart TD
    A["Ratownik A · offline"] <-->|BLE| B["Ratownik B · offline"]
    B <-->|BLE| C["Ratownik C · dostęp do internetu"]
    C <-->|Internet| S["Opcjonalny serwer"]
    S <-->|Internet| D["Ratownik D · online"]
```

**Najważniejsze warunki działania:**

- Oba urządzenia muszą znajdować się w tym samym pokoju.
- Bluetooth musi być włączony, a aplikacja — otwarta na ekranie obu telefonów.
- Użytkownicy muszą zaakceptować uprawnienie **Urządzenia w pobliżu (Nearby devices)** na Androidzie lub **Bluetooth** na iOS.
- Orientacyjny zasięg to **10–30 m w pomieszczeniach**, a na otwartej przestrzeni może być większy.
- Testuj na fizycznych telefonach: emulatory Androida i symulator iOS nie obsługują wymaganego połączenia Bluetooth.

Wskaźnik połączenia może wyświetlać np. **„Offline, 1 obok”**, gdy jeden uczestnik jest dostępny w pobliżu.

#### Jak przetestować BLE bez internetu?

```mermaid
flowchart LR
    A["Dwa fizyczne telefony"] --> B["Tryb samolotowy"]
    B --> C["Ponownie włącz Bluetooth"]
    C --> D["Ten sam pokój · QR"]
    D --> E["Dodaj pinezkę i sprawdź odbiór"]
```

1. Włącz tryb samolotowy na obu telefonach, a następnie ponownie włącz Bluetooth.
2. Otwórz ten sam pokój (zeskanuj kod QR).
3. Na jednym telefonie dodaj pinezkę.
4. Sprawdź, czy pojawiła się na drugim urządzeniu.

Logi modułu Bluetooth na Androidzie:

```sh
adb logcat -s HextropBle
```

### Połączenie z serwerem przez internet

Hextrail może działać bez serwera dzięki Bluetooth. Jeśli uczestnicy mają dostęp do internetu i potrzebują synchronizacji za pośrednictwem serwera, jego adres należy ustawić w zmiennej `EXPO_PUBLIC_HEXTROP_URL` **przed kompilacją lub tworzeniem pakietu JavaScript**.

| Scenariusz | Wartość `EXPO_PUBLIC_HEXTROP_URL` | Dodatkowa konfiguracja |
| --- | --- | --- |
| Telefon Android przez USB, serwer na komputerze | `http://localhost:8080` | `adb reverse tcp:8080 tcp:8080` |
| Telefon w tej samej sieci Wi-Fi | `http://<IP-komputera>:8080` | Zezwól na port 8080 w zaporze dla zaufanej sieci |
| Emulator Androida, serwer na komputerze | `http://10.0.2.2:8080` | — |
| Symulator iOS, serwer na Macu | `http://localhost:8080` | — |
| Serwer publiczny | `https://twoja-domena` | HTTPS |

Adres IP komputera sprawdzisz poleceniem:

- Windows: `ipconfig`
- macOS: `ipconfig getifaddr en0`

W PowerShell zmienną ustawisz następująco:

```powershell
$env:EXPO_PUBLIC_HEXTROP_URL = "http://<IP-komputera>:8080"
```

Ustaw ją przed `npm run android`, `npx expo run:ios` lub `npx expo start`.

W konfiguracji projektu Android dopuszcza połączenia nieszyfrowane przez `usesCleartextTraffic`, a iOS przez `NSAllowsArbitraryLoads` w pliku `app.json`. Dzięki temu podczas lokalnych testów możliwy jest także bezpośredni adres IP.

Połączenia HTTP stosuj wyłącznie w kontrolowanym środowisku testowym. W publicznej wersji aplikacji używaj HTTPS; po konfiguracji domeny można usunąć wyjątek iOS zezwalający na połączenia nieszyfrowane.

---

## 6. Uruchamianie serwera

Wybierz jedną z dwóch metod.

### Metoda A — Docker

W głównym katalogu repozytorium:

```sh
docker compose up --build
```

Serwer nasłuchuje na porcie **8080**, a dane są przechowywane w wolumenie Dockera.

### Metoda B — Go

```sh
cd server
go run ./cmd/hextrop-server
```

Serwer nasłuchuje na porcie **8080**, a baza SQLite znajduje się w `server/data/hextrop.db`.

### Sprawdzenie działania serwera

```sh
curl http://localhost:8080/healthz
```

Oczekiwana odpowiedź: `ok`. W Windows PowerShell można użyć również `curl.exe http://localhost:8080/healthz`.

### Zmienne konfiguracyjne serwera

| Zmienna | Wartość domyślna | Znaczenie |
| --- | --- | --- |
| `HEXTROP_ADDR` | `:8080` | Adres i port nasłuchiwania |
| `HEXTROP_DB` | `data/hextrop.db` | Ścieżka do pliku SQLite |
| `HEXTROP_ROOM_TTL_DAYS` | `14` | Usuwanie pokojów po określonej liczbie dni bez aktywności |
| `HEXTROP_JOIN_PER_MIN` | `10` | Limit prób dołączenia z jednego adresu IP na minutę |
| `HEXTROP_TRUST_PROXY` | Wyłączona | Ustaw `1` wyłącznie za zaufanym reverse proxy, które nadpisuje nagłówek `X-Forwarded-For` |

---

## 7. Testy

Testy jednostkowe core i aplikacji mobilnej uruchamia Vitest. Testy core obejmują też przypadki property-based i wektory protokołu. Testy E2E oraz testy serwera Go uruchamia się osobno.

| Polecenie | Co sprawdza? | Gdzie uruchomić? |
| --- | --- | --- |
| `npm test` | Wszystkie testy jednostkowe core i aplikacji mobilnej, testy property-based oraz wektory protokołu | Główny katalog |
| `npm run test:mobile` | Tylko testy jednostkowe aplikacji mobilnej | Główny katalog |
| `npm run test:coverage` | Wszystkie testy core i aplikacji mobilnej oraz raport HTML z procentem pokrycia funkcji | Główny katalog; raport: `packages/core/coverage/index.html` |
| `npm run test:e2e` | Uruchamia serwer Go, symuluje urządzenia przechodzące między trybami offline i online oraz sprawdza zbieżność danych | Główny katalog; wymagany Go |
| `npm run typecheck` | Kontrola typów pakietu core | Główny katalog |
| `npm run typecheck --prefix apps/mobile` | Kontrola typów aplikacji mobilnej | Główny katalog; wymagane zależności aplikacji |
| `go test ./...` | Testy serwera, w tym zgodność z tymi samymi wektorami protokołu | `server` |

Uruchomienie z głównego katalogu:

```sh
npm test
npm run test:mobile
npm run test:coverage
npm run test:e2e
npm run typecheck
npm run typecheck --prefix apps/mobile
cd server
go test ./...
```

---

## 8. Rozwiązywanie problemów

### Android i kompilacja

| Problem | Rozwiązanie |
| --- | --- |
| `No Android connected device found` | Uruchom `adb devices`. Włącz debugowanie USB, zaakceptuj komunikat na telefonie lub uruchom emulator. |
| `'adb' / 'java' is not recognized` lub kod zakończenia Gradle 9009 | Sprawdź zmienne środowiskowe z sekcji 2. Zamknij i ponownie otwórz terminal. |
| `INSTALL_FAILED_USER_RESTRICTED` | W opcjach programistycznych włącz **Install via USB**, jeśli telefon posiada taką opcję. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | Zainstalowana wersja APK jest podpisana innym kluczem. Jeśli możesz usunąć jej dane lokalne, odinstaluj ją poleceniem `adb uninstall pl.hextrop.app`, a następnie zainstaluj nową. |
| `Filename longer than 260 characters` lub `ninja: error` | Na Windows użyj `npm run android`, a nie `npx expo run:android`. Skrypt korzysta z krótszej ścieżki `C:\s`. |
| Biały ekran lub `Unable to load script` | Uruchom Metro: `npm start` w `apps/mobile`. Przy USB wykonaj również `adb reverse tcp:8081 tcp:8081`. |

Polecenie `adb uninstall pl.hextrop.app` usuwa aplikację wraz z jej lokalnymi danymi. W razie potrzeby zabezpiecz dane przed odinstalowaniem.

### Sieć, mapa i Bluetooth

| Problem | Rozwiązanie |
| --- | --- |
| Aplikacja pokazuje „Offline”, mimo że serwer działa | Sprawdź `EXPO_PUBLIC_HEXTROP_URL` według tabeli w sekcji 5. Po zmianie adresu przebuduj aplikację lub ponownie uruchom Metro z opcją `--clear`. |
| Mapa jest pusta | Podkład mapy wymaga internetu przy pierwszym wyświetleniu obszaru. Później jest buforowany; heksagony i ślad mogą nadal być widoczne bez podkładu. |
| Telefony nie wykrywają się przez Bluetooth | Upewnij się, że na obu telefonach jest otwarty ten sam pokój i włączony Bluetooth. Na Androidzie wybierz **Ustawienia → Aplikacje → Hextrail (lub Hextrop w starszej kompilacji) → Uprawnienia → Urządzenia w pobliżu → Zezwól** i uruchom aplikację ponownie. Log `adb logcat -s HextropBle` pokazuje `peer <id> on …` po nawiązaniu połączenia. |
| Emulator pokazuje Kalifornię | Zmień pozycję emulatora: menu `…` → **Location**. |

---

**Hextrail** — dokumentacja uruchamiania i współpracy zespołu.

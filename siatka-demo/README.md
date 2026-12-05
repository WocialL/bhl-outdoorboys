# SIATKA · Laboratorium synchronizacji

Interaktywny panel offline-first do wymiany ramek P2P przez kody QR, symulacji sąsiadów BLE i roju patroli w rzeczywistej siatce H3, scalania CRDT oraz obsługi kolejki Data Mule. Stan zapisuje się w IndexedDB, z fallbackiem do localStorage.

## Uruchomienie

```bash
npm install
npm run dev
```

Skanowanie QR wymaga zgody na kamerę i bezpiecznego kontekstu przeglądarki (HTTPS albo localhost). Wymiana QR i symulator BLE nie wysyłają danych do zewnętrznego serwera.

Hook `useDataMule` udostępnia stan oraz akcje dla mapy i logiki zdarzeń. Wersję produkcyjną buduje polecenie `npm run build`.

## Prawdziwe P2P Bluetooth na dwóch iPhone’ach (Capacitor + CoreBluetooth)

Projekt zawiera natywną aplikację iOS w folderze `ios/App` z własnym modułem `SiatkaBle` (jednocześnie `CBCentralManager` i `CBPeripheralManager`).

### Uruchomienie na Macu z Xcode

```bash
npm install
npm run ios:sync
open ios/App/App.xcodeproj
```

1. W Xcode wybierz target **App** → zakładka **Signing & Capabilities** → ustaw własny **Team** (wystarczy darmowe Apple ID).
2. Podłącz dwa iPhone’y przez USB, zbuduj i uruchom aplikację (`Cmd+R`) na obu urządzeniach.
3. Na obu iPhone’ach zaakceptuj dostęp do Bluetooth i ustaw różne ID ratownika (np. `Ratownik #1` oraz `Ratownik #2`). Po połączeniu sekcja **Bluetooth P2P** automatycznie wymienia sektory H3, alerty SOS i paczki Data Mule.

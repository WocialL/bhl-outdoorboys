# Siatka: kod UI (React Native + Expo)

Wklej do swojego projektu Expo: `App.tsx` (zastąp) i cały folder `src/`.

## Zależności

```bash
npx expo install react-native-maps react-native-svg expo-camera expo-font @expo-google-fonts/manrope react-native-safe-area-context react-native-gesture-handler react-native-reanimated
npm install @gorhom/bottom-sheet react-native-qrcode-svg h3-js
```

Dodaj do `app.json` pozwolenie na aparat (skanowanie QR):

```json
{
  "expo": {
    "plugins": [
      ["expo-camera", { "cameraPermission": "Aparat służy do skanowania kodu QR akcji." }]
    ]
  }
}
```

Potem przebuduj aplikację: `npx expo run:ios` (development build, nie Expo Go).
Na Androidzie `react-native-maps` wymaga klucza Google Maps w `app.json`.

## Struktura

- `App.tsx`: ładowanie czcionek, prosty przełącznik ekranów (bez nawigacji)
- `src/theme.ts`: kolory, zaokrąglenia, czcionki (Manrope)
- `src/screens/`: `JoinScreen`, `ScanQrScreen`, `CreateRoomScreen`, `RoomScreen` (mapa + panel)
- `src/components/`: przyciski, SOS (przytrzymanie 2 s), menu komórki, mapa z siatką H3, zespół, synchronizacja, legenda
- `src/coverage/colors.ts`: skala kolorów pokrycia (0% / 1-49% / 50-99% / 100%)
- `src/state/rules.ts`: reguły pokrycia (auto +10%, „do sprawdzenia” max 99%, ręczne 100%)
- `src/state/useRoomState.ts`: **MOCK** stanu pokoju. Tu podpina się GPS, synchronizację i dane.
- `src/state/rooms.ts`: kod 6-znakowy, paczka startowa w QR, `joinByCode` (MOCK)

## Co jest mockiem

`useRoomState` i `joinByCode` zwracają dane przykładowe. Interfejs (nazwy pól i funkcji) zostaje,
a osoba od GPS/synchronizacji podmienia ich wnętrze. `applyAutoVisit` z `rules.ts` wywołuje się co ~10 s dla
komórki, w której stoi ratownik.

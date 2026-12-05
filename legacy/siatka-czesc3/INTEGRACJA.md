# SIATKA — osoba 3: logika przypadków użycia

Gotowy moduł TypeScript, niezależny od Reacta i biblioteki mapy.
To prototyp hackathonowy, nie gotowy system ratunkowy. Nie wysyła zgłoszeń do służb.

## 1. Uruchom testy

1. Rozpakuj archiwum. Dla wersji 3 używaj aktualnego README.md do uruchamiania mapy.
2. W Visual Studio Installer wybierz Modyfikuj -> Node.js development. W Visual Studio 2022 wybierz File -> Open -> Folder i wskaż siatka-osoba3-v3.
3. Zainstaluj Node.js 24+ (jeżeli go nie masz).
4. W terminalu: npm test.
5. Uruchom wcześniej npm.cmd install. Testy sprawdzają też rzeczywiste H3 i emulator IndexedDB.
6. Wybierz View -> Terminal (lub kliknij prawym przyciskiem package.json i uruchom skrypt start). Wpisz npm.cmd start, aby uruchomić mapę. Stary schemat bez mapy: npm.cmd run start:schemat.

## 2. Dodaj do wspólnego repozytorium

Uzgodnij framework z zespołem. Skopiuj src/types.ts, src/controller.ts, src/browser.ts, src/coverage.ts i src/h3-grid.ts
do np. src/features/search/. W projekcie frontendowym zainstaluj:
npm install h3-js
Jeśli TypeScript nie pozwoli na importy z rozszerzeniem .ts,
w projekcie bundlowanym ustaw allowImportingTsExtensions i noEmit
lub dostosuj rozszerzenia importów do przyjętej konwencji zespołu.

## 3. Stwórz jedną instancję kontrolera

Przykład (zmień ścieżki, adres API oraz adaptery na te od zespołu):

```ts
import { latLngToCell, h3Grid } from "./h3-grid.ts";
import type { Outbox, Session } from "./types.ts";
import { SearchController } from "./controller.ts";
import { browserGps, browserSession, httpRooms, bindNetwork } from "./browser.ts";
// Funkcje z modułu osoby 4:
// import { offlineOutbox, verifiedOfflineJoin } from "../offline";

export function setup(offlineOutbox: Outbox, verifiedOfflineJoin: (invitation:string,nickname:string)=>Promise<Session>) {
  const controller = new SearchController({
    rooms: httpRooms("/api", verifiedOfflineJoin),
    sessions: browserSession,
    outbox: offlineOutbox,
    gps: browserGps,
    cell: latLngToCell,
    grid: h3Grid,
    online: navigator.onLine
  });
  const unbind = bindNetwork(controller);
  return { controller, dispose(){ unbind(); controller.destroy(); } };
}
```

Adaptery offlineOutbox i verifiedOfflineJoin nie są zawarte w tym module:
musi je dostarczyć osoba 4. Na potrzeby własnych testów użyj fixture z tests.
Wywołaj await controller.restore() na starcie; nie uruchamiaj GPS bez wiedzy użytkownika.
Kontroler powinien powstać raz, a nie przy każdym renderze Reacta.
Przy zamykaniu interfejsu wywołaj dispose().

## 4. Funkcje, które osoba 2 wywoła z interfejsu

| Przycisk / ekran | Metoda |
|---|---|
| Utwórz pokój | await controller.createRoom(name, nickname, lat, lng) |
| Dołącz kodem | await controller.joinRoom(code, nickname) |
| QR: zeskanowana treść | await controller.joinInvitation(payload, nickname) |
| Rozpocznij poszukiwanie | controller.startTracking() |
| Zakończ zapis GPS | controller.stopTracking() |
| Znaleziono ślad | await controller.alert("TRACE_FOUND", note) |
| Znaleziono osobę | await controller.alert("PERSON_FOUND", note) |
| SOS | bindSosHold(button, () => controller.alert("RESCUER_SOS"), handleError) |
| Zatwierdź sektor | await controller.manual(h3, "CONFIRMED") |
| Wymaga sprawdzenia | await controller.manual(h3, "RECHECK") |
| Niedostępny | await controller.manual(h3, "INACCESSIBLE") |
| Powrót do automatu | await controller.manual(h3, "AUTO") |
| Wyjdź | await controller.leaveRoom() |

Każdą operację asynchroniczną wywołuj w try/catch. Wyświetl błąd i pozwól ponowić.
Sukces alert() oznacza zapis lokalny, nie dostarczenie. Nie pokazuj „pomoc w drodze”.
Po powrocie do pokoju pobierz jego stan od osób 1 i 4.

React:
```tsx
const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
// state.session, state.lastPosition, Object.values(state.peers), state.alerts
// state.localPending = identyfikatory zdarzeń utworzonych przez bieżącą sesję kontrolera
```
Dla SOS w React użyj ref do button i bindSosHold w useEffect, zwracając funkcję sprzątającą.
Nie dodawaj równocześnie onClick wysyłającego SOS.

## 5. Kontrakt z osobą 1 (API; propozycja, nie wdrożony backend)

POST /api/rooms — {name, nickname, originLat, originLng} -> Session
POST /api/rooms/join — {code, nickname} -> Session
POST /api/sync — transport osoby 4, zdarzenia z typami z types.ts.
Session:
```json
{"room":{"id":"uuid-pokoju","joinCode":"KMP842","name":"Kampinos","originLat":52.3,"originLng":20.7,"h3Resolution":11},"userId":14,"nickname":"Ania"}
```
- ID uczestnika unikatowe w pokoju; klucz bazy (room_id, user_id).
- ID zdarzenia jest globalnie unikatowe; deduplikacja po id (np. UUID).
- Wszystkie timestampy w kontrakcie TypeScript w milisekundach Unix, nie sekundach.
  Osoba 4 może kodować w swoim protokole transportowym inaczej, ale musi odkodować.
- Pozycja w alercie może być null. Nie wymyślamy koordynatów.
- Wymagaj uwierzytelnienia sesji i autoryzacji dostępu do pokoju.
- Do widoku sektorów dostarcz mapie aktualny stan pokrycia oraz manualne korekty.
- Zdarzenie GPS nie jest dowodem, że cały obszar został przeszukany.

## 6. Kontrakt z osobą 4 (offline)

Outbox.enqueue(event): resolve WYŁĄCZNIE po trwałym i idempotentnym zapisie.
Outbox.requestSync(): próba przesłania przez dostępny transport. Implementacja
musi obsłużyć równoległe wywołania, retry/backoff, priorytety i potwierdzenia.
Wyszukaj brakujące zdarzenia, deduplikuj po id, nie usuwaj po samym Bluetooth.
Po potwierdzeniu serwera: controller.acknowledge(roomId, ids).
Nadchodząca pozycja: controller.receivePeer(roomId, peer).
Nadchodzący alert: controller.receiveAlert(event).
Zsynchronizowane unikalne liście H3 12 przekaż do controller.receiveCoverage(roomId, leaves). Po restarcie odtwórz je z trwałego magazynu.
Osoba 2 odczytuje controller.getSectorCoverage(h3) i reaguje na state.coverageVersion.
Manualny status zastosuj przez displayCoverage(auto, mode) z coverage.ts. Manualne zatwierdzenie nie dodaje sztucznych wizyt w dzieciach.
Po restarcie odtwórz kolejkę i alerty z trwałego magazynu; localPending kontrolera
nie stanowi autorytatywnego backlogu z poprzednich uruchomień.

QR: sam kod 6 znaków nie wystarcza do dołączenia bez serwera. Zaproszenie offline
musi zawierać zweryfikowaną paczkę pokoju i unikalny identyfikator uczestnika.
Uzgodnij przydział zarezerwowanej puli ID przez koordynatora lub identyfikatory
tymczasowe UUID z późniejszym mapowaniem. Moduł oczekuje poprawnego uint16.
Nie wybieraj losowo krótkiego ID bez procedury rozwiązywania kolizji.

Priorytet: 3 SOS, 2 osoba, 1 ślad, 0 pozycja/pokrycie/manual.
Wydziel zdarzenia OBSERVATION (próbka lokalna co 10 s), ALERT i MANUAL.
publishPosition=true oznacza propozycję rozesłania pozycji nie częściej niż 60 s;
alert zawsze ma osobny priorytet. Kompresja jest zadaniem osoby 4.

## 7. Uzgodnić z osobą 1 i 2: pokrycie

H3 10/11/12 to trzy poziomy (średnie długości krawędzi 75,9 / 28,7 / 10,8 m).
Próbka musi być aktualna do 30 s, każda aktualna próbka z podaną dokładnością jest zapisywana; accuracy <=12 m dla zaliczenia liścia (konfigurowalny próg demo).
OBSERVATION zawiera h3 średniego sektora oraz leafH3 (H3 12 lub null).
Pokrycie = 100 * unikalne odwiedzone liście / cellToChildrenSize(sektor,12).
Aktualizacja jest inkrementalna i idempotentna. Gradient RGB ma punkty 0/25/60/100%: jaskrawy zielony, ciemny zielony, pomarańczowy, czarny.
100% automatyczne oznacza wszystkie odwiedzone liście, a nie potwierdzone przeszukanie. Wyświetl status manualnego zatwierdzenia osobno.
Manualne zatwierdzenie 100%; RECHECK blokuje pełne pokrycie; niedostępny oznacz osobnym stylem.
Przy CRDT licznik per uczestnik łączony max-per-user albo unia unikalnych obserwacji;
nie dodawaj ślepo sum po każdej synchronizacji. Bitmapa może reprezentować
unikalne sektory lub podsektory, nie wielopoziomowy wynik bez dodatkowych danych.

## 8. Scenariusz prezentacji i testów integracyjnych

1. Stwórz pokój, przekaż kod drugiemu urządzeniu.
2. Dołącz na drugim telefonie. Dostęp do GPS: HTTPS lub lokalne localhost.
3. Uruchom śledzenie i wykonaj krótki ruch. Sprawdź nowe heksagony co 10 s.
4. Wyłącz Internet, zachowaj GPS, sprawdź trwałą kolejkę.
5. Wciśnij SOS 1 s (brak alertu), następnie >=2 s (jeden alert).
6. Wyłącz GPS/odmów zgody: alert musi mieć UNKNOWN lub STALE i zostać zapisany.
7. Przywróć połączenie; przetestuj ACK, ponowne wysłanie i brak duplikatów.
8. Odśwież aplikację offline (wymaga service workera) i sprawdź sesję oraz kolejkę.
9. Pokaż starą pozycję innego ratownika z czasem, nie jako bieżącą.
10. Oznacz budynek RECHECK, a następnie zatwierdź ręcznie.

## 9. Ograniczenia prototypu

- Testy jednostkowe sprawdzają logikę na adapterach testowych; nie wykonują prawdziwego GPS, API, IndexedDB, H3 ani BLE.
- Browser GPS wymaga zgody i bezpiecznego kontekstu. Przeglądarka może zatrzymać GPS i zegary w tle lub po zablokowaniu ekranu. Produkcja wymaga natywnego śledzenia i walidacji terenowej.
- navigator.onLine daje wskazówkę, nie potwierdza Internetu ani kontaktu z serwerem.
- Web Bluetooth nie zapewnia automatycznej wymiany telefon–telefon na wszystkich urządzeniach; przewidź natywny moduł lub uczciwie oznaczoną symulację/QR.
- Dane lokalizacji wymagają autoryzacji uczestników, szyfrowania transportu, ustalonej retencji i ochrony dostępu. Nie umieszczaj prawdziwych danych zaginionych na publicznym demo.
- W rzeczywistej akcji SOS w tej aplikacji nie zastępuje alarmowania służb; nie ma gwarancji dostarczenia bez łączności.

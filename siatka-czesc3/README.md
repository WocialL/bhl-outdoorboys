# SIATKA — osoba 3, wersja 5: rysowanie tras, siatka i GPS

## Visual Studio 2022: uruchomienie
1. Zatrzymaj v4 w terminalu Ctrl+C. Rozpakuj v5 do nowego folderu.
2. File -> Open -> Folder; wskaż folder siatka-osoba3-v5 z package.json.
3. View -> Terminal. Wpisz:
   npm.cmd install
   npm.cmd test
   npm.cmd start
4. Otwórz http://localhost:3000. Vite ma już regułę ignorowania .vs.
5. Wybierz nick, tryb, nazwę akcji i Utwórz pokój. Możesz wskazać IPP aktualną lokalizacją;
   domyślnie IPP to przykładowy punkt w okolicy Kampinosu.
6. Otwórz tę samą stronę w innym profilu przeglądarki (np. Edge normalnie i Chrome
   incognito). Wpisz inny nick oraz kod pokoju. Upewnij się, że oba okna są w tym
   samym trybie (testowym lub GPS), bo pokoje testowe są odseparowane.
7. Obie osoby widzą listę uczestników. W trybie GPS kliknij Rozpocznij GPS i zezwól
   na lokalizację. Pierwsza świeża próbka zapisuje się od razu, kolejne co ok. 10 s. Ruch nie jest wymagany, ale do zaliczenia najmniejszej komórki potrzebna jest dokładność do 12 m.
   Synchronizacja jest wykonywana po zapisie i co ok. 3 sekundy przy dostępnej sieci.
8. Po zakończeniu Ctrl+C. UWAGA: prototypowy serwer trzyma pokoje w pamięci;
   po restarcie trzeba utworzyć nowy pokój, choć lokalne zdarzenia pozostają w IndexedDB.
   Gdy pojawi się komunikat o wygasłej sesji, opuść stary pokój i utwórz/dołącz do nowego.

## Test dwuosobowy bez GPS
- W obu oknach wybierz Tryb testowy. Ania tworzy pokój, Bartek dołącza kodem.
- Ania wybiera Dodaj 14 punktów testowych. Wspólne pokrycie powinno wzrosnąć do 14.
- Bartek wybiera Dodaj 14 punktów testowych. Jego ślad zawiera 10 nowych komórek
  i 4 odwiedzone wcześniej przez Anię. Po synchronizacji oba okna pokażą 24
  unikalne komórki, nie 4 ani 28. Każdy widzi inną pozycję i swój ślad.
- Pokaż cały zespół / obszar: dopasowuje mapę do pozycji oraz odwiedzonych komórek.
- Kliknij heksagon, Pokaż podsektory, aby obejrzeć poziomy H3 10/11/12.
- Odśwież jedno okno: sesja tej karty oraz zapisane zdarzenia powinny wrócić.

## Samodzielne rysowanie ścieżki (NOWE)
1. Wybierz Tryb testowy, utwórz pokój i wpisz nick.
2. W panelu Rysowanie trasy testowej kliknij Rysuj trasę.
3. Kliknij kolejne miejsca na mapie (minimum dwa). Pojawi się różowy,
   przerywany szkic. Cofnij punkt pozwala usunąć ostatni punkt.
4. Kliknij Zapisz i przejdź trasę. Algorytm uzupełni odcinki sztucznymi
   punktami co około 6 m i zapisze ślad z dokładnością testową 5 m.
5. W drugiej przeglądarce dołącz tym samym kodem w trybie testowym.
   Narysuj inną trasę. Własna ścieżka jest niebieska, pozostałych fioletowa.
   Oba okna po synchronizacji będą miały unię odwiedzonych komórek.
   Limit jednej rysowanej trasy: 1000 próbek (~6 km).
6. Użyj przycisków Duże / Średnie / Małe, by zachować wybrany poziom podczas
   przybliżania. Auto zmienia rozdzielczość H3 wraz z zoomem.
   Przesuwanie mapy nie zmienia współrzędnych ani indeksów komórek.
   Przy rozległym widoku limit 3000 poligonów zapobiega zawieszaniu mapy.
7. W trybie GPS obok dokładności zobaczysz, czy aktualny punkt został
   zapisany i zaliczony. Kliknij Pokaż mój najmniejszy heksagon. Dokładny
   nieruchomy GPS zalicza ten jeden liść (100%), nie cały średni/duży sektor.
   Niedokładny GPS zapisuje trasę, ale nie oznacza fałszywie komórki jako odwiedzonej.

## Test na dwóch komputerach w bezpiecznej prywatnej sieci
W celu demonstracji wyłącznie na sztucznych danych uruchom npm.cmd run start:lan
zamiast npm.cmd start. Na serwerze sprawdź ipconfig, skopiuj IPv4 karty Wi-Fi.
Drugi komputer w tej samej prywatnej sieci otwiera http://TWÓJ_IP:3000.
Może być wymagane zezwolenie zapory dla sieci prywatnej. Nie wystawiaj serwera
deweloperskiego publicznie. Rzeczywisty GPS na zdalnym telefonie wymaga bezpiecznego
kontekstu HTTPS lub aplikacji natywnej. HTTP w LAN jest tylko do symulacji.

## Pokrycie to suma, a nie przecięcie
Jeśli A odwiedził {1,2,3}, B odwiedził {3,4,5}, to wspólny stan to {1,2,3,4,5}.
Liczymy unikalne liście H3 12 i ich rodziców na poziomach 11 i 10.
Synchronizacja przesyła unikalne zdarzenia i łączy liście przez unię zbiorów.
Nawet gdy ta sama komórka pojawi się ponownie, licznik nie wzrośnie.
Siatka wyznaczana jest z geograficznych granic widoku, ze stałymi indeksami H3, a nie z ruchomego koła wokół środka. Przy zbyt dużym oddaleniu aplikacja pokazuje odwiedzone komórki i prosi o przybliżenie. Przycisk Pokaż cały
zespół / obszar dopasowuje widok do znanych punktów i komórek.
GPS to estymacja odwiedzenia obszaru, nie dowód całkowitego przeszukania.

## Jak przekazywane są dane?
W wersji demonstracyjnej vite.config.ts podłącza server/room-api.mjs. Klient
web/room-sync.ts tworzy pokój, dołącza kodem, zapisuje sesję i synchronizuje.
1. Kontroler przekazuje zdarzenie do Outbox.enqueue.
2. IndexedDB zapisuje dane zanim obiecana operacja się zakończy.
3. POST /api/sync przesyła własne niepotwierdzone zdarzenia z tokenem pokoju.
4. Serwer odrzuca obce identyfikatory i deduplikuje własne; zwraca zdarzenia
   od wskazanego kursora oraz listę uczestników z ich ostatnimi pozycjami.
5. Klient zapisuje otrzymane dane i wywołuje receiveCoverage, receivePeer,
   receiveAlert oraz acknowledge. Połączenie nie jest wymagane do lokalnego zapisu.

Uwaga: serwer prototypu przechowuje dane w RAM. Potwierdzenie nie jest trwałym
potwierdzeniem docelowej bazy. Nie usuwa się lokalnych zdarzeń po potwierdzeniu.
Serwer ma demonstracyjne limity 100 osób i 20 000 zdarzeń na pokój.

## Co zachowujesz i przekazujesz?
- src/controller.ts: zachowaj — logika osoby 3, GPS, pokoje, alerty, stan.
- src/coverage.ts, h3-grid.ts i id.ts: zachowaj — hierarchia, unia liści i gradient.
- src/types.ts: zachowaj i uzgodnij razem z osobami 1, 2, 4.
- src/browser.ts: zachowaj przy aplikacji webowej; wymień adapter GPS na natywny
  tylko wtedy, gdy zespół wybierze natywną platformę.
- web/room-sync.ts: adapter do przeglądarkowego prototypu. Osoba 1 uzgadnia API,
  osoba 4 zastępuje lub rozszerza synchronizację o P2P i trwałe potwierdzenia.
- web/storage.ts: demonstracyjny adapter IndexedDB, przekazać osobie 4.
- web/viewport-grid.ts: logika warstwy H3 dla osoby 2.
- web/test-path.ts: generator sztucznych tras tylko do testów/demo.
- web/main.ts, web/style.css, index.html: podpięcie demonstracyjnego UI. Osoba 2
  może wykorzystać, ale przy własnym UI zastąpi te pliki.
- server/room-api.mjs: tymczasowy backend, przekazać osobie 1 jako przykład
  kontraktu i testów. Zastąpi docelowe API i bazę.
- vite.config.ts: zachowaj ignorowanie .vs, usuń plugin tymczasowego serwera
  kiedy właściwy backend będzie dostępny; skonfiguruj proxy lub endpoint.
- tests/: ZACHOWAJ w repozytorium! Zmień testy integracyjne, gdy zmienią się
  kontrakty. Testy są uruchamiane przez npm test i nie trafiają do przeglądarkowego
  bundle produkcyjnego. Nie kopiuj node_modules, .vs, dist ani realnych danych.
- demo/: opcjonalny stary schemat bez mapy. Można odłączyć; nie jest potrzebny
  do docelowej aplikacji. INTEGRACJA.md zawiera dodatkowe wcześniejsze kontrakty.

## Właściwa integracja
Nie budujcie 4 aplikacji. Uzgodnijcie types.ts, zwłaszcza roomId, userId,
Event.id, czas w milisekundach, leafH3 i priorytety. Docelowo SearchController
dostaje RoomGateway (osoba 1), SessionStore (uzgodniona autoryzacja), Outbox
(osoba 4), GPS, funkcje H3. UI osoby 2 korzysta z getSnapshot(), subscribe(),
getSectorCoverage(h3), startTracking(), stopTracking(), alert(), manual().
Osoba 4 przekazuje zsynchronizowane liście przez receiveCoverage(roomId, leaves),
pozycje przez receivePeer i alerty przez receiveAlert. Po trwałym potwierdzeniu
serwera wywołuje acknowledge. Nie sumuje procentów, tylko łączy unikalne liście.

## Ograniczenia
Prototyp nie jest systemem ratunkowym. Nie wzywa służb. Nie ma BLE ani
prawdziwego QR offline, docelowej autoryzacji i trwałej serwerowej bazy.
Kody pokoju nie zastępują produkcyjnej kontroli dostępu. Używaj testowych danych.
Podkład OSM wymaga internetu i może zdradzać dostawcy oglądany obszar;
lokalna siatka, ślad i zapis działają bez kafli. GPS przeglądarki może zostać
wstrzymany w tle. Ostatnia widoczna pozycja innego ratownika nie jest gwarancją
jego obecnego położenia. Punkty z GPS zapisują się niezależnie od dokładności,
ale tylko próbki z dokładnością <=12 m zaliczają najmniejsze komórki.

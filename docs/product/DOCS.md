1 osoba projektuje relację pomiędzy entity bazy danych
2 osoba projektuje UI aplikacji (jak wygląda)
3 osoba projektuje use casy tj: co może robić użytkownik
4 osoba 
ENTITY:
Room: idRoom, Listę użytkowników którzy chodzili, 


USE CASE

user moze stworzyc pokoj -> wygenerowac kod -> reszta moze dołączyć
user może poinformać że znaleziono coś
przycisk sos, że sam user potrzebuje pomocy
user widzi mapę pokrycia
user widzi inne osoby
W zależności od tego jak dużo chodzenia było to sześciokąt przyj
muje różne kolory:
jaskrawy zielony kiedy obszar nie został w ogóle odwiedzony
ciemny zielony jeżeli obszar został odwiedzony ale w małym stopniu
pomarańczoyw jeżeli obszar został odwiedzony w ponad połowie
czarny jeżeli obszar został całkowicie odwiedzony

OFFLINE:
-  komunikacja między bluetooth
- jeśli kogos długo nie ma, to zapisują się koordynaty co powiedzmy 10 sekund i jak po jakimś czasie złapie czyjegoś bluetootha, no to się synchronizuje

Jak ma wyglądać ramka danych
{
id: short_int;
	timestamp: date;
	position_x: double;
	position_y: double;
	warnings: null lub ślad lub znaleziono osobę 
}

Może warto by też zrobić manualnie kolorowanie obszaru, no bo na przykład jeżeli ktoś odwiedzi parter 10-piętrowego bloku, no to będzie pokazywało że niby wszystko odwiedzł
. Poszukiwania zaginionego w lesie lub górach: „Hextrop”
Sytuacja: setki wolontariuszy przeczesują teren bez zasięgu. Ten sam sektor przeszukuje się trzy razy, a inny ani razu.
Każdy telefon nagrywa ślad GPS offline i zamienia go na pokryte komórki siatki (heksagony H3 po ok. 25 m).
Minimalny transfer: zamiast śladów przesyłane są tylko identyfikatory komórek jako bitmapa skompresowana Roaring Bitmap. Godzina marszu zajmuje kilkaset bajtów.
Synchronizacja: pokrycie to suma zbiorów (CRDT), więc nie ma żadnych konfliktów.
Priorytety: „ZNALEZIONO ŚLAD” albo „ZNALEZIONO OSOBĘ” > pozycje ratowników > pokrycie terenu.
Sztab widzi mapę cieplną pokrycia i kieruje ludzi w białe plamy.
—-------------------------------------------------------------------------------------------------------------------
1. Dokończone Use Case’y (Ratownik, Twórca Pokoju, Offline)
Zarządzanie pokojem i zespołem
Tworzenie akcji (Koordynator): Użytkownik zakłada pokój (np. „Akcja Kampinos”), wyznacza punkt startowy (IPP) i generuje 6-znakowy kod oraz kod QR do szybkiego dołączenia w terenie bez zakładania konta.
Dołączanie do roju (Ratownik): Użytkownik wpisuje kod pokoju lub skanuje QR od innego uczestnika obok — pobiera paczkę startową z granicami obszaru i dołącza do akcji jednym kliknięciem.
Podgląd zespołu na żywo: Użytkownik widzi ostatnie znane pozycje innych ratowników wraz ze znacznikiem czasu (np. „Ania – 2 min temu przez Bluetooth”), żeby nie wchodzić sobie w drogę.
Pokrycie terenu (automatyczne + manualne)
Automatyczne kolorowanie marszu: Aplikacja co 10 sekund zczytuje GPS, mapuje pozycję na heksagon H3 i zwiększa jego poziom pokrycia w zależności od czasu/liczby przejść:
Jaskrawy zielony (0%): Obszar nieodwiedzony (wskazówka UI: ustawcie opacity: 0.2 dla wypełnienia, żeby przez zielony kolor było widać ścieżki, rzeki i budynki na mapie).
Ciemny zielony (1–49%): Obszar sprawdzony pobieżnie (np. szybki przemarsz).
Pomarańczowy (50–99%): Obszar sprawdzony w ponad połowie.
Czarny (100%): Obszar całkowicie przeszukany.
Manualna korekta pokrycia (rozwiązanie problemu 10-piętrowego bloku / gęstych zarośli): Kliknięcie w heksagon otwiera małe menu kontekstowe z suwakiem lub 3 przyciskami:
„Oznacz jako sprawdzony w 100% (Czarny)” — po przeszukaniu wszystkich pięter lub piwnicy.
„Wymaga ponownego sprawdzenia / Budynek” — blokuje automatyczne nabijanie 100% przez samo przejście obok budynku (automatyczne chodzenie może podbić taki sektor maksymalnie do ciemnego zielonego / pomarańczowego, dopóki ktoś ręcznie nie zatwierdzi 100%).
„Teren niedostępny (bagno / przepaść)” — wyklucza sektor z poszukiwań.
Alerty i sytuacje kryzysowe (Priorytet P0)
Zgłoszenie znaleziska: Użytkownik klika „Znaleziono ślad” (np. element ubioru — stawia żółtą pinezkę z opcjonalną krótką notatką) lub „Znaleziono osobę” (czerwona pinezka, natychmiastowy sygnał dla wszystkich w zasięgu).
Przycisk SOS ratownika: Przytrzymanie przycisku SOS przez 2 sekundy (ochrona przed przypadkowym kliknięciem w kieszeni) rozgłasza alert najwyższego priorytetu z dokładną pozycją ratownika, który doznał kontuzji lub zgubił się w terenie.
Tryb Offline i synchronizacja P2P (Bluetooth / DTN)
Buforowanie w martwej strefie: Gdy brakuje zarówno GSM, jak i innych urządzeń w pobliżu, aplikacja zapisuje lokalnie w pamięci telefonu (IndexedDB) delty zmian (odwiedzone heksagony + ewentualne alerty).
Automatyczna wymiana „podaj dalej” (Data Mule): Gdy dwóch ratowników zbliży się do siebie na zasięg Bluetooth (lub zeskanuje nawzajem kody QR przy braku BLE w przeglądarce), ich telefony bez udziału użytkownika wymieniają brakujące ramki danych. Ratownik A niesie od tej pory na swoim telefonie również mapę Ratownika B i zrzuci ją do chmury, gdy tylko złapie choćby 1 kreskę zasięgu GSM.


2. Encje Bazy Danych i Podział Zadań na 4 Osoby
Brakującą 4. osobę najlepiej przypisać do silnika offline, kompresji i symulacji P2P — dzięki temu 4 ścieżki pracują całkowicie równolegle bez blokowania się nawzajem:
Osoba 1 (Baza danych i API): Model encji, endpointy synchronizacji (POST /sync, GET /room/:code) oraz obsługa konfliktów CRDT po stronie serwera.
Osoba 2 (UI / Mapa): Widok mapy z heksagonami H3, kolorowaniem (jaskrawy zielony  czarny), menu manualnej edycji heksagonu oraz dużymi przyciskami SOS / Znaleziono.
Osoba 3 (Logika Use Case’ów i Stan Aplikacji): Obsługa tworzenia/dołączania do pokoju, rejestracja śladu GPS co 10 s, obsługa przycisków alarmowych i przełączanie stanów sieci.
Osoba 4 (Warstwa Offline, Ramka P2P i Boty Demo): Lokalny zapis w IndexedDB, pakowanie danych w kompaktową ramkę P2P, mechanizm wymiany Bluetooth/QR między dwoma urządzeniami oraz generator wirtualnych ratowników chodzących po mapie na prezentację.


[Room]
- id_room (UUID, PK)
- join_code (VARCHAR(6), UNIQUE)      // np. "KMP842"
- name (VARCHAR)                      // nazwa akcji
- origin_lat (DOUBLE)                 // punkt bazowy (IPP) do liczenia przesunięć
- origin_lng (DOUBLE)
- created_at (TIMESTAMP)

[User]
- id_user (SHORT_INT / UINT16, PK)    // krótkie ID wewnątrz pokoju (oszczędza bajty w ramce!)
- id_room (UUID, FK -> Room)
- nickname (VARCHAR)
- last_lat (DOUBLE)
- last_lng (DOUBLE)
- last_seen_at (TIMESTAMP)
- status (ENUM: ACTIVE, SOS, OFFLINE)

[SectorCoverage]  <-- kluczowa tabela CRDT (1 rekord = 1 heksagon H3 w pokoju)
- id_room (UUID, FK -> Room)
- h3_index (VARCHAR(15), PK)          // np. "8b1f53a4288ffff"
- auto_hits (INT)                     // ile razy/sekund ktoś tu przeszedł (CRDT: suma/max)
- manual_override (SMALLINT, NULL)    // NULL = brak, 100 = ręcznie zatwierdzony (LWW)
- manual_updated_at (TIMESTAMP)       // do rozstrzygania konfliktów Last-Write-Wins
- computed_color (ENUM: BRIGHT_GREEN, DARK_GREEN, ORANGE, BLACK)

[AlertEvent]
- id_alert (UUID, PK)
- id_room (UUID, FK -> Room)
- id_user (SHORT_INT, FK -> User)
- type (ENUM: TRACE_FOUND, PERSON_FOUND, RESCUER_SOS)
- lat (DOUBLE)
- lng (DOUBLE)
- h3_index (VARCHAR(15))
- note (VARCHAR(140), NULL)
- created_at (TIMESTAMP)


3. Ramka Danych do Komunikacji P2P / Bluetooth
Wasz pierwotny szkic ramki (id, timestamp, position_x, position_y, warnings) idzie w bardzo dobrym kierunku, ale przesyłanie co 10 sekund dwóch liczb double (16 bajtów) i tekstów po Bluetooth szybko zapcha pasmo przy kilkudziesięciu osobach i słabiej punktuje w kryterium minimalizacji transferu.
Zamiast surowych współrzędnych double i stringów warto użyć ramki z priorytetem i maską bitową, gdzie:
Zamiast position_x i position_y przesyłacie indeks heksagonu H3 (lub 32-bitowy offset względem punktu startowego pokoju origin), a GPS zapisujecie tylko przy zmianie sektora lub przy alercie.
Pole warnings zamieniacie na 1 bajt flagi priorytetu (0 = brak, 1 = ŚLAD, 2 = ZNALEZIONO OSOBĘ, 3 = SOS RATOWNIKA) — pakiety z flagą > 0 zawsze wysyłają się jako pierwsze (kolejka priorytetów).
Wersja czytelna (JSON / WebRTC / QR podczas hackathonu)
JSON
{
  "u": 14,                        // id_user (short_int: 0..65535)
  "t": 1796490240,                // timestamp (Unix epoch w sekundach - 4 bajty)
  "p": 0,                         // priorytet/warning: 0=NONE, 1=TRACE, 2=PERSON_FOUND, 3=SOS
  "lat": 52.31842,                // wysyłane TYLKO gdy p > 0 lub co 60s jako pozycja ratownika
  "lng": 20.78511,
  "hex": [                        // lista zmienionych sektorów (delta od ostatniego syncu)
    { "h": "8b1f53a4288ffff", "c": 2, "m": 0 }, // c: 1=ciemny_ziel, 2=pomarańcz, 3=czarny; m: 1=manual
    { "h": "8b1f53a428a3fff", "c": 3, "m": 1 }
  ]
}




dodac do ui funkcje trailu za gps!!!!!!!

# Siatka: starter H3 (VS Code)

Projekt: mapa Leaflet + prawdziwa siatka H3 + rdzeń pokrycia (CRDT, kodowanie delta + varint).

Paint = zamaluj obaszar przeszukiwany przez wybraną jednostkę

## Co gdzie jest

- `src/coverage.ts`: logika niezależna od mapy (G-Set CRDT, `encodeCells` / `decodeCells`). Do przeniesienia do aplikacji mobilnej.
- `src/main.ts`: rysowanie siatki H3 na mapie i symulacja synchronizacji.

## Uwagi

- Kafelki mapy ładują się z internetu. Dla trybu offline trzeba je wcześniej pobrać (np. PMTiles/MBTiles dla Warszawy).

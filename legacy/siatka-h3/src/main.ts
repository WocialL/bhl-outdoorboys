import L from 'leaflet';
// @ts-expect-error: CSS assets are handled by Vite, but package CSS types are not bundled with Leaflet.
import 'leaflet/dist/leaflet.css';
import * as h3 from 'h3-js';
import { CoverageSet } from './coverage';

// Rozdzielczość H3: 12 to krawędź ok. 9 m (czytelne na mapie).
const RES = 12;
const BRUSH = 0// 0 = jedno kliknięcie zaznacza dokładnie jedną komórkę

const map = L.map('map', { preferCanvas: true }).setView([52.2297, 21.0122], 18);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© OpenStreetMap',
}).addTo(map);

const phoneA = new CoverageSet('telefon-A');
const phoneB = new CoverageSet('telefon-B');
const layer = L.layerGroup().addTo(map);
const stats = document.getElementById('stats') as HTMLElement;

function formatArea(cells: Set<string>): string {
  let m2 = 0;
  for (const c of cells) m2 += h3.cellArea(c, h3.UNITS.m2);
  const text = Math.round(m2).toLocaleString('pl-PL') + ' m²';
  if (m2 < 10000) return text;
  const ha = (m2 / 10000).toLocaleString('pl-PL', { maximumFractionDigits: 2 });
  return `${text} (${ha} ha)`;
}

function polygonFor(cell: string): L.LatLngExpression[] {
  return h3.cellToBoundary(cell).map(([lat, lng]) => [lat, lng] as L.LatLngExpression);
}

function draw(): void {
  layer.clearLayers();
  for (const c of phoneB.cells) {
    L.polygon(polygonFor(c), { color: '#0a5fb8', weight: 1, fillOpacity: 0.45 }).addTo(layer);
  }
  for (const c of phoneA.cells) {
    L.polygon(polygonFor(c), { color: '#0f7d5a', weight: 1, fillOpacity: 0.55 }).addTo(layer);
  }
  stats.innerHTML =
    `Telefon A: <b>${phoneA.size}</b> komórek, ok. <b>${formatArea(phoneA.cells)}</b><br>` +
    `Telefon B: <b>${phoneB.size}</b> komórek, ok. <b>${formatArea(phoneB.cells)}</b>`;
}

function addAround(set: CoverageSet, lat: number, lng: number): void {
  const before = set.size;
  const center = h3.latLngToCell(lat, lng, RES);
  h3.gridDisk(center, BRUSH).forEach((c) => set.add(c));
  if (set.size !== before) draw();
}

map.on('click', (e: L.LeafletMouseEvent) => addAround(phoneA, e.latlng.lat, e.latlng.lng));
map.on('contextmenu', (e: L.LeafletMouseEvent) => addAround(phoneB, e.latlng.lat, e.latlng.lng));


document.getElementById('clear')!.addEventListener('click', () => {
  phoneA.clear();
  phoneB.clear();
  draw();
});

let paintMode = false;
const paintBtn = document.getElementById('paint') as HTMLButtonElement;
paintBtn.addEventListener('click', () => {
  paintMode = !paintMode;
  paintBtn.textContent = paintMode ? 'Malowanie: włączone' : 'Malowanie: wyłączone';
  if (paintMode) map.dragging.disable();
  else map.dragging.enable();
});

map.getContainer().addEventListener('contextmenu', (e) => e.preventDefault());

map.on('mousemove', (e: L.LeafletMouseEvent) => {
  if (!paintMode) return;
  const b = e.originalEvent.buttons;
  if (b & 1) addAround(phoneA, e.latlng.lat, e.latlng.lng);      // lewy przycisk: telefon A
  else if (b & 2) addAround(phoneB, e.latlng.lat, e.latlng.lng); // prawy przycisk: telefon B
});

draw();

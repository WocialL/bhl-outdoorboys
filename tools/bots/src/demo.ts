// `npm run demo -w @siatka/bots`: two phones work offline, then sync through a running server (SIATKA_URL, default http://localhost:8080).
import { makeBot } from './bots.ts';
import { createRoom, registerRoom, decodeInvite, encodeInvite } from './lib.ts';

const url = process.env.SIATKA_URL ?? 'http://localhost:8080';
const O = { lat: 52.3, lng: 20.56 };
const room = createRoom({ name: 'Demo Kampinos', originLat: O.lat, originLng: O.lng });
const a = await makeBot('Ania', room, O, 1);
const b = await makeBot('Bartek', decodeInvite(encodeInvite(room)), { lat: O.lat + 0.0003, lng: O.lng }, 2);
console.log('[offline] both phones walk without network');
await a.walk({ heading: 90, fixes: 60 });
await b.walk({ heading: 100, fixes: 60 });
console.log(`  A covers ${a.session.replica.cover.size} cells, B covers ${b.session.replica.cover.size}; pending ops A=${a.session.status.pending} B=${b.session.status.pending}`);
await a.session.reportAlert(2, 'person found', { lat: a.lat, lng: a.lng });
const code = await registerRoom(url, room);
console.log(`[online] room registered, join code ${code}`);
a.connect(url);
b.connect(url);
const t0 = Date.now();
while (a.session.replica.canonical().cover.length !== b.session.replica.canonical().cover.length || b.session.replica.alerts.length === 0) {
  if (Date.now() - t0 > 15000) throw new Error('did not converge');
  await new Promise((r) => setTimeout(r, 50));
}
console.log(`  converged in ${Date.now() - t0} ms: ${a.session.replica.cover.size} cells, B sees ${b.session.replica.alerts.length} alert(s)`);
a.disconnect();
b.disconnect();
process.exit(0);

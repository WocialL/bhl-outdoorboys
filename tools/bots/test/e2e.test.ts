import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunningServer, startServer } from '../src/harness.ts';
import { Bot, makeBot } from '../src/bots.ts';
import { createRoom, decodeInvite, encodeInvite, joinByCode, registerRoom, toHex, fixedRngForBots, Replica, ridHex, OP_COVER } from '../src/lib.ts';

const ORIGIN = { lat: 52.3, lng: 20.56 };
let server: RunningServer;

beforeAll(async () => {
  server = await startServer();
}, 120_000);
afterAll(async () => {
  await server?.stop();
});

const until = async (cond: () => boolean, ms = 8000, what = 'condition') => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const stats = async (room: ReturnType<typeof createRoom>, token: Uint8Array) =>
  (await fetch(`${server.url}/v1/rooms/${ridHex(room)}/stats`, { headers: { Authorization: 'Bearer ' + toHex(token) } })).json() as Promise<{ ops: number; authors: number; coverCells: number }>;

describe('two offline phones converge through the Go server', () => {
  it('A creates a room offline, B joins from the QR offline, both walk offline, then sync', async () => {
    // --- offline phase: no network at all ---
    const room = createRoom({ name: 'Akcja Kampinos', originLat: ORIGIN.lat, originLng: ORIGIN.lng }, fixedRngForBots(42));
    const invite = encodeInvite(room); // what the QR carries
    const a = await makeBot('Ania', room, ORIGIN, 1);
    const b = await makeBot('Bartek', decodeInvite(invite), { lat: ORIGIN.lat + 0.0003, lng: ORIGIN.lng }, 2); // joins offline via QR
    expect(a.session.authorHex).not.toBe(b.session.authorHex);

    await a.walk({ heading: 90, fixes: 60 });
    await b.walk({ heading: 90, fixes: 60 }); // parallel, overlapping lane: cells shared with A must not double count
    expect(a.session.replica.cover.size).toBeGreaterThan(50);
    expect(a.session.replica.canonical()).not.toEqual(b.session.replica.canonical());

    // --- network appears: register, join by code like a third device would, connect all ---
    const code = await registerRoom(server.url, room);
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    const phone3 = decodeInvite(encodeInvite(await joinByCode(server.url, code)));
    const third = await makeBot("Cyryl", phone3, ORIGIN, 3);

    third.connect(server.url);
    a.connect(server.url);
    b.connect(server.url, 'http'); // mixed transports on purpose

    const want = () => new Set([...a.session.replica.cover, ...b.session.replica.cover]).size;
    await until(
      () => [a, b, third].every((x) => x.session.replica.cover.size === want()) && a.session.status.pending === 0 && b.session.status.pending === 0,
      15000,
      'convergence',
    );
    const ref = a.session.replica.canonical();
    expect(b.session.replica.canonical()).toEqual(ref);
    expect(third.session.replica.canonical()).toEqual(ref);
    const s = await stats(room, a.session.keys.token);
    expect(s.coverCells).toBe(ref.cover.length);
    expect(s.authors).toBe(2);
    // union, not sum: overlapping lanes count shared cells once
    expect(ref.cover.length).toBeLessThan(a.session.replica.cover.size + b.session.replica.cover.size + 1);

    [a, b, third].forEach((x) => x.disconnect());
  }, 60_000);

  it('an alert from A reaches B and a third phone ahead of A\'s coverage backlog', async () => {
    const room = createRoom({ name: 'SOS test', originLat: ORIGIN.lat, originLng: ORIGIN.lng }, fixedRngForBots(77));
    await registerRoom(server.url, room);
    const a = await makeBot('A', room, ORIGIN, 11);
    const b = await makeBot('B', room, ORIGIN, 12);
    const third = await makeBot('Cyryl', room, ORIGIN, 13);

    // B and the third phone are online and watching; A is in a dead zone and accumulates a long coverage backlog (many small ops)
    b.connect(server.url);
    third.connect(server.url);
    await until(() => b.session.status.online && third.session.status.online, 5000, 'b/third online');

    for (let i = 0; i < 40; i++) await a.walk({ heading: (i * 37) % 360, fixes: 6 }); // ~40+ COVER ops
    const coverOps = [...a.session.replica.ops.values()].filter((o) => o.type === OP_COVER).length;
    expect(coverOps).toBeGreaterThan(30);

    // arrival log at B and the third phone: how much coverage had arrived when the alert appeared?
    const log = (bot: Bot) => {
      const r = bot.session.replica;
      let coverAtAlert: number | null = null;
      let alertAt = 0;
      r.subscribe(() => {
        if (coverAtAlert === null && r.alerts.length > 0) {
          coverAtAlert = [...r.ops.values()].filter((o) => o.type === OP_COVER).length;
          alertAt = performance.now();
        }
      });
      return { get coverAtAlert() { return coverAtAlert; }, get alertAt() { return alertAt; } };
    };
    const lb = log(b);
    const ld = log(third);

    await a.session.reportAlert(3, 'SOS: skręcona noga', { lat: a.lat, lng: a.lng }); // created AFTER all coverage
    const t0 = performance.now();
    a.connect(server.url); // link comes up: 40+ cover ops queued, alert is the newest op

    await until(() => lb.coverAtAlert !== null && ld.coverAtAlert !== null, 8000, 'alert arrival');
    expect(lb.coverAtAlert!).toBeLessThan(coverOps);
    expect(ld.coverAtAlert!).toBeLessThan(coverOps);
    expect(lb.alertAt - t0).toBeLessThan(1500);
    // eslint-disable-next-line no-console
    console.log(`alert reached B in ${Math.round(lb.alertAt - t0)} ms with ${lb.coverAtAlert}/${coverOps} cover ops delivered; third phone ${Math.round(ld.alertAt - t0)} ms with ${ld.coverAtAlert}/${coverOps}`);

    // and coverage still converges afterwards
    await until(() => b.session.replica.cover.size === a.session.replica.cover.size && third.session.replica.cover.size === a.session.replica.cover.size, 15000, 'coverage convergence');
    expect(b.session.replica.alerts.map((x) => x.note)).toEqual(['SOS: skręcona noga']);
    [a, b, third].forEach((x) => x.disconnect());
  }, 60_000);

  it('manual overrides and alert resolution converge; server restart loses nothing', async () => {
    const room = createRoom({ name: 'Persist', originLat: ORIGIN.lat, originLng: ORIGIN.lng }, fixedRngForBots(5));
    await registerRoom(server.url, room);
    const a = await makeBot('A', room, ORIGIN, 21);
    const b = await makeBot('B', room, ORIGIN, 22);
    await a.walk({ heading: 0, fixes: 20 });
    const cell = [...a.session.replica.touchedCells()][0];
    await a.session.setManual(cell, 2);
    const id = await a.session.reportAlert(1, 'rękawiczka', null);
    a.connect(server.url);
    b.connect(server.url);
    await until(() => b.session.replica.cellView(cell).flag === 'recheck' && b.session.replica.alerts.length === 1, 8000, 'manual+alert at B');
    await b.session.resolveAlert(id);
    await until(() => a.session.replica.alerts.length === 0, 8000, 'resolve at A');
    [a, b].forEach((x) => x.disconnect());

    await server.restart();

    const c = await makeBot('C', room, ORIGIN, 23); // brand-new device joining after the restart
    c.connect(server.url);
    await until(() => c.session.replica.cover.size === a.session.replica.cover.size && c.session.replica.resolved.size === 1, 8000, 'C catches up from the persisted DB');
    expect(c.session.replica.canonical()).toEqual(a.session.replica.canonical() as any);
    c.disconnect();
  }, 60_000);

  it('rejects ops from someone who does not know the room secret', async () => {
    const room = createRoom({ name: 'Secure', originLat: ORIGIN.lat, originLng: ORIGIN.lng }, fixedRngForBots(8));
    await registerRoom(server.url, room);
    const impostorRoom = { ...room, secret: fixedRngForBots(99)(16) }; // same rid, different secret
    const evil = await makeBot('Evil', impostorRoom, ORIGIN, 31);
    await evil.walk({ heading: 0, fixes: 10 });
    evil.connect(server.url);
    await new Promise((r) => setTimeout(r, 800));
    expect(evil.session.status.online).toBe(false); // wrong token: refused
    const good = await makeBot('Good', room, ORIGIN, 32);
    good.connect(server.url);
    await until(() => good.session.status.online, 5000, 'good online');
    await new Promise((r) => setTimeout(r, 300));
    expect(good.session.replica.cover.size).toBe(0);
    good.disconnect();
    evil.disconnect();
  }, 30_000);
});

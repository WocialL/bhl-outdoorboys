import { describe, expect, it } from 'vitest';
import { Link, SyncEngine, Transport, TransportHandlers, bleServiceUuid, signPresence, toHex } from '../src';
import { A1, A2, A3, OpFactory, keysOf, replicaOf, testRoom, walk } from './helpers';

/** In-memory stand-in for the BLE transport: one Link per connected neighbour, frames delivered asynchronously. */
class MemTransport implements Transport {
  readonly name = 'mem';
  h: TransportHandlers | null = null;
  start(h: TransportHandlers) {
    this.h = h;
  }
  stop() {
    this.h = null;
  }
}

let nextId = 0;
function connect(x: MemTransport, y: MemTransport, maxFrame = 16384): () => void {
  let up = true;
  const mk = (from: MemTransport, to: MemTransport, other: () => Link): Link => ({
    id: `peer-${nextId++}`,
    kind: 'peer',
    maxFrame,
    send: async (frame) => {
      if (!up) throw new Error('link down');
      if (frame.length > maxFrame) throw new Error('frame too large');
      const copy = frame.slice();
      setTimeout(() => up && to.h?.frame(other(), copy), 0);
    },
    close: () => {},
  });
  const xy: Link = mk(x, y, () => yx);
  const yx: Link = mk(y, x, () => xy);
  x.h!.linkUp(xy);
  y.h!.linkUp(yx);
  return () => {
    up = false;
    x.h?.linkDown(xy);
    y.h?.linkDown(yx);
  };
}

const settle = () => new Promise((r) => setTimeout(r, 60));

function node(room = testRoom()) {
  const replica = replicaOf(room);
  const t = new MemTransport();
  const engine = new SyncEngine(replica, { token: keysOf(room).token, bulkDelayMs: 5 });
  engine.addTransport(t);
  engine.start();
  return { replica, t, engine };
}

describe('peer-to-peer sync (no server)', () => {
  it('two phones that meet exchange everything both ways', async () => {
    const room = testRoom();
    const f = new OpFactory(room);
    const a = node(room);
    const b = node(room);
    for (const op of [f.cover(A1, walk(40)), f.alert(A1, 1, 'shoe')]) a.replica.add(op);
    for (const op of [f.cover(A2, walk(30, 52.31)), f.cover(A2, walk(10, 52.32))]) b.replica.add(op);

    connect(a.t, b.t);
    await settle();
    expect(a.replica.ops.size).toBe(4);
    expect(a.replica.canonical()).toEqual(b.replica.canonical());
    expect(Object.fromEntries(a.replica.vector())).toEqual(Object.fromEntries(b.replica.vector()));
    expect(a.engine.status().peers).toBe(1);
  });

  it('ops hop A -> B -> C when A and C never meet, live ops included', async () => {
    const room = testRoom();
    const f = new OpFactory(room);
    const [a, b, c] = [node(room), node(room), node(room)];
    connect(a.t, b.t);
    connect(b.t, c.t);
    await settle();

    const alert = f.alert(A1, 1, 'jacket');
    a.replica.add(alert);
    a.engine.notifyLocalOp(alert); // urgent: forwarded immediately by B
    const cover = f.cover(A1, walk(20));
    a.replica.add(cover);
    a.engine.notifyLocalOp(cover); // bulk: batched, then forwarded
    await settle();

    expect(c.replica.ops.size).toBe(2);
    expect(Object.fromEntries(c.replica.vector())).toEqual(Object.fromEntries(a.replica.vector()));
  });

  it('a phone that later meets the group catches up, and nothing loops forever', async () => {
    const room = testRoom();
    const f = new OpFactory(room);
    const [a, b, c] = [node(room), node(room), node(room)];
    // a triangle: every op has two paths back to its origin
    connect(a.t, b.t);
    connect(b.t, c.t);
    connect(c.t, a.t);
    for (let i = 0; i < 5; i++) {
      const op = f.cover([A1, A2, A3][i % 3], walk(5, 52.3 + i * 0.01));
      const n = [a, b, c][i % 3];
      n.replica.add(op);
      n.engine.notifyLocalOp(op);
    }
    await settle();
    for (const n of [a, b, c]) expect(n.replica.ops.size).toBe(5);

    const late = node(room);
    connect(late.t, c.t);
    await settle();
    expect(late.replica.ops.size).toBe(5);
    // all queues drained: nobody keeps re-sending
    const before = [a, b, c, late].map((n) => n.replica.ops.size);
    await settle();
    expect([a, b, c, late].map((n) => n.replica.ops.size)).toEqual(before);
  });

  it('presence is relayed to neighbours that are not directly connected', async () => {
    const room = testRoom();
    const [a, b, c] = [node(room), node(room), node(room)];
    connect(a.t, b.t);
    connect(b.t, c.t);
    await settle();
    const p = signPresence(keysOf(room), room.rid, { author: A1, pn: 1, lat: 52.3, lng: 20.5, acc: 5, t: 1, nick: 'ola' });
    a.replica.addPresence(p);
    a.engine.setPresence(p);
    await settle();
    expect(c.replica.presence.get(toHex(A1))?.nick).toBe('ola');
  });

  it('a phone from another room is ignored even if it connects', async () => {
    const a = node(testRoom());
    const other = node({ ...testRoom(), rid: Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9]), secret: new Uint8Array(16).fill(7) });
    const f = new OpFactory(testRoom());
    a.replica.add(f.cover(A1, walk(5)));
    connect(a.t, other.t);
    await settle();
    expect(other.replica.ops.size).toBe(0);
  });

  it('BLE service UUID is stable per room, differs between rooms, has v4 bits', () => {
    const r = testRoom();
    const u = bleServiceUuid(r);
    expect(u).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(bleServiceUuid(r)).toBe(u);
    expect(bleServiceUuid({ secret: new Uint8Array(16).fill(1) })).not.toBe(u);
  });
});

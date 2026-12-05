import {
  Fix, MemoryStore, Room, RoomSession, Transport, WsTransport, HttpTransport, wsUrl,
} from '../../src/index';

/** Deterministic RNG so bot identities are reproducible between runs. */
export const fixedRngForBots = (seed: number) => (n: number) => {
  const out = new Uint8Array(n);
  let x = (seed * 2654435761) >>> 0;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
};

export interface Bot {
  name: string;
  session: RoomSession;
  store: MemoryStore;
  /** Virtual clock (ms) for the bot's GPS fixes. */
  clock: number;
  lat: number;
  lng: number;
  connect(baseUrl: string, mode?: 'ws' | 'http'): Transport;
  disconnect(): void;
  walk(opts: { heading: number; fixes: number; speed?: number; jitterM?: number }): Promise<void>;
}

const M_PER_DEG_LAT = 111_320;

/** A phone without a screen: real session, real sync engine, simulated GPS. */
export async function makeBot(name: string, room: Room, start: { lat: number; lng: number }, seed = 1): Promise<Bot> {
  const store = new MemoryStore();
  const session = await RoomSession.open(room, { store, nickname: name, rng: fixedRngForBots(seed), coverFlushMs: 0, bulkDelayMs: 50 });
  let active: Transport | null = null;
  let rnd = seed * 7919;
  const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const bot: Bot = {
    name, session, store, clock: 1_000_000, lat: start.lat, lng: start.lng,
    connect(baseUrl, mode = 'ws') {
      const t: Transport = mode === 'ws' ? new WsTransport({ url: wsUrl(baseUrl) }) : new HttpTransport({ baseUrl, token: session.keys.token, pollMs: 300 });
      active = t;
      session.start([t]);
      return t;
    },
    disconnect() {
      session.engine.stop();
      active = null;
    },
    async walk({ heading, fixes, speed = 1.3, jitterM = 2 }) {
      const rad = (heading * Math.PI) / 180;
      for (let i = 0; i < fixes; i++) {
        const d = speed * 10; // metres per 10 s sample
        bot.lat += (Math.cos(rad) * d) / M_PER_DEG_LAT + ((rand() - 0.5) * jitterM) / M_PER_DEG_LAT;
        bot.lng += (Math.sin(rad) * d) / (M_PER_DEG_LAT * Math.cos((bot.lat * Math.PI) / 180)) + ((rand() - 0.5) * jitterM) / M_PER_DEG_LAT;
        bot.clock += 10_000;
        const fix: Fix = { lat: bot.lat, lng: bot.lng, acc: 6, t: bot.clock };
        await session.recordFix(fix);
      }
      await session.flushCoverage();
    },
  };
  void active;
  return bot;
}

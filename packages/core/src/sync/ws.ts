import { Link, Transport, TransportHandlers, Timer } from './transport';

export interface WsTransportOptions {
  url: string; // ws://host:8080/v1/ws
  /** Injected for tests / RN polyfills. Defaults to global WebSocket. */
  WebSocketImpl?: typeof WebSocket;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

/** Streaming server link: reconnects with capped exponential backoff + jitter. */
export class WsTransport implements Transport {
  readonly name = 'ws';
  private h: TransportHandlers | null = null;
  private ws: WebSocket | null = null;
  private timer: Timer | null = null;
  private attempt = 0;
  private stopped = true;
  private link: Link | null = null;

  constructor(private readonly o: WsTransportOptions) {}

  start(h: TransportHandlers): void {
    this.h = h;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
  }

  /** Force an immediate reconnect attempt (e.g. when the OS reports connectivity). */
  nudge(): void {
    if (this.stopped || this.ws) return;
    if (this.timer) clearTimeout(this.timer);
    this.connect();
  }

  private connect() {
    const Impl = this.o.WebSocketImpl ?? WebSocket;
    let ws: WebSocket;
    try {
      ws = new Impl(this.o.url);
    } catch {
      this.schedule();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const link: Link = {
      id: 'ws:' + this.o.url,
      kind: 'server',
      maxFrame: 64 * 1024,
      send: async (b) => {
        if (ws.readyState !== 1) throw new Error('ws not open');
        ws.send(b);
      },
      close: () => ws.close(),
    };
    ws.onopen = () => {
      this.attempt = 0;
      this.link = link;
      this.h?.linkUp(link);
    };
    ws.onmessage = (ev: MessageEvent) => {
      const d = ev.data;
      if (d instanceof ArrayBuffer) this.h?.frame(link, new Uint8Array(d));
      else if (ArrayBuffer.isView(d)) this.h?.frame(link, new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
    };
    const down = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.link === link) {
        this.link = null;
        this.h?.linkDown(link);
      }
      if (!this.stopped) this.schedule();
    };
    ws.onclose = down;
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }

  private schedule() {
    const min = this.o.minBackoffMs ?? 500;
    const max = this.o.maxBackoffMs ?? 15000;
    const delay = Math.min(max, min * 2 ** this.attempt) * (0.5 + Math.random() / 2);
    this.attempt++;
    this.timer = setTimeout(() => !this.stopped && this.connect(), delay);
  }
}

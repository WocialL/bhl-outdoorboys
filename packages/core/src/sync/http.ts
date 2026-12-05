import { toHex } from '../bytes';
import { Link, Transport, TransportHandlers, Timer } from './transport';

export interface HttpTransportOptions {
  baseUrl: string; // http://host:8080
  token: Uint8Array; // 16 bytes
  fetchImpl?: typeof fetch;
  pollMs?: number;
}

/**
 * Request/response server link. Every send() is a POST; the response frame is delivered through the normal
 * frame handler. Used as fallback where WebSocket is blocked, and by simple bots.
 */
export class HttpTransport implements Transport {
  readonly name = 'http';
  private h: TransportHandlers | null = null;
  private link: Link | null = null;
  private timer: Timer | null = null;
  private up = false;
  /** Called on every poll tick; the engine sets this to send a HELLO (cheap anti-entropy). */
  onPoll: (() => void) | null = null;

  constructor(private readonly o: HttpTransportOptions) {}

  start(h: TransportHandlers): void {
    this.h = h;
    const f = this.o.fetchImpl ?? fetch;
    const link: Link = {
      id: 'http:' + this.o.baseUrl,
      kind: 'server',
      maxFrame: 256 * 1024,
      send: async (frame) => {
        const res = await f(this.o.baseUrl + '/v1/sync', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + toHex(this.o.token), 'Content-Type': 'application/octet-stream' },
          body: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer,
        });
        const body = new Uint8Array(await res.arrayBuffer());
        if (!this.up) {
          this.up = true;
          h.linkUp(link);
        }
        if (body.length) h.frame(link, body);
        if (!res.ok && res.status >= 500) throw new Error('server error ' + res.status);
      },
      close: () => this.stop(),
    };
    this.link = link;
    h.linkUp(link);
    this.up = true;
    const tick = () => {
      this.onPoll?.();
      this.timer = setTimeout(tick, this.o.pollMs ?? 3000);
    };
    this.timer = setTimeout(tick, this.o.pollMs ?? 3000);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.link && this.up) this.h?.linkDown(this.link);
    this.up = false;
  }
}

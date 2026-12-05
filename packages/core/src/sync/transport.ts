// Transport abstraction. A transport moves OPAQUE byte frames between this device and remote peers.
// It never parses frames, so the native BLE/Multipeer/Nearby module of the next iteration can implement
// exactly this interface (one Link per connected peer) without touching sync logic.

export interface Link {
  /** Unique within this device while connected. */
  readonly id: string;
  /** 'server' links are authenticated by HELLO token; 'peer' links (BLE etc.) rely on per-op tags only. */
  readonly kind: 'server' | 'peer';
  /** Largest frame this link can carry in one send (engine chunks ops accordingly). Infinity-like for IP. */
  readonly maxFrame: number;
  /** Queue a frame. Resolves when handed to the OS/network; rejects if the link is down. */
  send(frame: Uint8Array): Promise<void>;
  close(): void;
}

export interface TransportHandlers {
  linkUp(link: Link): void;
  linkDown(link: Link): void;
  frame(link: Link, bytes: Uint8Array): void;
}

export interface Transport {
  readonly name: string;
  start(handlers: TransportHandlers): void;
  stop(): void;
  /** Optional: request/response transports call this periodically so the engine can run anti-entropy. */
  onPoll?: (() => void) | null;
}

export type Timer = ReturnType<typeof setTimeout>;

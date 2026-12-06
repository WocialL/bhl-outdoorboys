import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpTransport } from '../src/sync/http';
import { WsTransport } from '../src/sync/ws';
import type { Link, TransportHandlers } from '../src/sync/transport';

function handlers() {
  return {
    linkUp: vi.fn(),
    linkDown: vi.fn(),
    frame: vi.fn(),
  } satisfies TransportHandlers;
}

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  binaryType = '';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  send = vi.fn();

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  close = vi.fn(() => {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  FakeWebSocket.instances = [];
});

describe('HttpTransport', () => {
  it('posts frames, forwards responses, polls, and closes its link', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(Uint8Array.from([4, 5])));
    const h = handlers();
    const transport = new HttpTransport({ baseUrl: 'http://relay', token: Uint8Array.from([0xab, 0x01]), fetchImpl: fetchMock, pollMs: 20 });
    const poll = vi.fn();
    transport.onPoll = poll;
    transport.start(h);

    const link = h.linkUp.mock.calls[0][0] as Link;
    await link.send(Uint8Array.from([1, 2, 3]));
    expect(fetchMock).toHaveBeenCalledWith('http://relay/v1/sync', expect.objectContaining({
      method: 'POST',
      headers: { Authorization: 'Bearer ab01', 'Content-Type': 'application/octet-stream' },
      body: Uint8Array.from([1, 2, 3]).buffer,
    }));
    expect(h.frame).toHaveBeenCalledWith(link, Uint8Array.from([4, 5]));

    await vi.advanceTimersByTimeAsync(20);
    expect(poll).toHaveBeenCalledOnce();
    transport.stop();
    expect(h.linkDown).toHaveBeenCalledWith(link);
    await vi.advanceTimersByTimeAsync(100);
    expect(poll).toHaveBeenCalledOnce();
  });

  it('rejects server errors after delivering any response frame', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    const h = handlers();
    const transport = new HttpTransport({ baseUrl: 'http://relay', token: new Uint8Array(16), fetchImpl: fetchMock });
    transport.start(h);
    const link = h.linkUp.mock.calls[0][0] as Link;
    await expect(link.send(new Uint8Array())).rejects.toThrow('server error 503');
    expect(h.frame).not.toHaveBeenCalled();
    transport.stop();
  });
});

describe('WsTransport', () => {
  it('opens a binary link, forwards frames, and reconnects after close', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const h = handlers();
    const transport = new WsTransport({
      url: 'wss://relay/v1/ws',
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      minBackoffMs: 20,
      maxBackoffMs: 40,
    });
    transport.start(h);
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe('wss://relay/v1/ws');
    expect(ws.binaryType).toBe('arraybuffer');
    ws.onopen?.({} as Event);
    const link = h.linkUp.mock.calls[0][0] as Link;

    await expect(link.send(Uint8Array.from([7]))).rejects.toThrow('ws not open');
    ws.readyState = 1;
    await link.send(Uint8Array.from([8, 9]));
    expect(ws.send).toHaveBeenCalledWith(Uint8Array.from([8, 9]));

    const backing = Uint8Array.from([99, 3, 4, 99]);
    ws.onmessage?.({ data: backing.subarray(1, 3) } as MessageEvent);
    ws.onmessage?.({ data: Uint8Array.from([5, 6]).buffer } as MessageEvent);
    ws.onmessage?.({ data: 'ignored text' } as MessageEvent);
    expect(h.frame.mock.calls.map((call) => call[1])).toEqual([Uint8Array.from([3, 4]), Uint8Array.from([5, 6])]);

    ws.onclose?.({} as CloseEvent);
    expect(h.linkDown).toHaveBeenCalledWith(link);
    await vi.advanceTimersByTimeAsync(10);
    expect(FakeWebSocket.instances).toHaveLength(2);
    transport.stop();
    expect(FakeWebSocket.instances[1].close).toHaveBeenCalledOnce();
  });

  it('nudges a failed connection without waiting for the backoff timer', () => {
    vi.useFakeTimers();
    let attempts = 0;
    class FailOnce extends FakeWebSocket {
      constructor(url: string) {
        attempts++;
        if (attempts === 1) throw new Error('offline');
        super(url);
      }
    }
    const transport = new WsTransport({ url: 'ws://relay/v1/ws', WebSocketImpl: FailOnce as unknown as typeof WebSocket, minBackoffMs: 100 });
    transport.start(handlers());
    expect(attempts).toBe(1);
    transport.nudge();
    expect(attempts).toBe(2);
    transport.stop();
  });
});

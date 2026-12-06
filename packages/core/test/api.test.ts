import { describe, expect, it, vi } from 'vitest';
import { ApiError, createRoom, decodeInvite, encodeInvite, joinByCode, registerRoom, wsUrl } from '../src';
import { fixedRng, testRoom } from './helpers';

describe('room directory API', () => {
  it('registers a room and returns its code', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ code: 'ABC123' }), { status: 201 }));
    await expect(registerRoom('https://relay.example', testRoom(), fetchMock)).resolves.toBe('ABC123');
    expect(fetchMock).toHaveBeenCalledWith('https://relay.example/v1/rooms', expect.objectContaining({ method: 'POST', body: expect.any(String) }));
    expect(decodeInvite(fetchMock.mock.calls[0][1]?.body as string).name).toBe('Test Kampinos');
  });

  it('reports registration failures with the HTTP status', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    const request = registerRoom('http://relay', testRoom(), fetchMock);
    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ status: 503, message: 'register failed: 503' });
  });

  it('normalizes join codes and decodes the returned invite', async () => {
    const room = createRoom({ name: 'Szukamy', originLat: 52.3, originLng: 20.56 }, fixedRng(7));
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ invite: encodeInvite(room) }), { status: 200 }));
    await expect(joinByCode('https://relay.example', ' ab12cd ', fetchMock)).resolves.toEqual(room);
    expect(fetchMock).toHaveBeenCalledWith('https://relay.example/v1/join', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ code: 'AB12CD' }),
    }));
  });

  it.each([
    [404, 'Nie znaleziono akcji o tym kodzie'],
    [429, 'Zbyt wiele prób. Spróbuj za chwilę lub zeskanuj kod QR'],
    [500, 'join failed: 500'],
  ])('maps join HTTP %i to a stable API error', async (status, message) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status }));
    await expect(joinByCode('http://relay', 'ABC123', fetchMock)).rejects.toMatchObject({ status, message });
  });

  it('builds a websocket URL from the HTTP server URL', () => {
    expect(wsUrl('http://localhost:8080')).toBe('ws://localhost:8080/v1/ws');
    expect(wsUrl('https://relay.example')).toBe('wss://relay.example/v1/ws');
  });
});

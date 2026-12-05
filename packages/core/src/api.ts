import { Room, decodeInvite, encodeInvite } from './room';

/** REST helpers for the server's room directory (the sync itself goes through transports). */

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function registerRoom(baseUrl: string, room: Room, f: typeof fetch = fetch): Promise<string> {
  const res = await f(baseUrl + '/v1/rooms', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: encodeInvite(room) });
  if (!res.ok) throw new ApiError(res.status, 'register failed: ' + res.status);
  return ((await res.json()) as { code: string }).code;
}

/** Look a room up by its 6-char code. Rate limited server-side (429). */
export async function joinByCode(baseUrl: string, code: string, f: typeof fetch = fetch): Promise<Room> {
  const res = await f(baseUrl + '/v1/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim().toUpperCase() }),
  });
  if (res.status === 404) throw new ApiError(404, 'Nie znaleziono akcji o tym kodzie');
  if (res.status === 429) throw new ApiError(429, 'Zbyt wiele prób. Spróbuj za chwilę lub zeskanuj kod QR');
  if (!res.ok) throw new ApiError(res.status, 'join failed: ' + res.status);
  return decodeInvite(((await res.json()) as { invite: string }).invite);
}

export const wsUrl = (baseUrl: string): string => baseUrl.replace(/^http/, 'ws') + '/v1/ws';

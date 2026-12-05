export type Room = {
  id: string; joinCode: string; name: string;
  originLat: number; originLng: number; h3Resolution: number;
};
export type Session = { room: Room; userId: number; nickname: string };
export type Position = { lat: number; lng: number; accuracy: number; timestamp: number };
export type AlertType = "TRACE_FOUND" | "PERSON_FOUND" | "RESCUER_SOS";
export type ManualMode = "CONFIRMED" | "RECHECK" | "INACCESSIBLE" | "AUTO";
export type Priority = 0 | 1 | 2 | 3;
type Base = { id: string; roomId: string; userId: number; timestamp: number; priority: Priority };
export type Event =
  | (Base & { kind: "OBSERVATION"; position: Position; h3: string; leafH3: string | null; trackId?: string; publishPosition: boolean })
  | (Base & { kind: "ALERT"; alertType: AlertType; position: Position | null; h3: string | null; note: string; locationStatus: "FRESH" | "STALE" | "UNKNOWN" })
  | (Base & { kind: "MANUAL"; h3: string; mode: ManualMode });
export type Peer = { userId: number; nickname: string; position: Position; via: "SERVER" | "P2P" };
export type State = {
  session: Session | null;
  tracking: boolean;
  network: "ONLINE_HINT" | "OFFLINE";
  gpsError: string | null;
  lastPosition: Position | null;
  peers: Record<number, Peer>;
  alerts: Extract<Event, {kind:"ALERT"}>[];
  localPending: string[];
  coverageVersion: number;
  error: string | null;
};
export interface RoomGateway {
  create(input: { name: string; nickname: string; originLat: number; originLng: number }): Promise<Session>;
  join(code: string, nickname: string): Promise<Session>;
  // Osoba 4 dostarcza zweryfikowane zaproszenie + unikatowe ID uczestnika.
  joinInvitation(invitation: string, nickname: string): Promise<Session>;
}
export interface SessionStore {
  read(): Promise<Session | null>;
  save(session: Session): Promise<void>;
  clear(): Promise<void>;
}
export interface Outbox {
  // Resolve dopiero po trwałym zapisie; ten sam event.id jest idempotentny.
  enqueue(event: Event): Promise<void>;
  // Podejmuje próbę, nie usuwa przed potwierdzeniem. Osoba 4 realizuje transport.
  requestSync(): Promise<void>;
}
export interface Gps {
  watch(onPosition:(p:Position)=>void, onError:(message:string)=>void):()=>void;
}

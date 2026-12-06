import { PermissionsAndroid, Platform } from 'react-native';
import { Link, Transport, TransportHandlers, fromBase64, toBase64 } from '@hextrop/core';
import { HextropBle, type BleState } from '../../modules/hextrop-ble';

export type { BleState };

/**
 * Peer-to-peer transport over Bluetooth LE: every nearby phone of the same room becomes a Link of kind 'peer'.
 * The native module only moves opaque frames; the sync engine exchanges vectors and ops over them exactly as
 * with the server, and forwards what it learns to its other links. Works with no internet at all.
 */
export class BleTransport implements Transport {
  readonly name = 'ble';
  private h: TransportHandlers | null = null;
  private links = new Map<string, Link>();
  private subs: { remove(): void }[] = [];

  constructor(
    private readonly serviceUuid: string,
    private readonly localId: string,
    private readonly onState?: (s: { state: BleState; peers: number }) => void,
    /** Resolves when it is safe to show the permission dialog: Android shows only one at a time and silently
     *  denies a request made while another dialog (location) is open. */
    private readonly askWhen: Promise<unknown> = Promise.resolve(),
  ) {}

  static get available(): boolean {
    try {
      return !!HextropBle && HextropBle.isSupported();
    } catch {
      return false;
    }
  }

  start(h: TransportHandlers): void {
    const ble = HextropBle;
    if (!ble) return;
    this.h = h;
    this.subs = [
      ble.addListener('peerConnected', ({ peerId }) => {
        this.down(peerId); // a reconnect replaces the old link
        const link: Link = {
          id: 'ble:' + peerId,
          kind: 'peer',
          maxFrame: 16 * 1024,
          send: (frame) => ble.send(peerId, toBase64(frame)),
          close: () => {},
        };
        this.links.set(peerId, link);
        this.h?.linkUp(link);
      }),
      ble.addListener('peerDisconnected', ({ peerId }) => this.down(peerId)),
      ble.addListener('message', ({ peerId, data }) => {
        const link = this.links.get(peerId);
        if (!link) return;
        let bytes: Uint8Array;
        try {
          bytes = fromBase64(data);
        } catch {
          return;
        }
        this.h?.frame(link, bytes);
      }),
      ble.addListener('state', (s) => this.onState?.({ state: s.state, peers: s.peers })),
    ];
    void this.askWhen.catch(() => {}).then(requestBlePermissions).then((ok) => {
      if (ok && this.h) void ble.start(this.serviceUuid, this.localId);
      else this.onState?.({ state: 'unauthorized', peers: 0 });
    });
  }

  stop(): void {
    this.h = null;
    for (const s of this.subs) s.remove();
    this.subs = [];
    for (const id of [...this.links.keys()]) this.links.delete(id);
    void HextropBle?.stop();
  }

  private down(peerId: string) {
    const link = this.links.get(peerId);
    if (!link) return;
    this.links.delete(peerId);
    this.h?.linkDown(link);
  }
}

/** Android 12+: nearby-devices permissions at runtime. Older Android: location (already asked for GPS). iOS: system prompt on first use. */
export async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const P = PermissionsAndroid.PERMISSIONS;
  const need =
    Number(Platform.Version) >= 31
      ? [P.BLUETOOTH_SCAN, P.BLUETOOTH_ADVERTISE, P.BLUETOOTH_CONNECT]
      : [P.ACCESS_FINE_LOCATION];
  const res = await PermissionsAndroid.requestMultiple(need);
  return need.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED);
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionsAndroid, Platform } from 'react-native';
import { toBase64 } from '@hextrop/core';
import { BleTransport, requestBlePermissions } from './ble';
import type { Link, TransportHandlers } from '@hextrop/core';

const bridge = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: any) => void>>();
  return {
    listeners,
    isSupported: vi.fn(() => true),
    addListener: vi.fn((event: string, listener: (payload: any) => void) => {
      const callbacks = listeners.get(event) ?? new Set<(payload: any) => void>();
      callbacks.add(listener);
      listeners.set(event, callbacks);
      return { remove: vi.fn(() => callbacks.delete(listener)) };
    }),
    start: vi.fn(async () => {}),
    send: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    emit(event: string, payload: any) {
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
  };
});

vi.mock('../../modules/hextrop-ble', () => ({ HextropBle: bridge }));

function handlers() {
  return { linkUp: vi.fn(), linkDown: vi.fn(), frame: vi.fn() } satisfies TransportHandlers;
}

beforeEach(() => {
  vi.clearAllMocks();
  bridge.listeners.clear();
  bridge.isSupported.mockReturnValue(true);
  Platform.OS = 'ios';
  Platform.Version = '0';
});

afterEach(() => vi.restoreAllMocks());

describe('BLE platform permissions', () => {
  it('does not request Android permissions on iOS', async () => {
    Platform.OS = 'ios';
    const request = vi.spyOn(PermissionsAndroid, 'requestMultiple');
    await expect(requestBlePermissions()).resolves.toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it('requests nearby-device permissions on Android 12 and newer', async () => {
    Platform.OS = 'android';
    Platform.Version = 33;
    const request = vi.spyOn(PermissionsAndroid, 'requestMultiple');

    await expect(requestBlePermissions()).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
  });

  it('uses location permission on older Android and denies partial grants', async () => {
    Platform.OS = 'android';
    Platform.Version = 30;
    const request = vi.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({
      [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]: PermissionsAndroid.RESULTS.DENIED,
    });

    await expect(requestBlePermissions()).resolves.toBe(false);
    expect(request).toHaveBeenCalledWith([PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]);
  });
});

describe('BLE transport', () => {
  it('reports support and safely handles a native support-check failure', () => {
    expect(BleTransport.available).toBe(true);
    bridge.isSupported.mockReturnValue(false);
    expect(BleTransport.available).toBe(false);
    bridge.isSupported.mockImplementation(() => { throw new Error('native bridge unavailable'); });
    expect(BleTransport.available).toBe(false);
  });

  it('starts the native bridge, exchanges frames, and removes peer links and listeners', async () => {
    const h = handlers();
    const onState = vi.fn();
    const transport = new BleTransport('service-id', 'phone-id', onState);
    transport.start(h);
    await vi.waitFor(() => expect(bridge.start).toHaveBeenCalledWith('service-id', 'phone-id'));
    expect(bridge.addListener).toHaveBeenCalledTimes(4);

    bridge.emit('peerConnected', { peerId: 'peer-1' });
    const link = h.linkUp.mock.calls[0][0] as Link;
    expect(link).toMatchObject({ id: 'ble:peer-1', kind: 'peer', maxFrame: 16 * 1024 });
    const outgoing = Uint8Array.from([1, 2, 255]);
    await link.send(outgoing);
    expect(bridge.send).toHaveBeenCalledWith('peer-1', toBase64(outgoing));

    bridge.emit('message', { peerId: 'peer-1', data: 'AwQ=' });
    bridge.emit('message', { peerId: 'missing-peer', data: 'BQY=' });
    bridge.emit('message', { peerId: 'peer-1', data: '!' });
    expect(h.frame).toHaveBeenCalledOnce();
    expect(h.frame).toHaveBeenCalledWith(link, Uint8Array.from([3, 4]));

    bridge.emit('state', { state: 'on', peers: 1 });
    expect(onState).toHaveBeenCalledWith({ state: 'on', peers: 1 });

    bridge.emit('peerConnected', { peerId: 'peer-1' }); // replacing a connection closes the previous logical link
    expect(h.linkDown).toHaveBeenCalledWith(link);
    bridge.emit('peerDisconnected', { peerId: 'peer-1' });
    expect(h.linkDown).toHaveBeenCalledTimes(2);

    transport.stop();
    expect(bridge.stop).toHaveBeenCalledOnce();
    expect([...bridge.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });

  it('reports unauthorized state instead of starting Bluetooth when Android permission is denied', async () => {
    Platform.OS = 'android';
    Platform.Version = 33;
    vi.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({});
    const onState = vi.fn();
    const transport = new BleTransport('service-id', 'phone-id', onState);
    transport.start(handlers());

    await vi.waitFor(() => expect(onState).toHaveBeenCalledWith({ state: 'unauthorized', peers: 0 }));
    expect(bridge.start).not.toHaveBeenCalled();
    transport.stop();
  });
});

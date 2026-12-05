import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { concat, utf8 } from './bytes';

export const hmac256 = (key: Uint8Array, msg: Uint8Array): Uint8Array => hmac(sha256, key, msg);

export type Rng = (n: number) => Uint8Array;

/** Default RNG: Web Crypto (Node 20+, browsers, RN with expo-crypto/polyfill). Inject your own on platforms without it. */
export const defaultRng: Rng = (n) => {
  const g = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (!g?.getRandomValues) throw new Error('No secure RNG: pass an Rng explicitly');
  return g.getRandomValues(new Uint8Array(n));
};

export { concat, utf8 };

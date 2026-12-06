import { describe, expect, it, vi } from 'vitest';
import * as Crypto from 'expo-crypto';
import { randomBytes } from './rng';

describe('mobile secure random bytes', () => {
  it('delegates byte generation to Expo Crypto', async () => {
    const generate = vi.spyOn(Crypto, 'getRandomBytes');
    expect(randomBytes(8)).toEqual(new Uint8Array(8).fill(42));
    expect(generate).toHaveBeenCalledWith(8);
  });
});

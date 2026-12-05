import { getRandomBytes } from 'expo-crypto';

export const randomBytes = (n: number): Uint8Array => getRandomBytes(n);

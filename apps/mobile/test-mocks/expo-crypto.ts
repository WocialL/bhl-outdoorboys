export function getRandomBytes(length: number) {
  return new Uint8Array(length).fill(42);
}

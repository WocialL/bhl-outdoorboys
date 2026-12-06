import { describe, expect, it } from 'vitest';
import { cmpBytes, DecodeError, eqBytes, fromBase64, fromBase64Url, fromHex, fromUtf8, Reader, toBase64, toBase64Url, toHex, utf8, Writer } from '../src/bytes';

describe('byte helpers', () => {
  it('round-trips hex and compares byte strings lexicographically', () => {
    const bytes = Uint8Array.from([0, 15, 16, 255]);
    expect(toHex(bytes)).toBe('000f10ff');
    expect(fromHex('000F10ff')).toEqual(bytes);
    expect(() => fromHex('abc')).toThrow(DecodeError);
    expect(() => fromHex('0x')).toThrow(DecodeError);
    expect(cmpBytes(Uint8Array.from([1, 2]), Uint8Array.from([1, 3]))).toBe(-1);
    expect(cmpBytes(Uint8Array.from([1, 4]), Uint8Array.from([1, 3]))).toBe(1);
    expect(cmpBytes(Uint8Array.from([1]), Uint8Array.from([1, 0]))).toBe(-1);
    expect(eqBytes(Uint8Array.from([1, 2]), Uint8Array.from([1, 2]))).toBe(true);
    expect(eqBytes(Uint8Array.from([1]), Uint8Array.from([1, 0]))).toBe(false);
  });

  it('round-trips base64url and padded base64 for every final block size', () => {
    for (const bytes of [new Uint8Array(), Uint8Array.from([1]), Uint8Array.from([1, 2]), Uint8Array.from([1, 2, 3]), utf8('zażółć 🌲')]) {
      const url = toBase64Url(bytes);
      expect(fromBase64Url(url)).toEqual(bytes);
      const standard = toBase64(bytes);
      expect(fromBase64(standard)).toEqual(bytes);
    }
    expect(() => fromBase64Url('a')).toThrow(DecodeError);
    expect(() => fromBase64Url('a=')).toThrow(DecodeError);
  });

  it('reads and writes signed integers, strings, and 64-bit values', () => {
    const encoded = new Writer().i32(-123456).u64(0xfedcba9876543210n).str('żółw').done();
    const reader = new Reader(encoded);
    expect(reader.i32()).toBe(-123456);
    expect(reader.u64()).toBe(0xfedcba9876543210n);
    expect(reader.str()).toBe('żółw');
    expect(reader.left).toBe(0);
    expect(() => new Reader(Uint8Array.from([1, 2])).str(0)).toThrow(DecodeError);
  });

  it('rejects truncated reads and malformed UTF-8', () => {
    expect(() => new Reader(new Uint8Array()).u8()).toThrow(DecodeError);
    expect(() => new Reader(new Uint8Array(3)).i32()).toThrow(DecodeError);
    expect(() => new Reader(new Uint8Array(7)).u64()).toThrow(DecodeError);
    expect(() => new Reader(new Uint8Array(1)).bytes(-1)).toThrow(DecodeError);
    expect(() => fromUtf8(Uint8Array.from([0xff]))).toThrow(DecodeError);
  });
});

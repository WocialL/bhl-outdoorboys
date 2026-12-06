// Byte helpers: hex, base64url, LEB128 varints, a bounds-checked reader.
// Runs unchanged on Node, React Native (Hermes) and browsers: no Buffer, no TextEncoder polyfills beyond ES2022.

export class DecodeError extends Error {}

export function concat(...parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function toHex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

export function fromHex(h: string): Uint8Array {
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new DecodeError('bad hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Lexicographic comparison of byte strings. */
export function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

export function eqBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && cmpBytes(a, b) === 0;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const x = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(x >> 18) & 63] + B64[(x >> 12) & 63];
    if (i + 1 < b.length) s += B64[(x >> 6) & 63];
    if (i + 2 < b.length) s += B64[x & 63];
  }
  return s;
}

export function fromBase64Url(s: string): Uint8Array {
  if (/[^A-Za-z0-9_-]/.test(s) || s.length % 4 === 1) throw new DecodeError('bad base64url');
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** Standard padded base64 (RFC 4648 section 4), as native bridges expect. */
export function toBase64(b: Uint8Array): string {
  const s = toBase64Url(b).replace(/-/g, '+').replace(/_/g, '/');
  return s + '='.repeat((4 - (s.length % 4)) % 4);
}

export function fromBase64(s: string): Uint8Array {
  return fromBase64Url(s.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'));
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
export const utf8 = (s: string): Uint8Array => enc.encode(s);
export const fromUtf8 = (b: Uint8Array): string => {
  try {
    return dec.decode(b);
  } catch {
    throw new DecodeError('bad utf8');
  }
};

/** Append-only byte writer. */
export class Writer {
  private buf: number[] = [];
  u8(v: number): this {
    this.buf.push(v & 0xff);
    return this;
  }
  i32(v: number): this {
    const x = v | 0;
    this.buf.push((x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff);
    return this;
  }
  bytes(b: Uint8Array): this {
    for (let i = 0; i < b.length; i++) this.buf.push(b[i]);
    return this;
  }
  /** Canonical LEB128 for a non-negative safe integer or bigint < 2^64. */
  uvarint(v: number | bigint): this {
    let x = BigInt(v);
    if (x < 0n || x >= 1n << 64n) throw new RangeError('uvarint out of range');
    while (x >= 0x80n) {
      this.buf.push(Number(x & 0x7fn) | 0x80);
      x >>= 7n;
    }
    this.buf.push(Number(x));
    return this;
  }
  u64(v: bigint): this {
    for (let s = 56n; s >= 0n; s -= 8n) this.buf.push(Number((v >> s) & 0xffn));
    return this;
  }
  str(s: string): this {
    const b = utf8(s);
    return this.uvarint(b.length).bytes(b);
  }
  done(): Uint8Array {
    return Uint8Array.from(this.buf);
  }
}

/** Bounds-checked reader; every failure throws DecodeError. */
export class Reader {
  pos = 0;
  constructor(public readonly b: Uint8Array, start = 0) {
    this.pos = start;
  }
  get left(): number {
    return this.b.length - this.pos;
  }
  private need(n: number) {
    if (n < 0 || this.pos + n > this.b.length) throw new DecodeError('truncated');
  }
  u8(): number {
    this.need(1);
    return this.b[this.pos++];
  }
  i32(): number {
    this.need(4);
    const v = (this.b[this.pos] << 24) | (this.b[this.pos + 1] << 16) | (this.b[this.pos + 2] << 8) | this.b[this.pos + 3];
    this.pos += 4;
    return v | 0;
  }
  bytes(n: number): Uint8Array {
    this.need(n);
    const out = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  rest(): Uint8Array {
    return this.bytes(this.left);
  }
  u64(): bigint {
    this.need(8);
    let v = 0n;
    for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(this.b[this.pos++]);
    return v;
  }
  /** Canonical LEB128 as bigint. */
  uvarintBig(): bigint {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i++) {
      const byte = this.u8();
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        if (i > 0 && byte === 0) throw new DecodeError('non-canonical varint');
        if (result >= 1n << 64n) throw new DecodeError('varint overflow');
        return result;
      }
      shift += 7n;
    }
    throw new DecodeError('varint too long');
  }
  /** Varint that must fit a JS safe integer. */
  uvarint(): number {
    const v = this.uvarintBig();
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new DecodeError('varint exceeds 2^53');
    return Number(v);
  }
  str(max = 1 << 16): string {
    const n = this.uvarint();
    if (n > max) throw new DecodeError('string too long');
    return fromUtf8(this.bytes(n));
  }
}

// Package proto implements Hextrop sync protocol v1 (docs/PROTOCOL.md).
//
// The wire format is a compact binary layout (LEB128 varints, fixed-size ids, HMAC tags over the exact
// bytes), byte-for-byte compatible with packages/core; docs/protocol-vectors.json is the referee.
// The server never re-encodes ops or presence: it verifies and relays the bytes it received.
package proto

import (
	"encoding/binary"
	"errors"
)

var (
	ErrTruncated    = errors.New("proto: truncated")
	ErrNonCanonical = errors.New("proto: non-canonical varint")
	ErrOverflow     = errors.New("proto: varint overflow")
	ErrVersion      = errors.New("proto: unsupported version")
	ErrMalformed    = errors.New("proto: malformed")
)

// maxSafe is the largest integer a JavaScript peer can represent exactly (2^53-1); the spec caps varints there.
const maxSafe = 1<<53 - 1

// decoder consumes a byte slice from the front. The first error sticks and later reads return zero values,
// so callers decode a whole structure and check d.err once.
type decoder struct {
	b   []byte
	err error
}

func (d *decoder) fail(err error) {
	if d.err == nil {
		d.err = err
	}
}

func (d *decoder) bytes(n int) []byte {
	if d.err != nil {
		return nil
	}
	if n < 0 || n > len(d.b) {
		d.fail(ErrTruncated)
		return nil
	}
	out := d.b[:n:n]
	d.b = d.b[n:]
	return out
}

func (d *decoder) rest() []byte { return d.bytes(len(d.b)) }

func (d *decoder) byte() byte {
	if b := d.bytes(1); b != nil {
		return b[0]
	}
	return 0
}

func (d *decoder) int32() int32 {
	if b := d.bytes(4); b != nil {
		return int32(binary.BigEndian.Uint32(b))
	}
	return 0
}

func (d *decoder) id8() (id [8]byte) {
	copy(id[:], d.bytes(8))
	return
}

func (d *decoder) id16() (id [16]byte) {
	copy(id[:], d.bytes(16))
	return
}

// uvarint reads a canonical (shortest-form) LEB128 value that fits in uint64.
func (d *decoder) uvarint() uint64 {
	if d.err != nil {
		return 0
	}
	v, n := binary.Uvarint(d.b)
	switch {
	case n == 0:
		d.fail(ErrTruncated)
		return 0
	case n < 0:
		d.fail(ErrOverflow)
		return 0
	case n != uvarintLen(v):
		d.fail(ErrNonCanonical)
		return 0
	}
	d.b = d.b[n:]
	return v
}

// safe reads a varint that must fit a JS safe integer.
func (d *decoder) safe() uint64 {
	v := d.uvarint()
	if v > maxSafe {
		d.fail(ErrOverflow)
		return 0
	}
	return v
}

// count reads a length/count prefix and rejects values above max.
func (d *decoder) count(max uint64) int {
	n := d.safe()
	if n > max {
		d.fail(ErrMalformed)
		return 0
	}
	return int(n)
}

func uvarintLen(v uint64) int {
	n := 1
	for ; v >= 0x80; v >>= 7 {
		n++
	}
	return n
}

// Encoding side: plain append helpers over []byte.

func appendUvarint(b []byte, v uint64) []byte { return binary.AppendUvarint(b, v) }

func appendInt32(b []byte, v int32) []byte { return binary.BigEndian.AppendUint32(b, uint32(v)) }

func appendBytes(b []byte, p []byte) []byte {
	b = appendUvarint(b, uint64(len(p)))
	return append(b, p...)
}

// Package proto implements Siatka sync protocol v1 (see docs/PROTOCOL.md).
// It must stay byte-for-byte compatible with packages/core; protocol/vectors/v1.json is the referee.
package proto

import (
	"errors"
	"math"
)

var (
	ErrTruncated    = errors.New("proto: truncated")
	ErrNonCanonical = errors.New("proto: non-canonical varint")
	ErrOverflow     = errors.New("proto: varint overflow")
	ErrVersion      = errors.New("proto: unsupported version")
	ErrMalformed    = errors.New("proto: malformed")
)

// Reader is a bounds-checked cursor; the first error sticks and later reads return zero values.
type Reader struct {
	B   []byte
	Pos int
	Err error
}

func NewReader(b []byte) *Reader { return &Reader{B: b} }

func (r *Reader) fail(e error) {
	if r.Err == nil {
		r.Err = e
	}
}

func (r *Reader) Left() int { return len(r.B) - r.Pos }

func (r *Reader) Bytes(n int) []byte {
	if r.Err != nil {
		return nil
	}
	if n < 0 || r.Pos+n > len(r.B) {
		r.fail(ErrTruncated)
		return nil
	}
	out := r.B[r.Pos : r.Pos+n]
	r.Pos += n
	return out
}

func (r *Reader) Rest() []byte { return r.Bytes(r.Left()) }

func (r *Reader) U8() byte {
	b := r.Bytes(1)
	if b == nil {
		return 0
	}
	return b[0]
}

func (r *Reader) I32() int32 {
	b := r.Bytes(4)
	if b == nil {
		return 0
	}
	return int32(uint32(b[0])<<24 | uint32(b[1])<<16 | uint32(b[2])<<8 | uint32(b[3]))
}

func (r *Reader) U64() uint64 {
	b := r.Bytes(8)
	if b == nil {
		return 0
	}
	var v uint64
	for _, x := range b {
		v = v<<8 | uint64(x)
	}
	return v
}

// Uvarint reads canonical LEB128 (max 10 bytes, must fit in uint64).
func (r *Reader) Uvarint() uint64 {
	var result uint64
	var shift uint
	for i := 0; i < 10; i++ {
		b := r.U8()
		if r.Err != nil {
			return 0
		}
		if i == 9 && b > 1 {
			r.fail(ErrOverflow)
			return 0
		}
		result |= uint64(b&0x7f) << shift
		if b&0x80 == 0 {
			if i > 0 && b == 0 {
				r.fail(ErrNonCanonical)
				return 0
			}
			return result
		}
		shift += 7
	}
	r.fail(ErrOverflow)
	return 0
}

// UvarintSafe reads a varint that must fit a JS safe integer (2^53-1), the portability limit in the spec.
func (r *Reader) UvarintSafe() uint64 {
	v := r.Uvarint()
	if v > math.MaxInt64>>10 { // 2^53 - 1 bound is 1<<53; MaxInt64>>10 = 2^53-1
		r.fail(ErrOverflow)
		return 0
	}
	return v
}

// Writer appends protocol primitives.
type Writer struct{ B []byte }

func (w *Writer) U8(v byte)      { w.B = append(w.B, v) }
func (w *Writer) Bytes(b []byte) { w.B = append(w.B, b...) }
func (w *Writer) I32(v int32) {
	u := uint32(v)
	w.B = append(w.B, byte(u>>24), byte(u>>16), byte(u>>8), byte(u))
}
func (w *Writer) U64(v uint64) {
	for s := 56; s >= 0; s -= 8 {
		w.B = append(w.B, byte(v>>uint(s)))
	}
}
func (w *Writer) Uvarint(v uint64) {
	for v >= 0x80 {
		w.B = append(w.B, byte(v)|0x80)
		v >>= 7
	}
	w.B = append(w.B, byte(v))
}

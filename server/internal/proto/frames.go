package proto

import (
	"bytes"
	"maps"
	"slices"
)

const Version = 1

// Kind identifies a frame: ver | kind | rid | body.
type Kind byte

const (
	KHello    Kind = 1 // token16, vector
	KSync     Kind = 2 // vector, ops
	KOps      Kind = 3 // ops
	KVector   Kind = 4 // vector
	KError    Kind = 5 // code, message
	KPresence Kind = 6 // presence records
)

const (
	ErrCodeVersion   = 1
	ErrCodeAuth      = 2
	ErrCodeRate      = 3
	ErrCodeMalformed = 4
	ErrCodeTooLarge  = 5
	ErrCodeNotFound  = 6
)

const MaxNick = 32

// Vector maps author -> highest contiguous seq held.
type Vector map[[8]byte]uint64

// Presence is an ephemeral, signed "I am here" record (not part of the op log).
type Presence struct {
	Author [8]byte
	PN     uint64 // per-author counter, last writer wins
	LatE7  int32
	LngE7  int32
	Acc    uint64 // metres
	T      uint64
	Nick   string
	Tag    [TagLen]byte
	Raw    []byte
}

// Frame is the decoded form of every message on a link. Only the fields of its Kind are set.
type Frame struct {
	Kind     Kind
	RID      [8]byte
	Token    [16]byte
	Vector   Vector
	Ops      []Op
	Presence []Presence
	Code     byte
	Msg      string
}

// DecodeFrame returns (nil, nil) for an unknown kind (must be ignored) and ErrVersion for an unknown version.
func DecodeFrame(b []byte) (*Frame, error) {
	d := decoder{b: b}
	if v := d.byte(); d.err == nil && v != Version {
		return nil, ErrVersion
	}
	f := &Frame{Kind: Kind(d.byte()), RID: d.id8()}
	if d.err != nil {
		return nil, d.err
	}
	switch f.Kind {
	case KHello:
		f.Token = d.id16()
		f.Vector = decodeVector(&d)
	case KSync:
		f.Vector = decodeVector(&d)
		f.Ops = decodeOps(&d)
	case KOps:
		f.Ops = decodeOps(&d)
	case KVector:
		f.Vector = decodeVector(&d)
	case KError:
		f.Code = d.byte()
		f.Msg = string(d.rest())
	case KPresence:
		n := d.count(MaxVector)
		for range n {
			f.Presence = append(f.Presence, decodePresence(&d))
		}
	default:
		return nil, nil
	}
	if d.err != nil {
		return nil, d.err
	}
	return f, nil
}

func (f *Frame) Encode() []byte {
	b := []byte{Version, byte(f.Kind)}
	b = append(b, f.RID[:]...)
	switch f.Kind {
	case KHello:
		b = append(b, f.Token[:]...)
		b = appendVector(b, f.Vector)
	case KSync:
		b = appendVector(b, f.Vector)
		b = appendOps(b, f.Ops)
	case KOps:
		b = appendOps(b, f.Ops)
	case KVector:
		b = appendVector(b, f.Vector)
	case KError:
		b = append(b, f.Code)
		b = append(b, f.Msg...)
	case KPresence:
		b = appendUvarint(b, uint64(len(f.Presence)))
		for _, p := range f.Presence {
			b = append(b, p.Raw...)
		}
	}
	return b
}

func ErrorFrame(rid [8]byte, code byte, msg string) []byte {
	return (&Frame{Kind: KError, RID: rid, Code: code, Msg: msg}).Encode()
}

func decodeVector(d *decoder) Vector {
	n := d.count(MaxVector)
	v := make(Vector, n)
	for range n {
		author := d.id8()
		v[author] = d.safe()
	}
	return v
}

// appendVector writes authors in ascending byte order, so equal vectors encode identically.
func appendVector(b []byte, v Vector) []byte {
	authors := slices.SortedFunc(maps.Keys(v), func(x, y [8]byte) int { return bytes.Compare(x[:], y[:]) })
	b = appendUvarint(b, uint64(len(authors)))
	for _, a := range authors {
		b = append(b, a[:]...)
		b = appendUvarint(b, v[a])
	}
	return b
}

func decodeOps(d *decoder) []Op {
	n := d.count(maxOpsInFrame)
	var ops []Op
	for range n {
		o := decodeOp(d)
		if d.err != nil {
			return nil
		}
		ops = append(ops, o)
	}
	return ops
}

func appendOps(b []byte, ops []Op) []byte {
	b = appendUvarint(b, uint64(len(ops)))
	for _, o := range ops {
		b = append(b, o.Raw...)
	}
	return b
}

func decodePresence(d *decoder) Presence {
	start := d.b
	p := Presence{Author: d.id8(), PN: d.safe(), LatE7: d.int32(), LngE7: d.int32(), Acc: d.safe(), T: d.safe()}
	p.Nick = string(d.bytes(d.count(MaxNick)))
	copy(p.Tag[:], d.bytes(TagLen))
	if d.err != nil {
		return Presence{}
	}
	p.Raw = bytes.Clone(start[:len(start)-len(d.b)])
	return p
}

// DecodePresence parses exactly one presence record (as stored by the server).
func DecodePresence(b []byte) (Presence, error) {
	d := decoder{b: b}
	p := decodePresence(&d)
	if d.err == nil && len(d.b) != 0 {
		return Presence{}, ErrMalformed
	}
	return p, d.err
}

func (p *Presence) Verify(k Keys, rid [8]byte) bool {
	return len(p.Raw) > TagLen && validLatLng(p.LatE7, p.LngE7) && k.verify(rid, p.Raw[:len(p.Raw)-TagLen], p.Tag)
}

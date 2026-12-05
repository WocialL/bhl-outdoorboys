package proto

import (
	"crypto/hmac"
)

const (
	Ver       = 1
	KHello    = 1
	KSync     = 2
	KOps      = 3
	KVector   = 4
	KError    = 5
	KPresence = 6

	ErrCodeVersion   = 1
	ErrCodeAuth      = 2
	ErrCodeRate      = 3
	ErrCodeMalformed = 4
	ErrCodeTooLarge  = 5
	ErrCodeNotFound  = 6

	MaxNick = 32
)

type Vector map[[8]byte]uint64

type Presence struct {
	Author [8]byte
	PN     uint64
	LatE7  int32
	LngE7  int32
	Acc    uint64
	T      uint64
	Nick   string
	Tag    [8]byte
	Raw    []byte
}

type Frame struct {
	Kind     byte
	RID      [8]byte
	Token    [16]byte
	Vector   Vector
	Ops      []Op
	Presence []Presence
	Code     byte
	Msg      string
}

func readVector(r *Reader) Vector {
	n := r.UvarintSafe()
	if r.Err == nil && n > MaxVector {
		r.fail(ErrMalformed)
	}
	v := Vector{}
	for i := uint64(0); i < n && r.Err == nil; i++ {
		var a [8]byte
		copy(a[:], r.Bytes(8))
		v[a] = r.UvarintSafe()
	}
	return v
}

func writeVector(w *Writer, v Vector) {
	keys := make([][8]byte, 0, len(v))
	for k := range v {
		keys = append(keys, k)
	}
	sortAuthors(keys)
	w.Uvarint(uint64(len(keys)))
	for _, k := range keys {
		w.Bytes(k[:])
		w.Uvarint(v[k])
	}
}

func sortAuthors(a [][8]byte) {
	for i := 1; i < len(a); i++ {
		for j := i; j > 0 && compare8(a[j], a[j-1]) < 0; j-- {
			a[j], a[j-1] = a[j-1], a[j]
		}
	}
}

func readOps(r *Reader) []Op {
	n := r.UvarintSafe()
	if r.Err == nil && n > 100000 {
		r.fail(ErrMalformed)
	}
	var ops []Op
	for i := uint64(0); i < n && r.Err == nil; i++ {
		o, err := ReadOp(r)
		if err != nil {
			r.fail(err)
			break
		}
		ops = append(ops, o)
	}
	return ops
}

// DecodeFrame returns (nil, nil) for an unknown kind (must be ignored) and ErrVersion for an unknown version.
func DecodeFrame(b []byte) (*Frame, error) {
	r := NewReader(b)
	ver := r.U8()
	if r.Err == nil && ver != Ver {
		return nil, ErrVersion
	}
	f := &Frame{Kind: r.U8()}
	copy(f.RID[:], r.Bytes(8))
	if r.Err != nil {
		return nil, r.Err
	}
	switch f.Kind {
	case KHello:
		copy(f.Token[:], r.Bytes(16))
		f.Vector = readVector(r)
	case KSync:
		f.Vector = readVector(r)
		f.Ops = readOps(r)
	case KOps:
		f.Ops = readOps(r)
	case KVector:
		f.Vector = readVector(r)
	case KError:
		f.Code = r.U8()
		f.Msg = string(r.Rest())
	case KPresence:
		n := r.UvarintSafe()
		for i := uint64(0); i < n && r.Err == nil; i++ {
			f.Presence = append(f.Presence, ReadPresence(r))
		}
	default:
		return nil, nil
	}
	if r.Err != nil {
		return nil, r.Err
	}
	return f, nil
}

func (f *Frame) Encode() []byte {
	w := &Writer{}
	w.U8(Ver)
	w.U8(f.Kind)
	w.Bytes(f.RID[:])
	switch f.Kind {
	case KHello:
		w.Bytes(f.Token[:])
		writeVector(w, f.Vector)
	case KSync:
		writeVector(w, f.Vector)
		writeOps(w, f.Ops)
	case KOps:
		writeOps(w, f.Ops)
	case KVector:
		writeVector(w, f.Vector)
	case KError:
		w.U8(f.Code)
		w.Bytes([]byte(f.Msg))
	case KPresence:
		w.Uvarint(uint64(len(f.Presence)))
		for _, p := range f.Presence {
			w.Bytes(p.Raw)
		}
	}
	return w.B
}

func writeOps(w *Writer, ops []Op) {
	w.Uvarint(uint64(len(ops)))
	for _, o := range ops {
		w.Bytes(o.Raw)
	}
}

func ReadPresence(r *Reader) Presence {
	start := r.Pos
	var p Presence
	copy(p.Author[:], r.Bytes(8))
	p.PN = r.UvarintSafe()
	p.LatE7 = r.I32()
	p.LngE7 = r.I32()
	p.Acc = r.UvarintSafe()
	p.T = r.UvarintSafe()
	nl := r.UvarintSafe()
	if r.Err == nil && nl > MaxNick {
		r.fail(ErrMalformed)
	}
	p.Nick = string(r.Bytes(int(nl)))
	copy(p.Tag[:], r.Bytes(TagLen))
	if r.Err == nil {
		p.Raw = append([]byte(nil), r.B[start:r.Pos]...)
	}
	return p
}

func (p *Presence) Verify(k Keys, rid [8]byte) bool {
	if len(p.Raw) < TagLen || p.LatE7 > 900000000 || p.LatE7 < -900000000 || p.LngE7 > 1800000000 || p.LngE7 < -1800000000 {
		return false
	}
	body := p.Raw[:len(p.Raw)-TagLen]
	want := mac(k.Mac[:], append(append([]byte(nil), rid[:]...), body...))[:TagLen]
	return hmac.Equal(want, p.Tag[:])
}

func ErrorFrame(rid [8]byte, code byte, msg string) []byte {
	return (&Frame{Kind: KError, RID: rid, Code: code, Msg: msg}).Encode()
}

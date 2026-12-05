package proto

import (
	"crypto/hmac"
	"sort"
)

const (
	OpCover   = 1
	OpAlert   = 2
	OpResolve = 3
	OpManual  = 4

	MaxPayload    = 16384
	MaxCoverCells = 1000
	MaxVector     = 4096
	TagLen        = 8
)

type Op struct {
	Author  [8]byte
	Seq     uint64
	LC      uint64
	Type    byte
	Payload []byte
	Tag     [8]byte
	Raw     []byte // canonical encoding including tag
}

func (o *Op) ID() OpID { return OpID{o.Author, o.Seq} }

type OpID struct {
	Author [8]byte
	Seq    uint64
}

// Class: 0 urgent (alerts), 1 normal, 2 bulk (coverage).
func Class(t byte) int {
	switch t {
	case OpAlert, OpResolve:
		return 0
	case OpCover:
		return 2
	}
	return 1
}

func ReadOp(r *Reader) (Op, error) {
	start := r.Pos
	var o Op
	copy(o.Author[:], r.Bytes(8))
	o.Seq = r.UvarintSafe()
	o.LC = r.UvarintSafe()
	o.Type = r.U8()
	plen := r.UvarintSafe()
	if r.Err == nil && (o.Seq < 1 || plen > MaxPayload) {
		r.fail(ErrMalformed)
	}
	o.Payload = r.Bytes(int(plen))
	copy(o.Tag[:], r.Bytes(TagLen))
	if r.Err != nil {
		return Op{}, r.Err
	}
	o.Raw = append([]byte(nil), r.B[start:r.Pos]...)
	return o, nil
}

func DecodeOp(b []byte) (Op, error) {
	r := NewReader(b)
	o, err := ReadOp(r)
	if err == nil && r.Left() != 0 {
		return Op{}, ErrMalformed
	}
	return o, err
}

// Verify checks the 8-byte HMAC tag over rid || (op bytes before tag).
func (o *Op) Verify(k Keys, rid [8]byte) bool {
	body := o.Raw[:len(o.Raw)-TagLen]
	want := mac(k.Mac[:], append(append([]byte(nil), rid[:]...), body...))[:TagLen]
	return hmac.Equal(want, o.Tag[:])
}

// ParseCover decodes a COVER payload; ok=false when malformed (the op is then inert).
func ParseCover(p []byte) (cells []uint64, ok bool) {
	r := NewReader(p)
	n := r.Uvarint()
	if r.Err != nil || n < 1 || n > MaxCoverCells {
		return nil, false
	}
	var prev uint64
	for i := uint64(0); i < n; i++ {
		d := r.Uvarint()
		if r.Err != nil || (i > 0 && d == 0) {
			return nil, false
		}
		if i == 0 {
			prev = d
		} else {
			if prev+d < prev {
				return nil, false
			}
			prev += d
		}
		if !ValidCell(prev, LeafRes) {
			return nil, false
		}
		cells = append(cells, prev)
	}
	return cells, true
}

// SortForSend orders ops urgent-first, then by author and seq (deterministic).
func SortForSend(ops []Op) {
	sort.SliceStable(ops, func(i, j int) bool {
		ci, cj := Class(ops[i].Type), Class(ops[j].Type)
		if ci != cj {
			return ci < cj
		}
		if c := compare8(ops[i].Author, ops[j].Author); c != 0 {
			return c < 0
		}
		return ops[i].Seq < ops[j].Seq
	})
}

func compare8(a, b [8]byte) int {
	for i := range a {
		if a[i] != b[i] {
			if a[i] < b[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}

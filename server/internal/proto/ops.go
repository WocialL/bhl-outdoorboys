package proto

import (
	"bytes"
	"cmp"
	"slices"
)

// OpType is the op's payload kind. Unknown types are stored and relayed unchanged (forward compatibility).
type OpType byte

const (
	OpCover   OpType = 1 // set of visited res-12 H3 cells
	OpAlert   OpType = 2 // person / trace found, SOS
	OpResolve OpType = 3 // closes an alert
	OpManual  OpType = 4 // manual cell override (recheck / blocked / done)
)

const (
	TagLen        = 8
	MaxPayload    = 16384
	MaxCoverCells = 1000
	MaxVector     = 4096
	maxOpsInFrame = 100_000
)

// Op is one immutable, authenticated log entry: author | seq | lc | type | payload | tag.
type Op struct {
	Author  [8]byte
	Seq     uint64 // 1, 2, 3... per author
	LC      uint64 // Lamport clock
	Type    OpType
	Payload []byte
	Tag     [TagLen]byte
	Raw     []byte // exact bytes as received; this is what is stored, compared and relayed
}

type OpID struct {
	Author [8]byte
	Seq    uint64
}

func (o *Op) ID() OpID { return OpID{o.Author, o.Seq} }

// Class is the delivery priority: 0 urgent (alerts), 1 normal, 2 bulk (coverage).
func Class(t OpType) int {
	switch t {
	case OpAlert, OpResolve:
		return 0
	case OpCover:
		return 2
	default:
		return 1
	}
}

func decodeOp(d *decoder) Op {
	start := d.b
	o := Op{Author: d.id8(), Seq: d.safe(), LC: d.safe(), Type: OpType(d.byte())}
	o.Payload = d.bytes(d.count(MaxPayload))
	copy(o.Tag[:], d.bytes(TagLen))
	if d.err == nil && o.Seq < 1 {
		d.fail(ErrMalformed)
	}
	if d.err != nil {
		return Op{}
	}
	o.Raw = bytes.Clone(start[:len(start)-len(d.b)])
	return o
}

// DecodeOp parses exactly one op.
func DecodeOp(b []byte) (Op, error) {
	d := decoder{b: b}
	o := decodeOp(&d)
	if d.err == nil && len(d.b) != 0 {
		return Op{}, ErrMalformed
	}
	return o, d.err
}

// Verify checks the tag against rid || (op bytes before the tag).
func (o *Op) Verify(k Keys, rid [8]byte) bool {
	return len(o.Raw) > TagLen && k.verify(rid, o.Raw[:len(o.Raw)-TagLen], o.Tag)
}

// SignOp builds and signs an op. Phones do this; the server only uses it in tests and tools.
func SignOp(k Keys, rid, author [8]byte, seq, lc uint64, t OpType, payload []byte) Op {
	body := append([]byte(nil), author[:]...)
	body = appendUvarint(body, seq)
	body = appendUvarint(body, lc)
	body = append(body, byte(t))
	body = appendBytes(body, payload)
	tag := k.tag(rid, body)
	o, err := DecodeOp(append(body, tag[:]...))
	if err != nil {
		panic(err) // only reachable with out-of-range arguments
	}
	return o
}

// SortForSend orders ops urgent-first, then by author and seq (deterministic).
func SortForSend(ops []Op) {
	slices.SortStableFunc(ops, func(a, b Op) int {
		return cmp.Or(
			cmp.Compare(Class(a.Type), Class(b.Type)),
			bytes.Compare(a.Author[:], b.Author[:]),
			cmp.Compare(a.Seq, b.Seq),
		)
	})
}

// DecodeCover reads a COVER payload: count, then cells ascending as deltas. The server does not interpret
// cells (validity is the phones' job); it only counts distinct ones for diagnostics.
func DecodeCover(p []byte) ([]uint64, bool) {
	d := decoder{b: p}
	n := d.count(MaxCoverCells)
	if d.err != nil || n == 0 {
		return nil, false
	}
	cells := make([]uint64, 0, n)
	var cell uint64
	for i := range n {
		delta := d.uvarint()
		if d.err != nil || (i > 0 && delta == 0) || cell+delta < cell {
			return nil, false
		}
		cell += delta
		cells = append(cells, cell)
	}
	return cells, true
}

// EncodeCover is the inverse of DecodeCover (tests and tools).
func EncodeCover(cells []uint64) []byte {
	sorted := slices.Clone(cells)
	slices.Sort(sorted)
	sorted = slices.Compact(sorted)
	b := appendUvarint(nil, uint64(len(sorted)))
	var prev uint64
	for _, c := range sorted {
		b = appendUvarint(b, c-prev)
		prev = c
	}
	return b
}

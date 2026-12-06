// Package hub keeps per-room in-memory state (version vector, subscribers, latest presence) in front of the store
// and fans accepted ops out to live connections, urgent ones first.
package hub

import (
	"errors"
	"sync"

	"hextrop/server/internal/proto"
	"hextrop/server/internal/store"
)

type Limits struct {
	MaxOpsPerRoom int
	MaxAuthors    int
	MaxFrameOps   int
}

func DefaultLimits() Limits {
	return Limits{MaxOpsPerRoom: 2_000_000, MaxAuthors: 2000, MaxFrameOps: 2000}
}

var ErrRoomFull = errors.New("hub: room limit reached")

// Conn is a live subscriber. High carries urgent frames (alerts, presence), Low carries bulk. Writers drain High first.
type Conn struct {
	High, Low chan []byte
	Done      chan struct{}
	once      sync.Once
}

func NewConn() *Conn {
	return &Conn{High: make(chan []byte, 256), Low: make(chan []byte, 1024), Done: make(chan struct{})}
}

func (c *Conn) Close() { c.once.Do(func() { close(c.Done) }) }

func (c *Conn) send(ch chan []byte, b []byte) bool {
	select {
	case <-c.Done:
		return false
	default:
	}
	select {
	case ch <- b:
		return true
	default:
		c.Close() // slow consumer: drop the link, the client resyncs by vector on reconnect
		return false
	}
}

func (c *Conn) SendHigh(b []byte) bool { return c.send(c.High, b) }
func (c *Conn) SendLow(b []byte) bool  { return c.send(c.Low, b) }

type Hub struct {
	St    *store.Store
	Lim   Limits
	mu    sync.Mutex
	rooms map[[8]byte]*Room
}

func New(st *store.Store, lim Limits) *Hub { return &Hub{St: st, Lim: lim, rooms: map[[8]byte]*Room{}} }

type Room struct {
	Rec  store.RoomRec
	Keys proto.Keys
	h    *Hub

	mu       sync.Mutex
	upTo     map[[8]byte]uint64
	held     map[[8]byte]map[uint64]struct{}
	maxSeq   map[[8]byte]uint64
	total    int
	subs     map[*Conn]struct{}
	presence map[[8]byte]proto.Presence
}

// Room loads (or returns the cached) room state; nil when the room does not exist.
func (h *Hub) Room(rid [8]byte) (*Room, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r, ok := h.rooms[rid]; ok {
		return r, nil
	}
	rec, err := h.St.RoomByRID(rid)
	if err != nil || rec == nil {
		return nil, err
	}
	r := &Room{Rec: *rec, Keys: rec.Room.Keys(), h: h,
		upTo: map[[8]byte]uint64{}, held: map[[8]byte]map[uint64]struct{}{}, maxSeq: map[[8]byte]uint64{},
		subs: map[*Conn]struct{}{}, presence: map[[8]byte]proto.Presence{}}
	if err := h.St.AuthorSeqs(rid, func(a [8]byte, seq uint64) { r.track(a, seq) }); err != nil {
		return nil, err
	}
	ps, err := h.St.LoadPresence(rid)
	if err != nil {
		return nil, err
	}
	for _, p := range ps {
		r.presence[p.Author] = p
	}
	h.rooms[rid] = r
	return r, nil
}

// Forget drops cached state (used when a room is purged).
func (h *Hub) Forget(rid [8]byte) {
	h.mu.Lock()
	delete(h.rooms, rid)
	h.mu.Unlock()
}

func (r *Room) track(a [8]byte, seq uint64) {
	r.total++
	if seq > r.maxSeq[a] {
		r.maxSeq[a] = seq
	}
	set := r.held[a]
	if set == nil {
		set = map[uint64]struct{}{}
		r.held[a] = set
	}
	set[seq] = struct{}{}
	u := r.upTo[a]
	for {
		if _, ok := set[u+1]; !ok {
			break
		}
		u++
		delete(set, u)
	}
	r.upTo[a] = u
}

func (r *Room) Vector() proto.Vector {
	r.mu.Lock()
	defer r.mu.Unlock()
	v := make(proto.Vector, len(r.upTo))
	for a, u := range r.upTo {
		v[a] = u
	}
	return v
}

func (r *Room) Subscribe(c *Conn) {
	r.mu.Lock()
	r.subs[c] = struct{}{}
	r.mu.Unlock()
}

func (r *Room) Unsubscribe(c *Conn) {
	r.mu.Lock()
	delete(r.subs, c)
	r.mu.Unlock()
}

// Ingest verifies and stores ops, then pushes the newly accepted ones to every other subscriber.
// Invalid ops (bad tag, oversize) are dropped and counted, never stored.
func (r *Room) Ingest(ops []proto.Op, from *Conn) (added, rejected int, err error) {
	var good []proto.Op
	for i := range ops {
		if len(ops[i].Payload) > proto.MaxPayload || !ops[i].Verify(r.Keys, r.Rec.Room.RID) {
			rejected++
			continue
		}
		good = append(good, ops[i])
	}
	if len(good) == 0 {
		return 0, rejected, nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, o := range good {
		if _, known := r.maxSeq[o.Author]; !known && len(r.maxSeq) >= r.h.Lim.MaxAuthors {
			return 0, rejected, ErrRoomFull
		}
	}
	if r.total+len(good) > r.h.Lim.MaxOpsPerRoom {
		return 0, rejected, ErrRoomFull
	}
	fresh, err := r.h.St.InsertOps(r.Rec.Room.RID, good)
	if err != nil {
		return 0, rejected, err
	}
	for _, o := range fresh {
		r.track(o.Author, o.Seq)
	}
	r.h.St.Touch(r.Rec.Room.RID)
	r.broadcastOps(fresh, from)
	return len(fresh), rejected, nil
}

func (r *Room) broadcastOps(fresh []proto.Op, from *Conn) {
	if len(fresh) == 0 {
		return
	}
	var urgent, rest []proto.Op
	for _, o := range fresh {
		if proto.Class(o.Type) == 0 {
			urgent = append(urgent, o)
		} else {
			rest = append(rest, o)
		}
	}
	for c := range r.subs {
		if c == from {
			continue
		}
		for _, f := range ChunkOps(r.Rec.Room.RID, urgent, 48<<10) {
			c.SendHigh(f)
		}
		for _, f := range ChunkOps(r.Rec.Room.RID, rest, 48<<10) {
			c.SendLow(f)
		}
	}
}

func (r *Room) IngestPresence(ps []proto.Presence, from *Conn) int {
	var accepted []proto.Presence
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range ps {
		p := ps[i]
		if !p.Verify(r.Keys, r.Rec.Room.RID) {
			continue
		}
		if cur, ok := r.presence[p.Author]; ok && cur.PN >= p.PN {
			continue
		}
		if len(r.presence) >= r.h.Lim.MaxAuthors {
			continue
		}
		r.presence[p.Author] = p
		_ = r.h.St.UpsertPresence(r.Rec.Room.RID, p)
		accepted = append(accepted, p)
	}
	if len(accepted) > 0 {
		f := (&proto.Frame{Kind: proto.KPresence, RID: r.Rec.Room.RID, Presence: accepted}).Encode()
		for c := range r.subs {
			if c != from {
				c.SendHigh(f)
			}
		}
	}
	return len(accepted)
}

func (r *Room) Presence() []proto.Presence {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]proto.Presence, 0, len(r.presence))
	for _, p := range r.presence {
		out = append(out, p)
	}
	return out
}

// Backlog returns every op the client lacks according to its vector, urgent first.
func (r *Room) Backlog(client proto.Vector) ([]proto.Op, error) {
	r.mu.Lock()
	type want struct {
		a     [8]byte
		after uint64
	}
	var wants []want
	for a, mx := range r.maxSeq {
		if client[a] < mx {
			wants = append(wants, want{a, client[a]})
		}
	}
	r.mu.Unlock()
	var out []proto.Op
	for _, w := range wants {
		ops, err := r.h.St.OpsAfter(r.Rec.Room.RID, w.a, w.after)
		if err != nil {
			return nil, err
		}
		out = append(out, ops...)
	}
	proto.SortForSend(out)
	return out, nil
}

// Stats returns room counters for diagnostics.
func (r *Room) Stats() (ops, authors, subs int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.total, len(r.maxSeq), len(r.subs)
}

// ChunkOps packs ops into OPS frames of at most maxBytes (an op is never split).
func ChunkOps(rid [8]byte, ops []proto.Op, maxBytes int) [][]byte {
	var frames [][]byte
	for len(ops) > 0 {
		n, size := 0, 24
		for n < len(ops) && (n == 0 || size+len(ops[n].Raw) <= maxBytes) && n < 500 {
			size += len(ops[n].Raw)
			n++
		}
		frames = append(frames, (&proto.Frame{Kind: proto.KOps, RID: rid, Ops: ops[:n]}).Encode())
		ops = ops[n:]
	}
	return frames
}

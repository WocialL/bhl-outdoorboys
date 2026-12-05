package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"siatka/server/internal/hub"
	"siatka/server/internal/proto"
	"siatka/server/internal/store"
)

// ---- test helpers (a minimal Go "client": the server itself never signs) -------------------

type testRoom struct {
	room   proto.Room
	invite string
	keys   proto.Keys
}

func newTestRoom(t *testing.T) testRoom {
	t.Helper()
	var r proto.Room
	rand.Read(r.RID[:])
	rand.Read(r.Secret[:])
	r.Name, r.LatE7, r.LngE7, r.RingK, r.Res = "Test", 523000000, 205600000, 12, 11
	w := &proto.Writer{}
	w.U8(1)
	w.Bytes(r.RID[:])
	w.Bytes(r.Secret[:])
	w.I32(r.LatE7)
	w.I32(r.LngE7)
	w.U8(r.RingK)
	w.U8(r.Res)
	w.Bytes([]byte(r.Name))
	inv := proto.InvitePrefix + base64.RawURLEncoding.EncodeToString(w.B)
	return testRoom{r, inv, r.Keys()}
}

func (tr testRoom) sign(author byte, seq, lc uint64, typ byte, payload []byte) proto.Op {
	w := &proto.Writer{}
	var a [8]byte
	for i := range a {
		a[i] = author
	}
	w.Bytes(a[:])
	w.Uvarint(seq)
	w.Uvarint(lc)
	w.U8(typ)
	w.Uvarint(uint64(len(payload)))
	w.Bytes(payload)
	body := append([]byte(nil), w.B...)
	m := hmacTag(tr.keys, tr.room.RID, body)
	raw := append(body, m...)
	op, err := proto.DecodeOp(raw)
	if err != nil {
		panic(err)
	}
	return op
}

// a valid res-12 cell: take a real one and vary the three finest digits.
const baseCell uint64 = 0x8c1f523606b01ff // placeholder, replaced in init by a valid structural cell

func cellN(n int) uint64 {
	c := baseCell
	for d := 0; d < 3; d++ { // digits 12,11,10 at shifts 9,12,15
		shift := uint(9 + 3*d)
		c = c&^(7<<shift) | uint64(n%7)<<shift
		n /= 7
	}
	return c
}

func coverPayload(cells ...uint64) []byte {
	sort.Slice(cells, func(i, j int) bool { return cells[i] < cells[j] })
	w := &proto.Writer{}
	w.Uvarint(uint64(len(cells)))
	var prev uint64
	for i, c := range cells {
		if i == 0 {
			w.Uvarint(c)
		} else {
			w.Uvarint(c - prev)
		}
		prev = c
	}
	return w.B
}

func alertPayload(note string) []byte {
	w := &proto.Writer{}
	w.U8(3)
	w.U8(0)
	w.Uvarint(1_700_000_000)
	w.Bytes([]byte(note))
	return w.B
}

func newServer(t *testing.T, cfg Config) (*httptest.Server, *store.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	h := hub.New(st, hub.DefaultLimits())
	ts := httptest.NewServer(New(h, cfg))
	t.Cleanup(ts.Close)
	return ts, st
}

func register(t *testing.T, ts *httptest.Server, tr testRoom) string {
	t.Helper()
	resp, err := http.Post(ts.URL+"/v1/rooms", "text/plain", strings.NewReader(tr.invite))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct{ Code string }
	json.NewDecoder(resp.Body).Decode(&out)
	if resp.StatusCode != 201 || len(out.Code) != 6 {
		t.Fatalf("register: %d %+v", resp.StatusCode, out)
	}
	return out.Code
}

func dial(t *testing.T, ts *httptest.Server, tr testRoom, vec proto.Vector) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(ts.URL, "http")+"/v1/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	hello := &proto.Frame{Kind: proto.KHello, RID: tr.room.RID, Vector: vec}
	copy(hello.Token[:], tr.keys.Token[:])
	if err := c.Write(ctx, websocket.MessageBinary, hello.Encode()); err != nil {
		t.Fatal(err)
	}
	return c
}

func read(t *testing.T, c *websocket.Conn) *proto.Frame {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, data, err := c.Read(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	f, err := proto.DecodeFrame(data)
	if err != nil || f == nil {
		t.Fatalf("decode: %v", err)
	}
	return f
}

func send(t *testing.T, c *websocket.Conn, tr testRoom, ops ...proto.Op) {
	t.Helper()
	b := (&proto.Frame{Kind: proto.KOps, RID: tr.room.RID, Ops: ops}).Encode()
	if err := c.Write(context.Background(), websocket.MessageBinary, b); err != nil {
		t.Fatal(err)
	}
}

// ---- tests -------------------------------------------------------------------------------------

func TestRoomLifecycleAndJoinRateLimit(t *testing.T) {
	cfg := DefaultConfig()
	cfg.JoinBurst, cfg.JoinPerMinute = 3, 1
	ts, _ := newServer(t, cfg)
	tr := newTestRoom(t)
	code := register(t, ts, tr)

	// idempotent re-register
	resp, _ := http.Post(ts.URL+"/v1/rooms", "text/plain", strings.NewReader(tr.invite))
	if resp.StatusCode != 200 {
		t.Fatalf("re-register: %d", resp.StatusCode)
	}
	// same rid, other secret -> 409
	evil := tr
	evil.room.Secret[0] ^= 1
	w := &proto.Writer{}
	w.U8(1)
	w.Bytes(evil.room.RID[:])
	w.Bytes(evil.room.Secret[:])
	w.I32(1)
	w.I32(1)
	w.U8(12)
	w.U8(11)
	w.Bytes([]byte("X"))
	resp, _ = http.Post(ts.URL+"/v1/rooms", "text/plain", strings.NewReader(proto.InvitePrefix+base64.RawURLEncoding.EncodeToString(w.B)))
	if resp.StatusCode != 409 {
		t.Fatalf("conflict: %d", resp.StatusCode)
	}

	join := func(c string) int {
		resp, err := http.Post(ts.URL+"/v1/join", "application/json", strings.NewReader(`{"code":"`+c+`"}`))
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode == 200 {
			var out struct{ Invite string }
			json.NewDecoder(resp.Body).Decode(&out)
			if out.Invite != tr.invite {
				t.Fatal("invite mismatch")
			}
		}
		return resp.StatusCode
	}
	if s := join(strings.ToLower(code)); s != 200 {
		t.Fatalf("join: %d", s)
	}
	// guessing wrong codes burns the budget, then 429 even for the right code
	var codes []int
	for i := 0; i < 5; i++ {
		codes = append(codes, join("AAAAAA"))
	}
	if codes[len(codes)-1] != 429 {
		t.Fatalf("expected rate limit, got %v", codes)
	}
	if join(code) != 429 {
		t.Fatal("right code must also be limited after abuse")
	}
}

func TestHTTPSyncAuthAndMerge(t *testing.T) {
	ts, _ := newServer(t, DefaultConfig())
	tr := newTestRoom(t)
	register(t, ts, tr)
	post := func(f *proto.Frame, token []byte) (int, *proto.Frame) {
		req, _ := http.NewRequest("POST", ts.URL+"/v1/sync", bytes.NewReader(f.Encode()))
		req.Header.Set("Authorization", "Bearer "+hex.EncodeToString(token))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		buf := new(bytes.Buffer)
		buf.ReadFrom(resp.Body)
		fr, _ := proto.DecodeFrame(buf.Bytes())
		return resp.StatusCode, fr
	}
	ops := []proto.Op{tr.sign(1, 1, 1, proto.OpCover, coverPayload(cellN(1), cellN(2))), tr.sign(1, 2, 2, proto.OpAlert, alertPayload("x"))}
	if code, _ := post(&proto.Frame{Kind: proto.KOps, RID: tr.room.RID, Ops: ops}, []byte("0123456789abcdef")); code != 401 {
		t.Fatalf("bad token: %d", code)
	}
	code, fr := post(&proto.Frame{Kind: proto.KOps, RID: tr.room.RID, Ops: ops}, tr.keys.Token[:])
	if code != 200 || fr.Kind != proto.KVector {
		t.Fatalf("ops: %d %+v", code, fr)
	}
	var a [8]byte
	for i := range a {
		a[i] = 1
	}
	if fr.Vector[a] != 2 {
		t.Fatalf("vector %v", fr.Vector)
	}
	// a forged op is rejected and never advances the vector
	forged := tr.sign(2, 1, 1, proto.OpCover, coverPayload(cellN(3)))
	forged.Raw[len(forged.Raw)-1] ^= 0xff
	forged.Tag[7] ^= 0xff
	_, fr = post(&proto.Frame{Kind: proto.KOps, RID: tr.room.RID, Ops: []proto.Op{forged}}, tr.keys.Token[:])
	if len(fr.Vector) != 1 {
		t.Fatalf("forged op accepted: %v", fr.Vector)
	}
	// a new device syncs from empty and gets everything, alert first
	_, fr = post(&proto.Frame{Kind: proto.KHello, RID: tr.room.RID, Vector: proto.Vector{}}, tr.keys.Token[:])
	if fr.Kind != proto.KSync || len(fr.Ops) != 2 || fr.Ops[0].Type != proto.OpAlert {
		t.Fatalf("hello->sync: %+v", fr)
	}
	// idempotent re-send
	post(&proto.Frame{Kind: proto.KOps, RID: tr.room.RID, Ops: ops}, tr.keys.Token[:])
	_, fr = post(&proto.Frame{Kind: proto.KHello, RID: tr.room.RID, Vector: proto.Vector{a: 2}}, tr.keys.Token[:])
	if len(fr.Ops) != 0 {
		t.Fatal("nothing should be missing")
	}
}

// The core promise: an alert overtakes a large coverage backlog, both for a late joiner and for live subscribers.
func TestAlertOvertakesCoverageBacklog(t *testing.T) {
	ts, _ := newServer(t, DefaultConfig())
	tr := newTestRoom(t)
	register(t, ts, tr)

	producer := dial(t, ts, tr, proto.Vector{})
	if f := read(t, producer); f.Kind != proto.KSync {
		t.Fatalf("expected SYNC first, got %d", f.Kind)
	}
	read(t, producer) // presence
	var seq uint64
	for i := 0; i < 150; i++ { // coverage first ...
		seq++
		send(t, producer, tr, tr.sign(1, seq, seq, proto.OpCover, coverPayload(cellN(i), cellN(i+1))))
		read(t, producer) // VECTOR ack
	}
	seq++ // ... alert LAST
	send(t, producer, tr, tr.sign(1, seq, seq, proto.OpAlert, alertPayload("SOS")))
	read(t, producer)

	late := dial(t, ts, tr, proto.Vector{})
	first := read(t, late)
	if first.Kind != proto.KSync || len(first.Ops) == 0 || first.Ops[0].Type != proto.OpAlert {
		t.Fatalf("late joiner must receive the alert in its very first frame, got kind=%d ops=%d", first.Kind, len(first.Ops))
	}
	got := map[uint64]bool{}
	for _, o := range first.Ops {
		got[o.Seq] = true
	}
	deadline := time.After(5 * time.Second)
	for len(got) < int(seq) {
		select {
		case <-deadline:
			t.Fatalf("backlog incomplete: %d/%d", len(got), seq)
		default:
		}
		f := read(t, late)
		for _, o := range f.Ops {
			got[o.Seq] = true
		}
	}

	// live: a subscriber with queued bulk gets the next alert from the High queue
	live := dial(t, ts, tr, proto.Vector{{1, 1, 1, 1, 1, 1, 1, 1}: seq})
	read(t, live) // SYNC (empty)
	read(t, live) // presence
	seq++
	send(t, producer, tr, tr.sign(1, seq, seq, proto.OpAlert, alertPayload("PERSON")))
	f := read(t, live)
	if f.Kind != proto.KOps || f.Ops[0].Type != proto.OpAlert {
		t.Fatalf("live alert not pushed: %+v", f)
	}
}

func TestWSAuthAndPresence(t *testing.T) {
	ts, _ := newServer(t, DefaultConfig())
	tr := newTestRoom(t)
	register(t, ts, tr)
	bad := tr
	bad.keys.Token[0] ^= 1
	c := dial(t, ts, bad, proto.Vector{})
	if f := read(t, c); f.Kind != proto.KError || f.Code != proto.ErrCodeAuth {
		t.Fatalf("expected auth error, got %+v", f)
	}
}

func TestPersistenceAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	st, _ := store.Open(filepath.Join(dir, "p.db"))
	tr := newTestRoom(t)
	if _, _, err := st.CreateRoom(tr.room, tr.invite, newCode); err != nil {
		t.Fatal(err)
	}
	h := hub.New(st, hub.DefaultLimits())
	room, _ := h.Room(tr.room.RID)
	n, _, err := room.Ingest([]proto.Op{tr.sign(5, 1, 1, proto.OpCover, coverPayload(cellN(4))), tr.sign(5, 2, 2, proto.OpCover, coverPayload(cellN(5)))}, nil)
	if err != nil || n != 2 {
		t.Fatal(n, err)
	}
	st.Close()

	st2, _ := store.Open(filepath.Join(dir, "p.db"))
	defer st2.Close()
	room2, err := hub.New(st2, hub.DefaultLimits()).Room(tr.room.RID)
	if err != nil || room2 == nil {
		t.Fatal(err)
	}
	var a [8]byte
	for i := range a {
		a[i] = 5
	}
	if room2.Vector()[a] != 2 {
		t.Fatalf("vector after restart: %v", room2.Vector())
	}
	if cells, _ := st2.CoverCells(tr.room.RID); cells != 2 {
		t.Fatalf("cover cells %d", cells)
	}
}

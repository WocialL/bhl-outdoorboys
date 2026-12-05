package proto

import (
	"encoding/hex"
	"encoding/json"
	"os"
	"strconv"
	"testing"
)

type vectors struct {
	Room struct {
		RID, Secret, Invite, MacKey, Token string
	} `json:"room"`
	Varints    []struct{ Value, Hex string } `json:"varints"`
	BadVarints []string                      `json:"badVarints"`
	Cells      []struct {
		Hex      string
		Valid12  bool
		Valid11  bool
		Parent11 *string
		Parent10 *string
	} `json:"cells"`
	Ops []struct {
		Name, Author, Payload, Raw string
		Seq, LC                    uint64
		Type                       byte
	} `json:"ops"`
	TamperedCover string                       `json:"tamperedCover"`
	Frames        []struct{ Name, Hex string } `json:"frames"`
	Presence      struct {
		Author, Nick, Raw string
		PN                uint64
	} `json:"presence"`
}

func load(t *testing.T) vectors {
	t.Helper()
	b, err := os.ReadFile("../../../docs/protocol-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func unhex(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func cellFromHex(t *testing.T, s string) uint64 {
	t.Helper()
	v, err := strconv.ParseUint(s, 16, 64)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestVarints(t *testing.T) {
	v := load(t)
	for _, c := range v.Varints {
		want, _ := strconv.ParseUint(c.Value, 10, 64)
		w := &Writer{}
		w.Uvarint(want)
		if hex.EncodeToString(w.B) != c.Hex {
			t.Errorf("encode %s: got %x want %s", c.Value, w.B, c.Hex)
		}
		r := NewReader(unhex(t, c.Hex))
		if got := r.Uvarint(); got != want || r.Err != nil {
			t.Errorf("decode %s: got %d err %v", c.Value, got, r.Err)
		}
	}
	for _, h := range v.BadVarints {
		r := NewReader(unhex(t, h))
		r.Uvarint()
		if r.Err == nil {
			t.Errorf("bad varint %s accepted", h)
		}
	}
}

func TestRoomKeysAndInvite(t *testing.T) {
	v := load(t)
	room, err := DecodeInvite(v.Room.Invite)
	if err != nil {
		t.Fatal(err)
	}
	if hex.EncodeToString(room.RID[:]) != v.Room.RID || hex.EncodeToString(room.Secret[:]) != v.Room.Secret {
		t.Fatal("invite rid/secret mismatch")
	}
	k := room.Keys()
	if hex.EncodeToString(k.Mac[:]) != v.Room.MacKey || hex.EncodeToString(k.Token[:]) != v.Room.Token {
		t.Fatalf("derived keys differ from TS: mac %x token %x", k.Mac, k.Token)
	}
	if _, err := DecodeInvite("hello"); err == nil {
		t.Fatal("junk invite accepted")
	}
}

func TestCells(t *testing.T) {
	for _, c := range load(t).Cells {
		cell := cellFromHex(t, c.Hex)
		if ValidCell(cell, 12) != c.Valid12 || ValidCell(cell, 11) != c.Valid11 {
			t.Errorf("validity mismatch for %s", c.Hex)
		}
		if c.Parent11 != nil && c.Valid12 {
			if got := ParentOf(cell, 11); got != cellFromHex(t, *c.Parent11) {
				t.Errorf("parent11 %s: got %x want %s", c.Hex, got, *c.Parent11)
			}
			if got := ParentOf(cell, 10); got != cellFromHex(t, *c.Parent10) {
				t.Errorf("parent10 %s: got %x want %s", c.Hex, got, *c.Parent10)
			}
		}
	}
}

func TestOpsVerifyAndRoundTrip(t *testing.T) {
	v := load(t)
	room, _ := DecodeInvite(v.Room.Invite)
	k := room.Keys()
	for _, o := range v.Ops {
		op, err := DecodeOp(unhex(t, o.Raw))
		if err != nil {
			t.Fatalf("%s: %v", o.Name, err)
		}
		if !op.Verify(k, room.RID) {
			t.Errorf("%s: tag does not verify", o.Name)
		}
		if op.Seq != o.Seq || op.LC != o.LC || op.Type != o.Type || hex.EncodeToString(op.Payload) != o.Payload || hex.EncodeToString(op.Author[:]) != o.Author {
			t.Errorf("%s: fields differ", o.Name)
		}
		if o.Name == "cover" {
			cells, ok := ParseCover(op.Payload)
			if !ok || len(cells) != 4 {
				t.Errorf("cover payload parse: ok=%v n=%d", ok, len(cells))
			}
		}
	}
	bad, err := DecodeOp(unhex(t, v.TamperedCover))
	if err != nil {
		t.Fatal(err)
	}
	if bad.Verify(k, room.RID) {
		t.Error("tampered op verified")
	}
}

func TestFramesRoundTripAndPresence(t *testing.T) {
	v := load(t)
	room, _ := DecodeInvite(v.Room.Invite)
	for _, fr := range v.Frames {
		raw := unhex(t, fr.Hex)
		f, err := DecodeFrame(raw)
		if err != nil || f == nil {
			t.Fatalf("%s: %v", fr.Name, err)
		}
		if got := hex.EncodeToString(f.Encode()); got != fr.Hex {
			t.Errorf("%s: re-encode differs\n got %s\nwant %s", fr.Name, got, fr.Hex)
		}
		if fr.Name == "hello" && hex.EncodeToString(f.Token[:]) != v.Room.Token {
			t.Error("hello token mismatch")
		}
		if fr.Name == "presence" {
			if len(f.Presence) != 1 || !f.Presence[0].Verify(room.Keys(), room.RID) || f.Presence[0].Nick != v.Presence.Nick {
				t.Error("presence verification failed")
			}
		}
	}
	// version / kind handling
	raw := unhex(t, v.Frames[0].Hex)
	raw[0] = 2
	if _, err := DecodeFrame(raw); err != ErrVersion {
		t.Errorf("want ErrVersion, got %v", err)
	}
	raw[0], raw[1] = 1, 99
	if f, err := DecodeFrame(raw); f != nil || err != nil {
		t.Errorf("unknown kind must be ignored, got %v %v", f, err)
	}
	for n := 0; n < len(v.Frames[1].Hex)/2; n += 5 {
		if f, err := DecodeFrame(unhex(t, v.Frames[1].Hex)[:n]); err == nil && f != nil {
			t.Errorf("truncated frame (%d bytes) accepted", n)
		}
	}
}

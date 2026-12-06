package proto

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strings"
)

const (
	InvitePrefix  = "S1."
	inviteVersion = 1
	displayRes    = 11
	maxRoomName   = 40
)

// Room is what an invite (QR code / "S1." string) carries. The secret never leaves invites and phones.
type Room struct {
	RID    [8]byte
	Secret [16]byte
	Name   string
	LatE7  int32 // area origin (IPP), degrees * 1e7
	LngE7  int32
	RingK  byte // area radius in H3 rings
	Res    byte // display resolution, always 11 in v1
}

// Keys are derived from the room secret: Mac authenticates ops/presence, Token authorises server access.
type Keys struct {
	Mac   [32]byte
	Token [16]byte
}

func hmacSHA256(key []byte, parts ...[]byte) []byte {
	h := hmac.New(sha256.New, key)
	for _, p := range parts {
		h.Write(p)
	}
	return h.Sum(nil)
}

func DeriveKeys(rid [8]byte, secret [16]byte) (k Keys) {
	copy(k.Mac[:], hmacSHA256(secret[:], []byte("hextrop/v1/mac")))
	copy(k.Token[:], hmacSHA256(secret[:], []byte("hextrop/v1/access"), rid[:]))
	return k
}

func (r Room) Keys() Keys { return DeriveKeys(r.RID, r.Secret) }

// tag is the 8-byte authenticator of a signed record: HMAC(mac, rid || body)[:8].
func (k Keys) tag(rid [8]byte, body []byte) (t [TagLen]byte) {
	copy(t[:], hmacSHA256(k.Mac[:], rid[:], body))
	return t
}

func (k Keys) verify(rid [8]byte, body []byte, got [TagLen]byte) bool {
	want := k.tag(rid, body)
	return hmac.Equal(want[:], got[:])
}

func validLatLng(lat, lng int32) bool {
	return lat >= -900_000_000 && lat <= 900_000_000 && lng >= -1_800_000_000 && lng <= 1_800_000_000
}

// DecodeInvite parses "S1." + base64url(ver, rid, secret, lat, lng, ringK, res, name).
func DecodeInvite(s string) (Room, error) {
	s, ok := strings.CutPrefix(strings.TrimSpace(s), InvitePrefix)
	if !ok {
		return Room{}, ErrMalformed
	}
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return Room{}, ErrMalformed
	}
	d := decoder{b: raw}
	if d.byte() != inviteVersion {
		return Room{}, ErrVersion
	}
	room := Room{
		RID:    d.id8(),
		Secret: d.id16(),
		LatE7:  d.int32(),
		LngE7:  d.int32(),
		RingK:  d.byte(),
		Res:    d.byte(),
		Name:   string(d.rest()),
	}
	if d.err != nil {
		return Room{}, d.err
	}
	if room.Res != displayRes || room.Name == "" || len(room.Name) > maxRoomName || !validLatLng(room.LatE7, room.LngE7) {
		return Room{}, ErrMalformed
	}
	return room, nil
}

// Invite encodes the room as an "S1." string (inverse of DecodeInvite).
func (r Room) Invite() string {
	b := []byte{inviteVersion}
	b = append(b, r.RID[:]...)
	b = append(b, r.Secret[:]...)
	b = appendInt32(b, r.LatE7)
	b = appendInt32(b, r.LngE7)
	b = append(b, r.RingK, r.Res)
	b = append(b, r.Name...)
	return InvitePrefix + base64.RawURLEncoding.EncodeToString(b)
}

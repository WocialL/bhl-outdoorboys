package proto

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strings"
)

const InvitePrefix = "S1."

type Room struct {
	RID    [8]byte
	Secret [16]byte
	Name   string
	LatE7  int32
	LngE7  int32
	RingK  byte
	Res    byte
}

type Keys struct {
	Mac   [32]byte
	Token [16]byte
}

func mac(key, msg []byte) []byte {
	h := hmac.New(sha256.New, key)
	h.Write(msg)
	return h.Sum(nil)
}

func DeriveKeys(rid [8]byte, secret [16]byte) Keys {
	var k Keys
	copy(k.Mac[:], mac(secret[:], []byte("siatka/v1/mac")))
	copy(k.Token[:], mac(secret[:], append([]byte("siatka/v1/access"), rid[:]...))[:16])
	return k
}

func (r Room) Keys() Keys { return DeriveKeys(r.RID, r.Secret) }

func DecodeInvite(s string) (Room, error) {
	s = strings.TrimSpace(s)
	if !strings.HasPrefix(s, InvitePrefix) {
		return Room{}, ErrMalformed
	}
	raw, err := base64.RawURLEncoding.DecodeString(s[len(InvitePrefix):])
	if err != nil {
		return Room{}, ErrMalformed
	}
	r := NewReader(raw)
	if r.U8() != 1 {
		return Room{}, ErrVersion
	}
	var room Room
	copy(room.RID[:], r.Bytes(8))
	copy(room.Secret[:], r.Bytes(16))
	room.LatE7 = r.I32()
	room.LngE7 = r.I32()
	room.RingK = r.U8()
	room.Res = r.U8()
	name := r.Rest()
	if r.Err != nil {
		return Room{}, r.Err
	}
	room.Name = string(name)
	if room.Res != 11 || room.Name == "" || len(name) > 40 ||
		room.LatE7 > 900000000 || room.LatE7 < -900000000 || room.LngE7 > 1800000000 || room.LngE7 < -1800000000 {
		return Room{}, ErrMalformed
	}
	return room, nil
}

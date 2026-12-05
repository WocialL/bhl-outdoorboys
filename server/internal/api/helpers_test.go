package api

import (
	"crypto/hmac"
	"crypto/sha256"

	"siatka/server/internal/proto"
)

func hmacTag(k proto.Keys, rid [8]byte, body []byte) []byte {
	h := hmac.New(sha256.New, k.Mac[:])
	h.Write(rid[:])
	h.Write(body)
	return h.Sum(nil)[:proto.TagLen]
}

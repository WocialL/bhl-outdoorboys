// Package api exposes the HTTP and WebSocket binding of the Hextrop protocol (docs/PROTOCOL.md section 9).
package api

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"

	"hextrop/server/internal/hub"
	"hextrop/server/internal/proto"
	"hextrop/server/internal/store"
)

type Config struct {
	TrustProxy    bool // read client IP from X-Forwarded-For (only behind a trusted proxy)
	JoinPerMinute float64
	JoinBurst     int
	MaxRooms      int
	Log           *slog.Logger
}

func DefaultConfig() Config {
	return Config{JoinPerMinute: 10, JoinBurst: 5, MaxRooms: 10000, Log: slog.Default()}
}

type Server struct {
	hub      *hub.Hub
	st       *store.Store
	cfg      Config
	joinLim  *limiter
	allJoin  *limiter
	createLm *limiter
}

func New(h *hub.Hub, cfg Config) http.Handler {
	s := &Server{hub: h, st: h.St, cfg: cfg,
		joinLim: newLimiter(cfg.JoinPerMinute, cfg.JoinBurst), allJoin: newLimiter(600, 200), createLm: newLimiter(30, 10)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("POST /v1/rooms", s.createRoom)
	mux.HandleFunc("POST /v1/join", s.join)
	mux.HandleFunc("POST /v1/sync", s.sync)
	mux.HandleFunc("GET /v1/ws", s.ws)
	mux.HandleFunc("GET /v1/rooms/{rid}/stats", s.stats)
	return cors(mux)
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*") // dashboard is a separate origin; auth is by bearer token, not cookies
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) ip(r *http.Request) string {
	if s.cfg.TrustProxy {
		if xf := r.Header.Get("X-Forwarded-For"); xf != "" {
			return strings.TrimSpace(strings.Split(xf, ",")[0])
		}
	}
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O/1/I

func newCode() string {
	b := make([]byte, 6)
	for i := range b {
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(codeAlphabet))))
		b[i] = codeAlphabet[n.Int64()]
	}
	return string(b)
}

func (s *Server) createRoom(w http.ResponseWriter, r *http.Request) {
	if !s.createLm.allow(s.ip(r)) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "rate limited"})
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 4096))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "bad body"})
		return
	}
	room, err := proto.DecodeInvite(string(body))
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": "invalid invite"})
		return
	}
	if n, _ := s.st.CountRooms(); n >= s.cfg.MaxRooms {
		writeJSON(w, 503, map[string]string{"error": "server full"})
		return
	}
	code, created, err := s.st.CreateRoom(room, strings.TrimSpace(string(body)), newCode)
	switch {
	case err == store.ErrConflict:
		writeJSON(w, 409, map[string]string{"error": "room id taken"})
	case err != nil:
		s.cfg.Log.Error("create room", "err", err)
		writeJSON(w, 500, map[string]string{"error": "internal"})
	case created:
		writeJSON(w, 201, map[string]string{"code": code})
	default:
		writeJSON(w, 200, map[string]string{"code": code})
	}
}

func (s *Server) join(w http.ResponseWriter, r *http.Request) {
	if !s.joinLim.allow(s.ip(r)) || !s.allJoin.allow("*") {
		w.Header().Set("Retry-After", "30")
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many attempts"})
		return
	}
	var in struct{ Code string }
	if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "bad request"})
		return
	}
	rec, err := s.st.RoomByCode(strings.ToUpper(strings.TrimSpace(in.Code)))
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "internal"})
		return
	}
	if rec == nil {
		writeJSON(w, 404, map[string]string{"error": "not found"})
		return
	}
	writeJSON(w, 200, map[string]string{"invite": rec.Invite, "name": rec.Room.Name})
}

func tokenOK(rec proto.Keys, given []byte) bool {
	return len(given) == 16 && subtle.ConstantTimeCompare(rec.Token[:], given) == 1
}

func bearer(r *http.Request) []byte {
	t := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	b, err := hex.DecodeString(t)
	if err != nil {
		return nil
	}
	return b
}

func (s *Server) sync(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		http.Error(w, "bad body", 400)
		return
	}
	reply := func(code int, b []byte) {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.WriteHeader(code)
		w.Write(b)
	}
	f, err := proto.DecodeFrame(body)
	if err == proto.ErrVersion {
		reply(400, proto.ErrorFrame([8]byte{}, proto.ErrCodeVersion, "unsupported version"))
		return
	}
	if err != nil || f == nil {
		reply(400, proto.ErrorFrame([8]byte{}, proto.ErrCodeMalformed, "malformed"))
		return
	}
	room, err := s.hub.Room(f.RID)
	if err != nil {
		reply(500, proto.ErrorFrame(f.RID, proto.ErrCodeMalformed, "internal"))
		return
	}
	if room == nil {
		reply(404, proto.ErrorFrame(f.RID, proto.ErrCodeNotFound, "no such room"))
		return
	}
	if !tokenOK(room.Keys, bearer(r)) {
		reply(401, proto.ErrorFrame(f.RID, proto.ErrCodeAuth, "bad token"))
		return
	}
	switch f.Kind {
	case proto.KHello, proto.KSync:
		if f.Kind == proto.KSync {
			if _, _, err := room.Ingest(f.Ops, nil); err != nil {
				reply(507, proto.ErrorFrame(f.RID, proto.ErrCodeTooLarge, err.Error()))
				return
			}
		}
		ops, err := room.Backlog(f.Vector)
		if err != nil {
			reply(500, proto.ErrorFrame(f.RID, proto.ErrCodeMalformed, "internal"))
			return
		}
		out := &proto.Frame{Kind: proto.KSync, RID: f.RID, Vector: room.Vector()}
		size := 0
		for _, o := range ops { // cap one HTTP response; the client polls again for the rest
			if size+len(o.Raw) > 256<<10 && len(out.Ops) > 0 {
				break
			}
			out.Ops = append(out.Ops, o)
			size += len(o.Raw)
		}
		reply(200, out.Encode())
	case proto.KOps:
		if _, _, err := room.Ingest(f.Ops, nil); err != nil {
			reply(507, proto.ErrorFrame(f.RID, proto.ErrCodeTooLarge, err.Error()))
			return
		}
		reply(200, (&proto.Frame{Kind: proto.KVector, RID: f.RID, Vector: room.Vector()}).Encode())
	case proto.KPresence:
		room.IngestPresence(f.Presence, nil)
		reply(200, (&proto.Frame{Kind: proto.KPresence, RID: f.RID, Presence: room.Presence()}).Encode())
	default:
		reply(400, proto.ErrorFrame(f.RID, proto.ErrCodeMalformed, "unexpected frame kind"))
	}
}

func (s *Server) stats(w http.ResponseWriter, r *http.Request) {
	rid, err := hex.DecodeString(r.PathValue("rid"))
	if err != nil || len(rid) != 8 {
		writeJSON(w, 400, map[string]string{"error": "bad rid"})
		return
	}
	var arr [8]byte
	copy(arr[:], rid)
	room, err := s.hub.Room(arr)
	if err != nil || room == nil || !tokenOK(room.Keys, bearer(r)) {
		writeJSON(w, 404, map[string]string{"error": "not found"})
		return
	}
	ops, authors, subs := room.Stats()
	cells, _ := s.st.CoverCells(arr)
	writeJSON(w, 200, map[string]int{"ops": ops, "authors": authors, "subscribers": subs, "coverCells": cells})
}

func (s *Server) ws(w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{"*"}})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(1 << 20)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	// 1. HELLO within 5 s
	hctx, hcancel := context.WithTimeout(ctx, 5*time.Second)
	_, data, err := c.Read(hctx)
	hcancel()
	if err != nil {
		return
	}
	send := func(b []byte) { _ = c.Write(ctx, websocket.MessageBinary, b) }
	f, err := proto.DecodeFrame(data)
	if err != nil || f == nil || f.Kind != proto.KHello {
		send(proto.ErrorFrame([8]byte{}, proto.ErrCodeMalformed, "expected HELLO"))
		c.Close(websocket.StatusProtocolError, "hello")
		return
	}
	room, err := s.hub.Room(f.RID)
	if err != nil || room == nil {
		send(proto.ErrorFrame(f.RID, proto.ErrCodeNotFound, "no such room"))
		c.Close(websocket.StatusPolicyViolation, "not found")
		return
	}
	if !tokenOK(room.Keys, f.Token[:]) {
		send(proto.ErrorFrame(f.RID, proto.ErrCodeAuth, "bad token"))
		c.Close(websocket.StatusPolicyViolation, "auth")
		return
	}

	conn := hub.NewConn()
	room.Subscribe(conn) // subscribe before computing the backlog so nothing is missed (duplicates are harmless)
	defer room.Unsubscribe(conn)
	defer conn.Close()

	// writer: High (alerts, presence) strictly before Low (bulk)
	go func() {
		defer cancel()
		for {
			select {
			case b := <-conn.High:
				if c.Write(ctx, websocket.MessageBinary, b) != nil {
					return
				}
				continue
			default:
			}
			select {
			case b := <-conn.High:
				if c.Write(ctx, websocket.MessageBinary, b) != nil {
					return
				}
			case b := <-conn.Low:
				if c.Write(ctx, websocket.MessageBinary, b) != nil {
					return
				}
			case <-conn.Done:
				return
			case <-ctx.Done():
				return
			}
		}
	}()

	s.sendBacklog(room, conn, f.Vector)
	conn.SendHigh((&proto.Frame{Kind: proto.KPresence, RID: f.RID, Presence: room.Presence()}).Encode())

	lim := newLimiter(6000, 400) // ~100 frames/s sustained per connection
	for {
		_, data, err := c.Read(ctx)
		if err != nil {
			return
		}
		if !lim.allow("c") {
			conn.SendHigh(proto.ErrorFrame(f.RID, proto.ErrCodeRate, "slow down"))
			return
		}
		fr, err := proto.DecodeFrame(data)
		if err != nil {
			code := byte(proto.ErrCodeMalformed)
			if err == proto.ErrVersion {
				code = proto.ErrCodeVersion
			}
			conn.SendHigh(proto.ErrorFrame(f.RID, code, err.Error()))
			continue
		}
		if fr == nil {
			continue // unknown kind: ignore
		}
		if fr.RID != f.RID {
			conn.SendHigh(proto.ErrorFrame(f.RID, proto.ErrCodeAuth, "room mismatch"))
			continue
		}
		switch fr.Kind {
		case proto.KHello:
			s.sendBacklog(room, conn, fr.Vector)
		case proto.KOps, proto.KSync:
			if _, _, err := room.Ingest(fr.Ops, conn); err != nil {
				conn.SendHigh(proto.ErrorFrame(f.RID, proto.ErrCodeTooLarge, err.Error()))
				continue
			}
			conn.SendHigh((&proto.Frame{Kind: proto.KVector, RID: f.RID, Vector: room.Vector()}).Encode())
		case proto.KPresence:
			room.IngestPresence(fr.Presence, conn)
		}
	}
}

// sendBacklog sends SYNC(serverVector, urgent ops first) then remaining ops as OPS chunks.
func (s *Server) sendBacklog(room *hub.Room, conn *hub.Conn, client proto.Vector) {
	rid := room.Rec.Room.RID
	ops, err := room.Backlog(client)
	if err != nil {
		conn.SendHigh(proto.ErrorFrame(rid, proto.ErrCodeMalformed, "internal"))
		return
	}
	var urgent, rest []proto.Op
	for _, o := range ops {
		if proto.Class(o.Type) == 0 {
			urgent = append(urgent, o)
		} else {
			rest = append(rest, o)
		}
	}
	first := &proto.Frame{Kind: proto.KSync, RID: rid, Vector: room.Vector()}
	if len(urgent) > 0 {
		n := 0
		for n < len(urgent) && n < 100 {
			n++
		}
		first.Ops, urgent = urgent[:n], urgent[n:]
	}
	conn.SendHigh(first.Encode())
	for _, f := range hub.ChunkOps(rid, urgent, 48<<10) {
		conn.SendHigh(f)
	}
	for _, f := range hub.ChunkOps(rid, rest, 48<<10) {
		if !conn.SendLow(f) {
			return
		}
	}
}

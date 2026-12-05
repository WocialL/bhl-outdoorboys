// Package store persists rooms, ops and last presence in SQLite (pure Go driver, no cgo).
package store

import (
	"bytes"
	"database/sql"
	"errors"
	"time"

	"siatka/server/internal/proto"

	_ "modernc.org/sqlite"
)

type Store struct{ db *sql.DB }

type RoomRec struct {
	Room   proto.Room
	Code   string
	Invite string
}

var ErrConflict = errors.New("store: room id exists with a different secret")

func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // single writer; ops are small and indexed by primary key
	schema := `
CREATE TABLE IF NOT EXISTS rooms(
  rid BLOB PRIMARY KEY, secret BLOB NOT NULL, code TEXT NOT NULL UNIQUE, invite TEXT NOT NULL,
  created INTEGER NOT NULL, last_active INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops(
  rid BLOB NOT NULL, author BLOB NOT NULL, seq INTEGER NOT NULL, type INTEGER NOT NULL, raw BLOB NOT NULL,
  PRIMARY KEY(rid, author, seq)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS presence(
  rid BLOB NOT NULL, author BLOB NOT NULL, pn INTEGER NOT NULL, raw BLOB NOT NULL,
  PRIMARY KEY(rid, author)) WITHOUT ROWID;`
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

// CreateRoom registers a room. Idempotent for the same rid+secret. newCode supplies candidate join codes.
func (s *Store) CreateRoom(room proto.Room, invite string, newCode func() string) (code string, created bool, err error) {
	rec, err := s.RoomByRID(room.RID)
	if err != nil {
		return "", false, err
	}
	if rec != nil {
		if rec.Room.Secret != room.Secret {
			return "", false, ErrConflict
		}
		return rec.Code, false, nil
	}
	now := time.Now().Unix()
	for i := 0; i < 20; i++ {
		code = newCode()
		_, err = s.db.Exec(`INSERT INTO rooms(rid,secret,code,invite,created,last_active) VALUES(?,?,?,?,?,?)`,
			room.RID[:], room.Secret[:], code, invite, now, now)
		if err == nil {
			return code, true, nil
		}
		if r2, e2 := s.RoomByRID(room.RID); e2 == nil && r2 != nil { // lost a race on rid
			return r2.Code, false, nil
		}
	}
	return "", false, err
}

func (s *Store) scanRoom(row *sql.Row) (*RoomRec, error) {
	var rid, secret []byte
	var code, invite string
	if err := row.Scan(&rid, &secret, &code, &invite); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	room, err := proto.DecodeInvite(invite)
	if err != nil {
		return nil, err
	}
	return &RoomRec{Room: room, Code: code, Invite: invite}, nil
}

func (s *Store) RoomByRID(rid [8]byte) (*RoomRec, error) {
	return s.scanRoom(s.db.QueryRow(`SELECT rid,secret,code,invite FROM rooms WHERE rid=?`, rid[:]))
}

func (s *Store) RoomByCode(code string) (*RoomRec, error) {
	return s.scanRoom(s.db.QueryRow(`SELECT rid,secret,code,invite FROM rooms WHERE code=?`, code))
}

func (s *Store) CountRooms() (n int, err error) {
	err = s.db.QueryRow(`SELECT COUNT(*) FROM rooms`).Scan(&n)
	return
}

func (s *Store) Touch(rid [8]byte) {
	_, _ = s.db.Exec(`UPDATE rooms SET last_active=? WHERE rid=?`, time.Now().Unix(), rid[:])
}

// InsertOps stores ops and returns those that were new. If an id already exists with different bytes,
// the lexicographically smaller encoding wins (protocol section 4), so replicas converge even under equivocation.
func (s *Store) InsertOps(rid [8]byte, ops []proto.Op) (added []proto.Op, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for _, o := range ops {
		var old []byte
		e := tx.QueryRow(`SELECT raw FROM ops WHERE rid=? AND author=? AND seq=?`, rid[:], o.Author[:], int64(o.Seq)).Scan(&old)
		switch {
		case errors.Is(e, sql.ErrNoRows):
			if _, err = tx.Exec(`INSERT INTO ops(rid,author,seq,type,raw) VALUES(?,?,?,?,?)`, rid[:], o.Author[:], int64(o.Seq), int(o.Type), o.Raw); err != nil {
				return nil, err
			}
			added = append(added, o)
		case e != nil:
			return nil, e
		case bytes.Compare(o.Raw, old) < 0:
			if _, err = tx.Exec(`UPDATE ops SET raw=?, type=? WHERE rid=? AND author=? AND seq=?`, o.Raw, int(o.Type), rid[:], o.Author[:], int64(o.Seq)); err != nil {
				return nil, err
			}
		}
	}
	return added, tx.Commit()
}

// AuthorSeqs lists every (author, seq) in a room, ascending; used once per room load to rebuild vectors.
func (s *Store) AuthorSeqs(rid [8]byte, fn func(author [8]byte, seq uint64)) error {
	rows, err := s.db.Query(`SELECT author, seq FROM ops WHERE rid=? ORDER BY author, seq`, rid[:])
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var a []byte
		var seq int64
		if err := rows.Scan(&a, &seq); err != nil {
			return err
		}
		var arr [8]byte
		copy(arr[:], a)
		fn(arr, uint64(seq))
	}
	return rows.Err()
}

func (s *Store) OpsAfter(rid [8]byte, author [8]byte, after uint64) ([]proto.Op, error) {
	rows, err := s.db.Query(`SELECT raw FROM ops WHERE rid=? AND author=? AND seq>? ORDER BY seq`, rid[:], author[:], int64(after))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []proto.Op
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		op, err := proto.DecodeOp(raw)
		if err != nil {
			return nil, err
		}
		out = append(out, op)
	}
	return out, rows.Err()
}

// CoverCells counts distinct res-12 cells across COVER ops (diagnostics / E2E convergence checks).
func (s *Store) CoverCells(rid [8]byte) (int, error) {
	rows, err := s.db.Query(`SELECT raw FROM ops WHERE rid=? AND type=?`, rid[:], proto.OpCover)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	set := map[uint64]struct{}{}
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return 0, err
		}
		op, err := proto.DecodeOp(raw)
		if err != nil {
			continue
		}
		if cells, ok := proto.ParseCover(op.Payload); ok {
			for _, c := range cells {
				set[c] = struct{}{}
			}
		}
	}
	return len(set), rows.Err()
}

func (s *Store) UpsertPresence(rid [8]byte, p proto.Presence) error {
	_, err := s.db.Exec(`INSERT INTO presence(rid,author,pn,raw) VALUES(?,?,?,?)
ON CONFLICT(rid,author) DO UPDATE SET pn=excluded.pn, raw=excluded.raw WHERE excluded.pn > presence.pn`,
		rid[:], p.Author[:], int64(p.PN), p.Raw)
	return err
}

func (s *Store) LoadPresence(rid [8]byte) ([]proto.Presence, error) {
	rows, err := s.db.Query(`SELECT raw FROM presence WHERE rid=?`, rid[:])
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []proto.Presence
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		r := proto.NewReader(raw)
		p := proto.ReadPresence(r)
		if r.Err == nil {
			out = append(out, p)
		}
	}
	return out, rows.Err()
}

func (s *Store) PurgeInactive(olderThan time.Time) (int64, error) {
	rows, err := s.db.Query(`SELECT rid FROM rooms WHERE last_active < ?`, olderThan.Unix())
	if err != nil {
		return 0, err
	}
	var rids [][]byte
	for rows.Next() {
		var r []byte
		_ = rows.Scan(&r)
		rids = append(rids, r)
	}
	rows.Close()
	for _, r := range rids {
		for _, t := range []string{"ops", "presence", "rooms"} {
			if _, err := s.db.Exec(`DELETE FROM `+t+` WHERE rid=?`, r); err != nil {
				return 0, err
			}
		}
	}
	return int64(len(rids)), nil
}

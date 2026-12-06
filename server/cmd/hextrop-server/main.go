package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"hextrop/server/internal/api"
	"hextrop/server/internal/hub"
	"hextrop/server/internal/store"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	addr := env("HEXTROP_ADDR", ":8080")
	dbPath := env("HEXTROP_DB", "data/hextrop.db")
	ttlDays, _ := strconv.Atoi(env("HEXTROP_ROOM_TTL_DAYS", "14"))
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		log.Error("mkdir", "err", err)
		os.Exit(1)
	}
	st, err := store.Open(dbPath)
	if err != nil {
		log.Error("open store", "err", err)
		os.Exit(1)
	}
	defer st.Close()
	h := hub.New(st, hub.DefaultLimits())
	cfg := api.DefaultConfig()
	cfg.Log = log
	cfg.TrustProxy = env("HEXTROP_TRUST_PROXY", "") == "1"
	if v, err := strconv.ParseFloat(env("HEXTROP_JOIN_PER_MIN", "10"), 64); err == nil {
		cfg.JoinPerMinute = v
	}
	srv := &http.Server{Addr: addr, Handler: api.New(h, cfg), ReadHeaderTimeout: 10 * time.Second}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() { // retention: purge rooms idle longer than the TTL
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			select {
			case <-t.C:
				if n, err := st.PurgeInactive(time.Now().AddDate(0, 0, -ttlDays)); err == nil && n > 0 {
					log.Info("purged idle rooms", "n", n)
				}
			case <-ctx.Done():
				return
			}
		}
	}()
	go func() {
		<-ctx.Done()
		sctx, c := context.WithTimeout(context.Background(), 5*time.Second)
		defer c()
		_ = srv.Shutdown(sctx)
	}()
	log.Info("hextrop-server listening", "addr", addr, "db", dbPath)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Error("serve", "err", err)
		os.Exit(1)
	}
}

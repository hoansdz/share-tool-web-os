package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"webos-autolang-scheduler/internal/container"
	"webos-autolang-scheduler/internal/terminal"
)

func main() {
	port := strings.TrimSpace(os.Getenv("TERMINAL_PORT"))
	if port == "" {
		port = "8788"
	}
	secret := strings.TrimSpace(os.Getenv("TERMINAL_AUTH_SECRET"))
	if secret == "" {
		log.Fatal("TERMINAL_AUTH_SECRET is required")
	}
	origins := os.Getenv("TERMINAL_ALLOWED_ORIGINS")
	if strings.TrimSpace(origins) == "" {
		origins = "http://localhost:3000"
	}

	cfg := container.DefaultConfig()
	var mgr container.Manager
	if cfg.Driver == "docker" && cfg.Enabled {
		dm, err := container.NewDockerManager(cfg)
		if err != nil {
			log.Fatalf("invalid container config: %v", err)
		}
		mgr = dm
	}

	auth := terminal.NewAuthenticator(secret, origins)
	sessions := terminal.NewSessionManager(cfg.MaxSessionsUser, cfg.ReconnectTimeout)
	svc := terminal.NewService(auth, sessions, mgr)

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           svc,
		ReadHeaderTimeout: 10 * time.Second,
	}

	// Periodic cleanup of expired detached sessions
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				sessions.CleanupExpired(now.UTC())
			}
		}
	}()

	go func() {
		log.Printf("webos terminal service listening on :%s (driver=%s, maxSessions=%d)", port, cfg.Driver, cfg.MaxSessionsUser)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server error: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}

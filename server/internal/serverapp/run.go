package serverapp

import (
	"log"
	"net/http"
	"os"
	"time"

	"webos-autolang-scheduler/internal/api"
	"webos-autolang-scheduler/internal/store"
)

func Run() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8787"
	}

	tokens := map[string]string{}
	if tok := os.Getenv("SCHEDULER_API_TOKEN"); tok != "" {
		owner := os.Getenv("SCHEDULER_OWNER_ID")
		if owner == "" {
			owner = "default-owner"
		}
		tokens[tok] = owner
	}

	st := store.NewMemoryStore()

	// Background lease recovery loop
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for now := range ticker.C {
			if n := st.RecoverExpiredLeases(now); n > 0 {
				log.Printf("[scheduler-server] recovered %d expired run leases", n)
			}
		}
	}()

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           api.NewServer(st, tokens),
		ReadHeaderTimeout: 10 * time.Second,
	}

	log.Printf("[scheduler-server] Go API listening on :%s", port)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server failed: %v", err)
	}
}

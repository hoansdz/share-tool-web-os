package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"webos-autolang-scheduler/internal/store"
)

func TestGetDeploymentDescribesScripts(t *testing.T) {
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok-a": "owner-a", "tok-b": "owner-b"})
	in := store.CreateDeploymentInput{OwnerID: "owner-a", ProjectID: "p"}
	for name, manifest := range map[string]*store.ScriptManifest{
		"plain":  nil,
		"lesson": {Version: 1, Description: "Weekly lesson", Permissions: []string{"ai", "notify"}},
	} {
		in.Schedules = append(in.Schedules, struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{Name: name, Source: "setOutput(1)", Manifest: manifest})
	}
	dep, _ := st.CreateDeployment(in)
	if dep == nil {
		t.Fatal("deployment was not saved")
	}

	r := doReq(srv, http.MethodGet, "/v1/deployments/"+dep.ID, "tok-a", nil)
	if r.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", r.Code, r.Body.String())
	}
	var body struct {
		ScriptDetails []struct {
			Name        string   `json:"name"`
			Description string   `json:"description"`
			Permissions []string `json:"permissions"`
		} `json:"scriptDetails"`
	}
	if err := json.Unmarshal(r.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.ScriptDetails) != 2 {
		t.Fatalf("scriptDetails=%+v", body.ScriptDetails)
	}
	for _, d := range body.ScriptDetails {
		if d.Permissions == nil {
			t.Fatalf("%s: permissions must be a list", d.Name)
		}
		if d.Name == "lesson" && (d.Description != "Weekly lesson" || len(d.Permissions) != 2) {
			t.Fatalf("lesson=%+v", d)
		}
	}
	if r := doReq(srv, http.MethodGet, "/v1/deployments/"+dep.ID, "tok-b", nil); r.Code != http.StatusNotFound {
		t.Fatalf("another owner got %d", r.Code)
	}
}

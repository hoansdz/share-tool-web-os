package cloud

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestStorageKeyRoundTrip(t *testing.T) {
	// The same value is checked in src/lib/storage-key.test.ts.
	want := "=u=T=C3=A0i li=E1=BB=87u/2026/=u=b=C3=A1o c=C3=A1o.txt"
	if got := encodeStorageKey("Tài liệu/2026/báo cáo.txt"); got != want {
		t.Fatalf("encodeStorageKey = %q, want %q", got, want)
	}
	for _, name := range []string{"ghi chú.txt", "日本.md", "🎉", "100%.txt", "a#b", "gì?", "=u=a", "=u=", "note.md", "a=41.txt"} {
		if got := decodeStorageName(encodeStorageName(name)); got != name {
			t.Errorf("round trip %q = %q", name, got)
		}
	}
	for _, name := range []string{"note.md", "my file (1).txt", "a=41.txt"} {
		if got := encodeStorageName(name); got != name {
			t.Errorf("existing key %q changed to %q", name, got)
		}
	}
	for _, name := range []string{"=u=plain.txt", "=u==FF", "=u==zz", "=u==4", "=u==41"} {
		if got := decodeStorageName(name); got != name {
			t.Errorf("literal %q decoded to %q", name, got)
		}
	}
}

func TestBridgeStoresUnicodeNames(t *testing.T) {
	var uploadPath, listBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/storage/v1/object/list/") {
			body, _ := io.ReadAll(r.Body)
			listBody = string(body)
			_, _ = w.Write([]byte(`[{"id":"1","name":"=u=b=C3=A1o c=C3=A1o.txt","metadata":{"size":2}}]`))
			return
		}
		if r.Method == http.MethodGet {
			_, _ = w.Write([]byte(`[]`))
			return
		}
		uploadPath = r.URL.Path
	}))
	defer srv.Close()
	br, err := NewSupabaseBridge(Config{URL: srv.URL, ServiceRoleKey: "test", Bucket: "bucket"})
	if err != nil {
		t.Fatal(err)
	}
	if err := br.WriteText("o", "demo-app", "Tài liệu/báo cáo.txt", "hi"); err != nil {
		t.Fatal(err)
	}
	if want := "/storage/v1/object/bucket/o/demo-app/=u=T=C3=A0i li=E1=BB=87u/=u=b=C3=A1o c=C3=A1o.txt"; uploadPath != want {
		t.Fatalf("upload path = %q, want %q", uploadPath, want)
	}
	out, err := br.List("o", "demo-app", "Tài liệu")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(listBody, "=u=T=C3=A0i li=E1=BB=87u") || !strings.Contains(out, `"path":"Tài liệu/báo cáo.txt"`) {
		t.Fatalf("list body = %s, out = %s", listBody, out)
	}
}

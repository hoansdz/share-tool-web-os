package cloud

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// Supabase Storage rejects object keys with characters outside a small ASCII set.
// Keep in sync with src/lib/storage-key.ts: both read and write the same bucket.
const storageNameMarker = "=u="

func isSafeStorageByte(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' ||
		strings.IndexByte("_!-.*'() &$@;:+,", c) >= 0
}

func encodeStorageName(name string) string {
	safe := !strings.HasPrefix(name, storageNameMarker)
	for i := 0; safe && i < len(name); i++ {
		safe = name[i] == '=' || isSafeStorageByte(name[i])
	}
	if safe {
		return name
	}
	var out strings.Builder
	out.WriteString(storageNameMarker)
	for i := 0; i < len(name); i++ {
		if isSafeStorageByte(name[i]) {
			out.WriteByte(name[i])
		} else {
			fmt.Fprintf(&out, "=%02X", name[i])
		}
	}
	return out.String()
}

func decodeStorageName(stored string) string {
	body, ok := strings.CutPrefix(stored, storageNameMarker)
	if !ok {
		return stored
	}
	out := make([]byte, 0, len(body))
	for i := 0; i < len(body); i++ {
		if body[i] != '=' {
			out = append(out, body[i])
			continue
		}
		if i+2 >= len(body) {
			return stored
		}
		var c byte
		if _, err := fmt.Sscanf(body[i+1:i+3], "%02X", &c); err != nil {
			return stored
		}
		out = append(out, c)
		i += 2
	}
	// Only undo what encodeStorageName produces; anything else is a literal name.
	if !utf8.Valid(out) || encodeStorageName(string(out)) != stored {
		return stored
	}
	return string(out)
}

func encodeStorageKey(path string) string {
	parts := strings.Split(path, "/")
	for i, part := range parts {
		parts[i] = encodeStorageName(part)
	}
	return strings.Join(parts, "/")
}

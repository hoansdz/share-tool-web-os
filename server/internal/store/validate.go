package store

import (
	"fmt"
	"strings"
)

// ValidateSchemaPayload checks input or output JSON objects against basic JSON Schema rules
// (required fields and primitive types) declared in a Schedule manifest.
func ValidateSchemaPayload(schema map[string]any, payload map[string]any, label string) error {
	if len(schema) == 0 {
		return nil
	}
	if payload == nil {
		payload = map[string]any{}
	}

	props, _ := schema["properties"].(map[string]any)

	if reqRaw, ok := schema["required"].([]any); ok {
		for _, item := range reqRaw {
			field, ok := item.(string)
			if !ok || strings.TrimSpace(field) == "" {
				continue
			}
			val, exists := payload[field]
			if !exists || val == nil {
				// Allow fields with a declared default
				if props != nil {
					if propDef, ok := props[field].(map[string]any); ok {
						if _, hasDefault := propDef["default"]; hasDefault {
							continue
						}
					}
				}
				return fmt.Errorf("%w: %s thiếu trường bắt buộc %q", ErrInvalidInput, label, field)
			}
		}
	}

	if props != nil {
		for field, propAny := range props {
			propDef, ok := propAny.(map[string]any)
			if !ok {
				continue
			}
			val, exists := payload[field]
			if !exists || val == nil {
				continue
			}
			expectedType := extractSchemaType(propDef["type"])
			if expectedType == "" {
				continue
			}
			if !matchesJSONType(val, expectedType) {
				return fmt.Errorf("%w: %s.%s phải có kiểu %s", ErrInvalidInput, label, field, expectedType)
			}
		}
	}
	return nil
}

func extractSchemaType(t any) string {
	switch v := t.(type) {
	case string:
		return strings.ToLower(strings.TrimSpace(v))
	case []any:
		for _, item := range v {
			if s, ok := item.(string); ok && strings.ToLower(s) != "null" {
				return strings.ToLower(strings.TrimSpace(s))
			}
		}
	}
	return ""
}

func matchesJSONType(val any, expected string) bool {
	switch expected {
	case "string":
		_, ok := val.(string)
		return ok
	case "boolean", "bool":
		_, ok := val.(bool)
		return ok
	case "number", "double":
		_, ok := val.(float64)
		return ok
	case "integer", "int":
		f, ok := val.(float64)
		return ok && f == float64(int64(f))
	case "array":
		_, ok := val.([]any)
		return ok
	case "object":
		_, ok := val.(map[string]any)
		return ok
	default:
		return true
	}
}

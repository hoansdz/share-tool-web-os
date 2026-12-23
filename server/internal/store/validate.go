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
			if exists && val == nil && isNullableProperty(props, field) {
				continue
			}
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

func isNullableProperty(props map[string]any, field string) bool {
	propDef, _ := props[field].(map[string]any)
	types, _ := propDef["type"].([]any)
	for _, item := range types {
		if s, ok := item.(string); ok && s == "null" {
			return true
		}
	}
	return false
}

// ApplySchemaDefaults returns a copy of payload in which every missing property that
// declares a default carries it, including properties of nested objects and array items.
// The typed Server SDK cannot decode JSON that lacks a non-nullable field.
func ApplySchemaDefaults(schema map[string]any, payload map[string]any) map[string]any {
	out := make(map[string]any, len(payload))
	for k, v := range payload {
		out[k] = v
	}
	props, _ := schema["properties"].(map[string]any)
	for field, propAny := range props {
		propDef, ok := propAny.(map[string]any)
		if !ok {
			continue
		}
		val, exists := out[field]
		if !exists || (val == nil && !isNullableProperty(props, field)) {
			def, hasDefault := propDef["default"]
			if !hasDefault {
				continue
			}
			val = def
		}
		out[field] = applyDefaultsToValue(propDef, val)
	}
	return out
}

func applyDefaultsToValue(schema map[string]any, val any) any {
	switch v := val.(type) {
	case map[string]any:
		return ApplySchemaDefaults(schema, v)
	case []any:
		items, ok := schema["items"].(map[string]any)
		if !ok {
			return v
		}
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = applyDefaultsToValue(items, item)
		}
		return out
	default:
		return val
	}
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

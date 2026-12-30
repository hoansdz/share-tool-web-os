package store

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"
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
	if label == "" {
		label = "input"
	}
	return validateObjectSchema(schema, payload, label)
}

func validateObjectSchema(schema map[string]any, payload map[string]any, path string) error {
	props, _ := schema["properties"].(map[string]any)
	requiredSet := make(map[string]bool)

	if reqRaw, ok := schema["required"].([]any); ok {
		for _, item := range reqRaw {
			field, ok := item.(string)
			if !ok || strings.TrimSpace(field) == "" {
				continue
			}
			requiredSet[field] = true
			fieldPath := joinSchemaPath(path, field)
			val, exists := payload[field]
			if !exists {
				// Allow fields with a declared default
				if hasPropertyDefault(props, field) {
					continue
				}
				return fmt.Errorf("%w: %s thiếu trường bắt buộc %q", ErrInvalidInput, fieldPath, field)
			}
			if val == nil && !isNullableProperty(props, field) {
				return fmt.Errorf("%w: %s không được phép là null", ErrInvalidInput, fieldPath)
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
			if !exists {
				continue
			}
			fieldPath := joinSchemaPath(path, field)
			if val == nil {
				_, hasDefault := propDef["default"]
				isReq := requiredSet[field]
				nullable := isNullableSchema(propDef)
				// The generated SDK writes null for an optional field that was left out.
				if !isReq && !nullable && !hasDefault {
					continue
				}
				if !nullable {
					return fmt.Errorf("%w: %s không được phép là null", ErrInvalidInput, fieldPath)
				}
				continue
			}
			if err := validateSchemaValue(propDef, val, fieldPath); err != nil {
				return err
			}
		}
	}

	if addProps, ok := schema["additionalProperties"].(bool); ok && !addProps {
		for key := range payload {
			if props == nil {
				return fmt.Errorf("%w: %s không được khai báo trong schema", ErrInvalidInput, joinSchemaPath(path, key))
			}
			if _, known := props[key]; !known {
				return fmt.Errorf("%w: %s không được khai báo trong schema", ErrInvalidInput, joinSchemaPath(path, key))
			}
		}
	}
	return nil
}

func validateSchemaValue(schema map[string]any, val any, path string) error {
	if val == nil {
		if !isNullableSchema(schema) {
			return fmt.Errorf("%w: %s không được phép là null", ErrInvalidInput, path)
		}
		return nil
	}

	expectedType := extractSchemaType(schema["type"])
	if expectedType == "" {
		return nil
	}
	if !matchesJSONType(val, expectedType) {
		return fmt.Errorf("%w: %s phải có kiểu %s", ErrInvalidInput, path, expectedType)
	}

	switch expectedType {
	case "string":
		s := val.(string)
		runeLen := float64(utf8.RuneCountInString(s))
		if minLen, ok := asFiniteFloat(schema["minLength"]); ok && runeLen < minLen {
			return fmt.Errorf("%w: %s có độ dài tối thiểu là %v", ErrInvalidInput, path, minLen)
		}
		if maxLen, ok := asFiniteFloat(schema["maxLength"]); ok && runeLen > maxLen {
			return fmt.Errorf("%w: %s có độ dài tối đa là %v", ErrInvalidInput, path, maxLen)
		}
		if err := validateStringEnum(schema["enum"], s, path); err != nil {
			return err
		}
	case "integer", "int", "number", "double":
		f := val.(float64)
		if minVal, ok := asFiniteFloat(schema["minimum"]); ok && f < minVal {
			return fmt.Errorf("%w: %s có giá trị tối thiểu là %v", ErrInvalidInput, path, minVal)
		}
		if maxVal, ok := asFiniteFloat(schema["maximum"]); ok && f > maxVal {
			return fmt.Errorf("%w: %s có giá trị tối đa là %v", ErrInvalidInput, path, maxVal)
		}
		if err := validateNumberEnum(schema["enum"], f, path); err != nil {
			return err
		}
	case "array":
		arr := val.([]any)
		arrLen := float64(len(arr))
		if minItems, ok := asFiniteFloat(schema["minItems"]); ok && arrLen < minItems {
			return fmt.Errorf("%w: %s có số phần tử tối thiểu là %v", ErrInvalidInput, path, minItems)
		}
		if maxItems, ok := asFiniteFloat(schema["maxItems"]); ok && arrLen > maxItems {
			return fmt.Errorf("%w: %s có số phần tử tối đa là %v", ErrInvalidInput, path, maxItems)
		}
		if itemSchema, ok := schema["items"].(map[string]any); ok {
			for i, item := range arr {
				if err := validateSchemaValue(itemSchema, item, fmt.Sprintf("%s[%d]", path, i)); err != nil {
					return err
				}
			}
		}
	case "object":
		return validateObjectSchema(schema, val.(map[string]any), path)
	}
	return nil
}

func validateStringEnum(enumRaw any, val string, path string) error {
	items, ok := enumRaw.([]any)
	if !ok || len(items) == 0 {
		return nil
	}
	allowed := make([]string, 0, len(items))
	for _, item := range items {
		s, ok := item.(string)
		if !ok {
			continue
		}
		if s == val {
			return nil
		}
		allowed = append(allowed, s)
	}
	if len(allowed) == 0 {
		return nil
	}
	return fmt.Errorf("%w: %s phải thuộc danh sách: %s", ErrInvalidInput, path, strings.Join(allowed, ", "))
}

func validateNumberEnum(enumRaw any, val float64, path string) error {
	items, ok := enumRaw.([]any)
	if !ok || len(items) == 0 {
		return nil
	}
	allowed := make([]string, 0, len(items))
	for _, item := range items {
		f, ok := asFiniteFloat(item)
		if !ok {
			continue
		}
		if f == val {
			return nil
		}
		allowed = append(allowed, strconv.FormatFloat(f, 'f', -1, 64))
	}
	if len(allowed) == 0 {
		return nil
	}
	return fmt.Errorf("%w: %s phải thuộc danh sách: %s", ErrInvalidInput, path, strings.Join(allowed, ", "))
}

func asFiniteFloat(v any) (float64, bool) {
	f, ok := v.(float64)
	if !ok || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0, false
	}
	return f, true
}

func joinSchemaPath(base, field string) string {
	if base == "" {
		return field
	}
	return base + "." + field
}

func hasPropertyDefault(props map[string]any, field string) bool {
	if props == nil {
		return false
	}
	propDef, ok := props[field].(map[string]any)
	if !ok {
		return false
	}
	_, hasDefault := propDef["default"]
	return hasDefault
}

func isNullableProperty(props map[string]any, field string) bool {
	propDef, _ := props[field].(map[string]any)
	return isNullableSchema(propDef)
}

func isNullableSchema(propDef map[string]any) bool {
	types, _ := propDef["type"].([]any)
	for _, item := range types {
		if s, ok := item.(string); ok && strings.ToLower(strings.TrimSpace(s)) == "null" {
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
		f, ok := val.(float64)
		return ok && !math.IsNaN(f) && !math.IsInf(f, 0)
	case "integer", "int":
		f, ok := val.(float64)
		return ok && !math.IsNaN(f) && !math.IsInf(f, 0) && math.Trunc(f) == f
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

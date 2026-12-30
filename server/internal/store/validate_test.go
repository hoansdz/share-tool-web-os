package store

import (
	"encoding/json"
	"errors"
	"math"
	"reflect"
	"strings"
	"testing"
)

func decodeObject(t *testing.T, raw string) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func assertInvalidInputPath(t *testing.T, err error, wantPath string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error containing %q, got nil", wantPath)
	}
	if !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput, got %v", err)
	}
	if wantPath != "" && !strings.Contains(err.Error(), wantPath) {
		t.Fatalf("expected error path %q in %q", wantPath, err.Error())
	}
}

func TestValidateSchemaPayloadAcceptsNullForNullableRequiredField(t *testing.T) {
	schema := decodeObject(t, `{"type":"object","required":["a"],"properties":{"a":{"type":["string","null"]}}}`)
	if err := ValidateSchemaPayload(schema, map[string]any{"a": nil}, "input"); err != nil {
		t.Fatalf("null must be accepted: %v", err)
	}
	if err := ValidateSchemaPayload(schema, map[string]any{}, "input"); err == nil {
		t.Fatal("a missing field must still be rejected")
	}
	strict := decodeObject(t, `{"type":"object","required":["a"],"properties":{"a":{"type":"string"}}}`)
	if err := ValidateSchemaPayload(strict, map[string]any{"a": nil}, "input"); err == nil {
		t.Fatal("null must be rejected for a non-nullable field")
	}
}

func TestApplySchemaDefaultsFillsNestedValuesWithoutTouchingInput(t *testing.T) {
	schema := decodeObject(t, `{"type":"object","properties":{
		"n":{"type":"integer","default":5},
		"keep":{"type":["string","null"],"default":"x"},
		"o":{"type":"object","default":{},"properties":{"r":{"type":"integer","default":2}}},
		"list":{"type":"array","items":{"type":"object","properties":{"z":{"type":"boolean","default":false}}}}}}`)
	input := decodeObject(t, `{"keep":null,"list":[{"id":1}],"other":true}`)
	got := ApplySchemaDefaults(schema, input)
	want := decodeObject(t, `{"n":5,"keep":null,"o":{"r":2},"list":[{"id":1,"z":false}],"other":true}`)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v want %v", got, want)
	}
	if !reflect.DeepEqual(input, decodeObject(t, `{"keep":null,"list":[{"id":1}],"other":true}`)) {
		t.Fatalf("input was modified: %v", input)
	}
}

func TestValidateSchemaPayloadNestedObjectsAndAdditionalProperties(t *testing.T) {
	schema := decodeObject(t, `{
		"type":"object",
		"additionalProperties":false,
		"required":["config"],
		"properties":{
			"config":{
				"type":"object",
				"additionalProperties":false,
				"required":["retry"],
				"properties":{
					"retry":{
						"type":"object",
						"required":["maxAttempts"],
						"properties":{
							"maxAttempts":{"type":"integer","minimum":1,"maximum":10}
						}
					}
				}
			}
		}
	}`)

	valid := decodeObject(t, `{"config":{"retry":{"maxAttempts":3}}}`)
	if err := ValidateSchemaPayload(schema, valid, "input"); err != nil {
		t.Fatalf("expected valid nested payload, got %v", err)
	}

	missingNested := decodeObject(t, `{"config":{"retry":{}}}`)
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, missingNested, "input"), "input.config.retry.maxAttempts")

	extraRoot := decodeObject(t, `{"config":{"retry":{"maxAttempts":3}},"extra":1}`)
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, extraRoot, "input"), "input.extra")

	extraNested := decodeObject(t, `{"config":{"retry":{"maxAttempts":3},"unknown":true}}`)
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, extraNested, "input"), "input.config.unknown")

	openSchema := decodeObject(t, `{"type":"object","properties":{"a":{"type":"string"}}}`)
	if err := ValidateSchemaPayload(openSchema, decodeObject(t, `{"a":"ok","extra":123}`), "input"); err != nil {
		t.Fatalf("omitted additionalProperties should allow extra fields, got %v", err)
	}
}

func TestValidateSchemaPayloadArraysAndItemPaths(t *testing.T) {
	schema := decodeObject(t, `{
		"type":"object",
		"required":["items"],
		"properties":{
			"items":{
				"type":"array",
				"minItems":1,
				"maxItems":2,
				"items":{
					"type":"object",
					"required":["url"],
					"additionalProperties":false,
					"properties":{
						"url":{"type":"string","minLength":5},
						"note":{"type":["string","null"]}
					}
				}
			}
		}
	}`)

	valid := decodeObject(t, `{"items":[{"url":"https://a.vn","note":null}]}`)
	if err := ValidateSchemaPayload(schema, valid, "input"); err != nil {
		t.Fatalf("expected valid array payload, got %v", err)
	}

	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"items":[]}`), "input"), "input.items")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"items":[{"url":"https://1"},{"url":"https://2"},{"url":"https://3"}]}`), "input"), "input.items")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"items":[{"url":"abc"}]}`), "input"), "input.items[0].url")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"items":[{}]}`), "input"), "input.items[0].url")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"items":"not-array"}`), "input"), "input.items")
}

func TestValidateSchemaPayloadStringsNumbersBooleansAndEnums(t *testing.T) {
	schema := decodeObject(t, `{
		"type":"object",
		"properties":{
			"name":{"type":"string","minLength":2,"maxLength":5},
			"mode":{"type":"string","enum":["fast","safe"]},
			"count":{"type":"integer","minimum":1,"maximum":10,"enum":[1,2,5]},
			"score":{"type":"number","minimum":0.5,"maximum":9.5},
			"flag":{"type":"boolean"}
		}
	}`)

	valid := decodeObject(t, `{"name":"việt","mode":"fast","count":2,"score":1.5,"flag":true}`)
	if err := ValidateSchemaPayload(schema, valid, "output"); err != nil {
		t.Fatalf("expected valid payload, got %v", err)
	}

	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"name":"a"}`), "output"), "output.name")
	// 6 runes exceeds maxLength 5; "việt" (4 runes, 6 UTF-8 bytes) above must pass.
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"name":"123456"}`), "output"), "output.name")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"mode":"slow"}`), "output"), "output.mode")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"count":1.5}`), "output"), "output.count")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"count":0}`), "output"), "output.count")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"count":3}`), "output"), "output.count")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, map[string]any{"count": math.NaN()}, "output"), "output.count")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, map[string]any{"count": math.Inf(1)}, "output"), "output.count")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"score":0.1}`), "output"), "output.score")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"score":10.0}`), "output"), "output.score")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, map[string]any{"score": math.Inf(-1)}, "output"), "output.score")
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, decodeObject(t, `{"flag":"true"}`), "output"), "output.flag")
}

func TestValidateSchemaPayloadDefaultsAndNullHandling(t *testing.T) {
	schema := decodeObject(t, `{
		"type":"object",
		"required":["reqDefault"],
		"properties":{
			"reqDefault":{"type":"string","default":"hi"},
			"optPlain":{"type":"string"},
			"optDefault":{"type":"integer","default":1},
			"optNullable":{"type":["string","null"],"default":"x"}
		}
	}`)

	// Missing required field with default is allowed.
	if err := ValidateSchemaPayload(schema, map[string]any{}, "input"); err != nil {
		t.Fatalf("missing required field with default should be allowed, got %v", err)
	}
	// Explicit null for non-nullable required field with default is rejected.
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, map[string]any{"reqDefault": nil}, "input"), "input.reqDefault")
	// Explicit null for omitted optional non-nullable field without default is allowed (SDK convention).
	if err := ValidateSchemaPayload(schema, map[string]any{"optPlain": nil}, "input"); err != nil {
		t.Fatalf("explicit null for optional field without default should be allowed, got %v", err)
	}
	// Explicit null for non-nullable field with default is rejected.
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, map[string]any{"optDefault": nil}, "input"), "input.optDefault")
	// Explicit null for nullable field is allowed.
	if err := ValidateSchemaPayload(schema, map[string]any{"optNullable": nil}, "input"); err != nil {
		t.Fatalf("explicit null for nullable field should be allowed, got %v", err)
	}
}

func TestValidateSchemaPayloadNilPayloadWithRequired(t *testing.T) {
	schema := decodeObject(t, `{"type":"object","required":["id"],"properties":{"id":{"type":"string"}}}`)
	assertInvalidInputPath(t, ValidateSchemaPayload(schema, nil, "output"), "output.id")
}

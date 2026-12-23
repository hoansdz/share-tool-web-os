package store

import (
	"encoding/json"
	"reflect"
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

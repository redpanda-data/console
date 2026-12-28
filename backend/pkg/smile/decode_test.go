// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package smile

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"math"
	"math/big"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Jackson, the reference Smile implementation, wrote each fixture and its JSON twin from the same
// value; see testdata/GenerateFixtures.java.
var jacksonFixtures = []string{"scalars", "shared-strings", "raw-binary"}

func TestDecodeMatchesJackson(t *testing.T) {
	for _, name := range jacksonFixtures {
		t.Run(name, func(t *testing.T) {
			got, err := Decode(readFixture(t, name+".smile"))
			require.NoError(t, err)

			decoder := json.NewDecoder(bytes.NewReader(readFixture(t, name+".json")))
			decoder.UseNumber()
			var want any
			require.NoError(t, decoder.Decode(&want))

			assertSameValue(t, "$", want, got)
		})
	}
}

// assertSameValue compares a decoded value with Jackson's JSON for it, checking each number
// against the Go type it should decode to.
func assertSameValue(t *testing.T, path string, want, got any) {
	t.Helper()
	switch w := want.(type) {
	case map[string]any:
		g, ok := got.(map[string]any)
		require.Truef(t, ok, "%s: got %T, want an object", path, got)
		require.Lenf(t, g, len(w), "%s: property count", path)
		for name, wantField := range w {
			gotField, ok := g[name]
			require.Truef(t, ok, "%s: missing property %q", path, name)
			assertSameValue(t, path+"."+name, wantField, gotField)
		}
	case []any:
		g, ok := got.([]any)
		require.Truef(t, ok, "%s: got %T, want an array", path, got)
		require.Lenf(t, g, len(w), "%s: item count", path)
		for i := range w {
			assertSameValue(t, path+"["+strconv.Itoa(i)+"]", w[i], g[i])
		}
	case json.Number:
		assertSameNumber(t, path, string(w), got)
	case string:
		if binary, ok := got.([]byte); ok {
			// Jackson writes binary data to JSON as standard base64.
			assert.Equalf(t, w, base64.StdEncoding.EncodeToString(binary), "%s", path)
			return
		}
		assert.Equalf(t, w, got, "%s", path)
	default:
		assert.Equalf(t, want, got, "%s", path)
	}
}

func assertSameNumber(t *testing.T, path, want string, got any) {
	t.Helper()
	switch g := got.(type) {
	case int64:
		assert.Equalf(t, want, strconv.FormatInt(g, 10), "%s", path)
	case *big.Int:
		assert.Equalf(t, want, g.String(), "%s", path)
	case json.Number:
		assert.Equalf(t, want, string(g), "%s", path)
	case float32:
		// Java and Go may print the same float32 differently, so compare the values.
		w, err := strconv.ParseFloat(want, 32)
		require.NoErrorf(t, err, "%s", path)
		assert.Equalf(t, float32(w), g, "%s", path)
	case float64:
		w, err := strconv.ParseFloat(want, 64)
		require.NoErrorf(t, err, "%s", path)
		assert.Equalf(t, w, g, "%s", path)
	default:
		t.Errorf("%s: got %T %v, want the number %s", path, got, got, want)
	}
}

func TestDecodeTypes(t *testing.T) {
	got, err := Decode(readFixture(t, "scalars.smile"))
	require.NoError(t, err)
	fields, ok := got.(map[string]any)
	require.True(t, ok)
	first := func(name string) any {
		items, ok := fields[name].([]any)
		require.Truef(t, ok, "%s is not an array", name)
		return items[0]
	}

	assert.IsType(t, int64(0), first("smallInts"))
	assert.IsType(t, int64(0), first("ints"))
	assert.IsType(t, int64(0), first("longs"))
	assert.IsType(t, &big.Int{}, first("bigIntegers"))
	assert.IsType(t, float32(0), first("floats"))
	assert.IsType(t, float64(0), first("doubles"))
	assert.IsType(t, json.Number(""), first("bigDecimals"))
	assert.IsType(t, []byte{}, first("binary"))
	assert.Equal(t, []any{}, fields["emptyArray"])
	assert.Equal(t, map[string]any{}, fields["emptyObject"])
}

func TestDecodeSpecExamples(t *testing.T) {
	// The format specification's own encodings of 29.9510 as a float and -29.9510 as a double.
	got, err := Decode(document(0x00, 0xF8,
		0x28, 0x04, 0x0F, 0x3E, 0x37, 0x26,
		0x29, 0x01, 0x40, 0x1E, 0x7C, 0x6E, 0x4B, 0x63, 0x29, 0x7D, 0x7A,
		0xF9))
	require.NoError(t, err)
	assert.Equal(t, []any{float32(29.9510), -29.9510}, got)
}

func TestDecodeBackReferenceTablesStartOverWhenFull(t *testing.T) {
	t.Run("string values", func(t *testing.T) {
		body := []byte{0xF8}
		for i := range maxSharedStrings + 1 {
			body = append(body, tinyASCII(strconv.Itoa(i))...)
		}
		// Reference 1 is the first entry: the 1025th string after the table started over.
		body = append(body, 0x01, 0xF9)

		got, err := Decode(document(flagSharedValues, body...))
		require.NoError(t, err)
		assert.Equal(t, "1024", last(t, got))
	})

	t.Run("property names", func(t *testing.T) {
		body := []byte{0xF8}
		for i := range maxSharedStrings + 1 {
			name := strconv.Itoa(i)
			body = append(body, 0xFA, 0x80+byte(len(name)-1))
			body = append(body, name...)
			body = append(body, 0x21, 0xFB)
		}
		// Short reference 0x40 is the first entry: the 1025th name after the table started over.
		body = append(body, 0xFA, 0x40, 0x23, 0xFB, 0xF9)

		got, err := Decode(document(flagSharedNames, body...))
		require.NoError(t, err)
		assert.Equal(t, map[string]any{"1024": true}, last(t, got))
	})
}

func TestDecodeTrailingContentIsIgnored(t *testing.T) {
	got, err := Decode(document(0x00, 0xC2, 0xC4, 0xFB))
	require.NoError(t, err)
	assert.Equal(t, int64(1), got)
}

func TestDecodeNestingLimit(t *testing.T) {
	nested := func(depth int) []byte {
		return append(bytes.Repeat([]byte{0xF8}, depth), bytes.Repeat([]byte{0xF9}, depth)...)
	}

	_, err := Decode(document(0x00, nested(maxDepth)...))
	require.NoError(t, err)

	_, err = Decode(document(0x00, nested(maxDepth+1)...))
	assert.ErrorContains(t, err, "nesting exceeds")
}

func TestDecodeRejectsInvalidContent(t *testing.T) {
	// A length that claims more data than the content holds.
	hugeLength := []byte{0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0xBF}

	tests := []struct {
		name string
		data []byte
		want string
	}{
		{"no header", []byte(`{"json":true}`), "header"},
		{"short header", []byte(":)\n"), "header"},
		{"unknown version", document(0x10, 0x21), "unsupported format version 1"},
		{"no value", document(0x00), "no value"},
		{"only end marker", document(0x00, 0xFF), "no value"},
		{"value back-reference without shared values", document(0x00, 0x01), "does not enable shared string values"},
		{"value back-reference past the table", document(flagSharedValues, 0xF8, 0x40, 'a', 0x02, 0xF9), "back-reference 1, but only 1 are stored"},
		{"long value back-reference past the table", document(flagSharedValues, 0xEC, 0x40), "back-reference 64, but only 0"},
		{"name back-reference without shared names", document(0x00, 0xFA, 0x80, 'a', 0x21, 0x40, 0x21, 0xFB), "does not enable shared property names"},
		{"name back-reference past the table", document(flagSharedNames, 0xFA, 0x41, 0x21, 0xFB), "back-reference 1, but only 0"},
		{"reserved value byte", document(0x00, 0x2B), "unexpected byte 0x2B in value"},
		{"zero value byte", document(0x00, 0x00), "unexpected byte 0x00 in value"},
		{"end-of-object in value mode", document(0x00, 0xFB), "unexpected byte 0xFB in value"},
		{"end-of-content inside an array", document(0x00, 0xF8, 0xFF), "unexpected byte 0xFF in value"},
		{"reserved name byte", document(0x00, 0xFA, 0x21, 0x21, 0xFB), "unexpected byte 0x21 in property name"},
		{"overlong integer", document(0x00, 0x24, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80), "longer than 5 bytes"},
		{"unterminated long string", document(0x00, 0xE0, 'a', 'b'), "ends unexpectedly"},
		{"unterminated array", document(0x00, 0xF8, 0x21), "ends unexpectedly"},
		{"unterminated object", document(0x00, 0xFA, 0x80, 'a', 0x21), "ends unexpectedly"},
		{"raw binary longer than the content", document(0x04, append([]byte{0xFD}, hugeLength...)...), "ends unexpectedly"},
		{"7-bit binary longer than the content", document(0x00, append([]byte{0xE8}, hugeLength...)...), "ends unexpectedly"},
		{"big integer longer than the content", document(0x00, append([]byte{0x26}, hugeLength...)...), "ends unexpectedly"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := Decode(tt.data)
			assert.ErrorContains(t, err, tt.want)
		})
	}
}

func TestDecodeRejectsEveryTruncation(t *testing.T) {
	// shared-strings is left out: cutting its 21 KB at every byte takes half a minute.
	for _, name := range []string{"scalars", "raw-binary"} {
		data := readFixture(t, name+".smile")
		for n := range len(data) {
			if _, err := Decode(data[:n]); err == nil {
				t.Fatalf("%s: decoding the first %d of %d bytes succeeded", name, n, len(data))
			}
		}
	}
}

func FuzzDecode(f *testing.F) {
	for _, name := range jacksonFixtures {
		data, err := os.ReadFile(filepath.Join("testdata", name+".smile"))
		require.NoError(f, err)
		f.Add(data)
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		got, err := Decode(data)
		if err != nil {
			return
		}
		// Every decoded value except NaN and infinite floats has a JSON form.
		if _, err := json.Marshal(got); err != nil && !hasNonFiniteFloat(got) {
			t.Fatalf("decoded value has no JSON form: %v", err)
		}
	})
}

func hasNonFiniteFloat(v any) bool {
	switch x := v.(type) {
	case float32:
		return math.IsNaN(float64(x)) || math.IsInf(float64(x), 0)
	case float64:
		return math.IsNaN(x) || math.IsInf(x, 0)
	case []any:
		for _, item := range x {
			if hasNonFiniteFloat(item) {
				return true
			}
		}
	case map[string]any:
		for _, field := range x {
			if hasNonFiniteFloat(field) {
				return true
			}
		}
	}
	return false
}

func readFixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	require.NoError(t, err)
	return data
}

func last(t *testing.T, array any) any {
	t.Helper()
	items, ok := array.([]any)
	require.True(t, ok)
	require.NotEmpty(t, items)
	return items[len(items)-1]
}

func document(flags byte, body ...byte) []byte {
	return append([]byte{':', ')', '\n', flags}, body...)
}

func tinyASCII(s string) []byte {
	return append([]byte{0x40 + byte(len(s)-1)}, s...)
}

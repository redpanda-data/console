// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

// Package smile decodes the Smile binary JSON format, as specified in
// https://github.com/FasterXML/smile-format-specification.
package smile

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strings"
)

const (
	headerLength = 4
	// Both back-reference tables hold at most this many strings and start over when full.
	maxSharedStrings = 1024
	// maxDepth bounds nesting so hostile input cannot exhaust the stack. It matches encoding/json.
	maxDepth = 10000

	flagSharedNames  = 0x01
	flagSharedValues = 0x02

	tokenStartArray  = 0xF8
	tokenEndArray    = 0xF9
	tokenStartObject = 0xFA
	tokenEndObject   = 0xFB
	stringEndMarker  = 0xFC
	tokenRawBinary   = 0xFD
	endOfContent     = 0xFF
)

var (
	errNoHeader = errors.New("smile: content does not start with the :)\\n header")
	errNoValue  = errors.New("smile: content has no value after the header")
)

// Decode returns the first value in a Smile document. Anything after that value is ignored.
//
// Values decode to the types encoding/json uses for JSON, except for numbers and binary data:
// integers decode to int64, 32-bit floats to float32, 64-bit floats to float64, big integers
// to *big.Int, big decimals to a json.Number written as Java's BigDecimal.toString writes it,
// and binary data to []byte.
func Decode(data []byte) (any, error) {
	if len(data) < headerLength || data[0] != ':' || data[1] != ')' || data[2] != '\n' {
		return nil, errNoHeader
	}
	flags := data[3]
	if version := flags >> 4; version != 0 {
		return nil, fmt.Errorf("smile: unsupported format version %d", version)
	}

	d := &decoder{data: data, pos: headerLength}
	if flags&flagSharedNames != 0 {
		d.names = &sharedStrings{}
	}
	if flags&flagSharedValues != 0 {
		d.values = &sharedStrings{}
	}

	if d.pos == len(d.data) || d.data[d.pos] == endOfContent {
		return nil, errNoValue
	}
	return d.value()
}

type decoder struct {
	data  []byte
	pos   int
	depth int
	// names and values are nil when the header says the encoder did not share them.
	names  *sharedStrings
	values *sharedStrings
}

// sharedStrings is a back-reference table. References are offsets from the start of the table.
type sharedStrings struct {
	entries []string
}

func (s *sharedStrings) add(value string) {
	if len(s.entries) == maxSharedStrings {
		s.entries = s.entries[:0]
	}
	s.entries = append(s.entries, value)
}

func lookup(table *sharedStrings, kind string, index int) (string, error) {
	if table == nil {
		return "", fmt.Errorf("smile: %s back-reference, but the header does not enable shared %ss", kind, kind)
	}
	if index >= len(table.entries) {
		return "", fmt.Errorf("smile: %s back-reference %d, but only %d are stored", kind, index, len(table.entries))
	}
	return table.entries[index], nil
}

func (d *decoder) readByte() (byte, error) {
	if d.pos >= len(d.data) {
		return 0, d.truncated()
	}
	b := d.data[d.pos]
	d.pos++
	return b, nil
}

// take returns the next n bytes without copying them.
func (d *decoder) take(n int) ([]byte, error) {
	if n < 0 || n > len(d.data)-d.pos {
		return nil, d.truncated()
	}
	b := d.data[d.pos : d.pos+n]
	d.pos += n
	return b, nil
}

func (d *decoder) truncated() error {
	return fmt.Errorf("smile: content ends unexpectedly at offset %d", len(d.data))
}

func (d *decoder) unexpected(b byte, mode string) error {
	return fmt.Errorf("smile: unexpected byte 0x%02X in %s at offset %d", b, mode, d.pos-1)
}

func (d *decoder) value() (any, error) {
	b, err := d.readByte()
	if err != nil {
		return nil, err
	}
	switch {
	case b <= 0x1F:
		if b == 0x00 {
			return nil, d.unexpected(b, "value")
		}
		return lookup(d.values, "string value", int(b)-1)
	case b <= 0x3F:
		return d.literalOrNumber(b)
	case b <= 0x7F:
		// Tiny ASCII holds 1-32 bytes, short ASCII 33-64.
		return d.shortValueString(int(b&0x3F) + 1)
	case b <= 0xBF:
		// Tiny Unicode holds 2-33 bytes, short Unicode 34-65.
		return d.shortValueString(int(b&0x3F) + 2)
	case b <= 0xDF:
		return int64(zigzag32(uint32(b & 0x1F))), nil
	default:
		return d.misc(b)
	}
}

func (d *decoder) literalOrNumber(b byte) (any, error) {
	switch b {
	case 0x20:
		return "", nil
	case 0x21:
		return nil, nil
	case 0x22:
		return false, nil
	case 0x23:
		return true, nil
	case 0x24:
		v, err := d.vint(5)
		return int64(zigzag32(uint32(v))), err //nolint:gosec // a 32-bit integer keeps its low 32 bits
	case 0x25:
		v, err := d.vint(10)
		return zigzag64(v), err
	case 0x26:
		return d.bigInteger()
	case 0x28:
		return d.float32()
	case 0x29:
		return d.float64()
	case 0x2A:
		return d.bigDecimal()
	default:
		return nil, d.unexpected(b, "value")
	}
}

func (d *decoder) misc(b byte) (any, error) {
	switch {
	case b <= 0xE7:
		// 0xE0-0xE3 is long ASCII and 0xE4-0xE7 long Unicode. Neither is back-referenceable.
		return d.terminatedString()
	case b <= 0xEB:
		return d.sevenBitBinary()
	case b <= 0xEF:
		low, err := d.readByte()
		if err != nil {
			return nil, err
		}
		return lookup(d.values, "string value", int(b&0x03)<<8|int(low))
	case b == tokenStartArray:
		return d.array()
	case b == tokenStartObject:
		return d.object()
	case b == tokenRawBinary:
		n, err := d.length()
		if err != nil {
			return nil, err
		}
		raw, err := d.take(n)
		return bytes.Clone(raw), err
	default:
		return nil, d.unexpected(b, "value")
	}
}

func (d *decoder) shortValueString(n int) (any, error) {
	raw, err := d.take(n)
	if err != nil {
		return nil, err
	}
	s := string(raw)
	if d.values != nil {
		d.values.add(s)
	}
	return s, nil
}

// terminatedString reads a variable-length string that ends with the 0xFC marker.
func (d *decoder) terminatedString() (string, error) {
	end := bytes.IndexByte(d.data[d.pos:], stringEndMarker)
	if end < 0 {
		return "", d.truncated()
	}
	s := string(d.data[d.pos : d.pos+end])
	d.pos += end + 1
	return s, nil
}

func (d *decoder) enter() error {
	d.depth++
	if d.depth > maxDepth {
		return fmt.Errorf("smile: nesting exceeds %d levels at offset %d", maxDepth, d.pos)
	}
	return nil
}

func (d *decoder) array() (any, error) {
	if err := d.enter(); err != nil {
		return nil, err
	}
	defer func() { d.depth-- }()

	items := []any{}
	for {
		if d.pos >= len(d.data) {
			return nil, d.truncated()
		}
		if d.data[d.pos] == tokenEndArray {
			d.pos++
			return items, nil
		}
		item, err := d.value()
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
}

func (d *decoder) object() (any, error) {
	if err := d.enter(); err != nil {
		return nil, err
	}
	defer func() { d.depth-- }()

	fields := map[string]any{}
	for {
		b, err := d.readByte()
		if err != nil {
			return nil, err
		}
		if b == tokenEndObject {
			return fields, nil
		}
		name, err := d.propertyName(b)
		if err != nil {
			return nil, err
		}
		field, err := d.value()
		if err != nil {
			return nil, err
		}
		fields[name] = field
	}
}

func (d *decoder) propertyName(b byte) (string, error) {
	switch {
	case b == 0x20:
		return "", nil
	case b >= 0x30 && b <= 0x33:
		low, err := d.readByte()
		if err != nil {
			return "", err
		}
		return lookup(d.names, "property name", int(b&0x03)<<8|int(low))
	case b == 0x34:
		name, err := d.terminatedString()
		if err != nil {
			return "", err
		}
		return d.storeName(name), nil
	case b >= 0x40 && b <= 0x7F:
		return lookup(d.names, "property name", int(b&0x3F))
	case b >= 0x80 && b <= 0xBF:
		// Short ASCII names hold 1-64 bytes.
		return d.shortName(int(b&0x3F) + 1)
	case b >= 0xC0 && b <= 0xF7:
		// Short Unicode names hold 2-57 bytes.
		return d.shortName(int(b-0xC0) + 2)
	default:
		return "", d.unexpected(b, "property name")
	}
}

func (d *decoder) shortName(n int) (string, error) {
	raw, err := d.take(n)
	if err != nil {
		return "", err
	}
	return d.storeName(string(raw)), nil
}

func (d *decoder) storeName(name string) string {
	if d.names != nil {
		d.names.add(name)
	}
	return name
}

// vint reads a big-endian variable-length integer of at most maxBytes bytes. Every byte but the
// last carries 7 bits; the last has its high bit set and carries 6. Bits beyond 64 are dropped.
func (d *decoder) vint(maxBytes int) (uint64, error) {
	var v uint64
	for range maxBytes {
		b, err := d.readByte()
		if err != nil {
			return 0, err
		}
		if b&0x80 != 0 {
			return v<<6 | uint64(b&0x3F), nil
		}
		v = v<<7 | uint64(b)
	}
	return 0, fmt.Errorf("smile: variable-length integer longer than %d bytes at offset %d", maxBytes, d.pos)
}

// length reads an unsigned length and rejects one longer than the remaining content.
func (d *decoder) length() (int, error) {
	n, err := d.vint(10)
	if err != nil {
		return 0, err
	}
	if n > uint64(len(d.data)-d.pos) {
		return 0, d.truncated()
	}
	return int(n), nil
}

func zigzag32(v uint32) int32 {
	return int32(v>>1) ^ -int32(v&1) //nolint:gosec // v>>1 fits in 31 bits
}

func zigzag64(v uint64) int64 {
	return int64(v>>1) ^ -int64(v&1) //nolint:gosec // v>>1 fits in 63 bits
}

// sevenBitBinary reads a length followed by data that uses only the low 7 bits of each byte:
// 8 bytes hold 7 data bytes, and a final group of n data bytes takes n+1 bytes, the last of
// which holds the remaining n bits in its low bits.
func (d *decoder) sevenBitBinary() ([]byte, error) {
	n, err := d.vint(10)
	if err != nil {
		return nil, err
	}
	remaining := uint64(len(d.data) - d.pos)
	// The encoded form is longer than the data, so a length beyond the remaining content is
	// rejected before it can size an allocation or overflow encodedLength.
	if n > remaining {
		return nil, d.truncated()
	}
	fullGroups, rest := n/7, n%7
	encodedLength := fullGroups * 8
	if rest > 0 {
		encodedLength += rest + 1
	}
	src, err := d.take(int(encodedLength))
	if err != nil {
		return nil, err
	}

	out := make([]byte, 0, n)
	var acc uint32
	var bits uint
	for i, b := range src {
		width := uint(7)
		if rest > 0 && i == len(src)-1 {
			width = uint(rest)
		}
		acc = acc<<width | uint32(b)&(1<<width-1)
		bits += width
		if bits >= 8 {
			bits -= 8
			out = append(out, byte(acc>>bits))
			acc &= 1<<bits - 1
		}
	}
	return out, nil
}

// bigInteger reads a big integer, encoded as the two's complement big-endian bytes that Java's
// BigInteger.toByteArray returns.
func (d *decoder) bigInteger() (*big.Int, error) {
	raw, err := d.sevenBitBinary()
	if err != nil {
		return nil, err
	}
	v := new(big.Int).SetBytes(raw)
	if len(raw) > 0 && raw[0]&0x80 != 0 {
		v.Sub(v, new(big.Int).Lsh(big.NewInt(1), uint(len(raw))*8))
	}
	return v, nil
}

// bigDecimal reads a scale followed by an unscaled big integer. The value is unscaled×10^-scale.
func (d *decoder) bigDecimal() (json.Number, error) {
	rawScale, err := d.vint(5)
	if err != nil {
		return "", err
	}
	unscaled, err := d.bigInteger()
	if err != nil {
		return "", err
	}
	return json.Number(formatBigDecimal(unscaled, zigzag32(uint32(rawScale)))), nil //nolint:gosec // a 32-bit scale keeps its low 32 bits
}

// formatBigDecimal writes a decimal as Java's BigDecimal.toString does: plainly when the scale
// is positive and the exponent is at least -6, and in scientific notation otherwise.
func formatBigDecimal(unscaled *big.Int, scale int32) string {
	sign := ""
	if unscaled.Sign() < 0 {
		sign = "-"
	}
	digits := new(big.Int).Abs(unscaled).String()
	if scale == 0 {
		return sign + digits
	}

	exponent := int64(len(digits)) - 1 - int64(scale)
	if scale > 0 && exponent >= -6 {
		point := len(digits) - int(scale)
		if point > 0 {
			return sign + digits[:point] + "." + digits[point:]
		}
		return sign + "0." + strings.Repeat("0", -point) + digits
	}

	var b strings.Builder
	b.WriteString(sign)
	b.WriteString(digits[:1])
	if len(digits) > 1 {
		b.WriteString(".")
		b.WriteString(digits[1:])
	}
	if exponent != 0 {
		fmt.Fprintf(&b, "E%+d", exponent)
	}
	return b.String()
}

// float32 reads 32 bits spread over 5 bytes of 7 bits each, most significant first.
func (d *decoder) float32() (float32, error) {
	raw, err := d.take(5)
	if err != nil {
		return 0, err
	}
	var bits uint32
	for _, b := range raw {
		bits = bits<<7 | uint32(b&0x7F)
	}
	return math.Float32frombits(bits), nil
}

// float64 reads 64 bits spread over 10 bytes of 7 bits each, most significant first.
func (d *decoder) float64() (float64, error) {
	raw, err := d.take(10)
	if err != nil {
		return 0, err
	}
	var bits uint64
	for _, b := range raw {
		bits = bits<<7 | uint64(b&0x7F)
	}
	return math.Float64frombits(bits), nil
}

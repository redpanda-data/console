// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package config

import (
	"encoding/json"
	"regexp"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRegexpJSONMarshal(t *testing.T) {
	type cfg struct {
		R Regexp
		L RegexpOrLiteral
	}

	out, err := json.Marshal(&cfg{})
	require.NoError(t, err)
	assert.JSONEq(t, `{"R":"","L":""}`, string(out))

	var in cfg
	require.NoError(t, json.Unmarshal([]byte(`{"R":"/a.*/","L":"/b.*/"}`), &in))
	out, err = json.Marshal(in)
	require.NoError(t, err)
	assert.JSONEq(t, `{"R":"a.*","L":"/b.*/"}`, string(out))

	// Regexp without a literal must not recurse.
	out, err = json.Marshal(RegexpOrLiteral{Regexp: regexp.MustCompile("x")})
	require.NoError(t, err)
	assert.JSONEq(t, `"x"`, string(out))
}

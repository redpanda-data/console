// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package rpconnect

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/redpanda-data/benthos/v4/public/service"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func fullCatalog(t *testing.T) *Catalog {
	t.Helper()
	catalog, err := NewCatalog(Exclusions{})
	require.NoError(t, err)
	return catalog
}

func TestListComponents(t *testing.T) {
	list := fullCatalog(t).Components()
	assert.NotEmpty(t, list.GetVersion())

	var redpanda bool
	for _, in := range list.GetInputs() {
		if in.GetName() == "redpanda" {
			redpanda = true
			assert.NotEmpty(t, in.GetConfig().GetChildren())
		}
	}
	assert.True(t, redpanda, "the redpanda input is part of the schema")
	assert.NotEmpty(t, list.GetOutputs())
	assert.NotEmpty(t, list.GetProcessors())
	assert.NotEmpty(t, list.GetBloblangFunctions())
}

func TestJSONSchema(t *testing.T) {
	var doc map[string]any
	require.NoError(t, json.Unmarshal(fullCatalog(t).JSONSchema(), &doc))
	assert.Contains(t, doc, "properties")
}

func TestLintPipelineConfig(t *testing.T) {
	tests := []struct {
		name       string
		config     string
		validateFn func(t *testing.T, lints []service.Lint, err error)
	}{
		{
			name: "valid config",
			config: `input:
  generate:
    mapping: 'root = "hello"'
output:
  drop: {}
`,
			validateFn: func(t *testing.T, lints []service.Lint, err error) {
				require.NoError(t, err)
				assert.Empty(t, lints)
			},
		},
		{
			name:   "missing input and output",
			config: "pipeline:\n  processors: []\n",
			validateFn: func(t *testing.T, lints []service.Lint, err error) {
				require.NoError(t, err)
				require.Len(t, lints, 2)
				assert.Contains(t, lints[0].What, "input")
				assert.Contains(t, lints[1].What, "output")
			},
		},
		{
			name:   "unknown field",
			config: "input:\n  generate:\n    mapping: 'root = 1'\n    nope: true\noutput:\n  drop: {}\n",
			validateFn: func(t *testing.T, lints []service.Lint, err error) {
				require.NoError(t, err)
				require.NotEmpty(t, lints)
				assert.Contains(t, lints[0].What, "nope")
			},
		},
		{
			name:   "invalid yaml",
			config: "input: [\n",
			validateFn: func(t *testing.T, _ []service.Lint, err error) {
				require.Error(t, err)
			},
		},
	}

	linter := fullCatalog(t).NewLinter()
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			lints, err := linter.LintPipelineConfig([]byte(tc.config))
			tc.validateFn(t, lints, err)
		})
	}
}

func TestLinterEnvVarLookup(t *testing.T) {
	config := "input:\n  generate:\n    mapping: 'root = \"${GREETING}\"'\noutput:\n  drop: {}\n"

	strict := fullCatalog(t).NewLinter(WithEnvVarLookup(func(context.Context, string) (string, bool) { return "", false }))
	lints, err := strict.LintPipelineConfig([]byte(config))
	require.NoError(t, err)
	require.Len(t, lints, 1)
	assert.Equal(t, service.LintMissingEnvVar, lints[0].Type)
	assert.True(t, strings.Contains(lints[0].What, "GREETING"))

	lenient := fullCatalog(t).NewLinter(WithEnvVarLookup(func(context.Context, string) (string, bool) { return "x", true }))
	lints, err = lenient.LintPipelineConfig([]byte(config))
	require.NoError(t, err)
	assert.Empty(t, lints)
}

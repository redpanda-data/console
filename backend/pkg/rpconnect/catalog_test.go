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
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func componentNames(t *testing.T, catalog *Catalog, section string) []string {
	t.Helper()
	list := catalog.Components()
	specs := map[string][]string{}
	for _, c := range list.GetProcessors() {
		specs["processors"] = append(specs["processors"], c.GetName())
	}
	for _, c := range list.GetInputs() {
		specs["inputs"] = append(specs["inputs"], c.GetName())
	}
	for _, c := range list.GetCaches() {
		specs["caches"] = append(specs["caches"], c.GetName())
	}
	for _, f := range list.GetBloblangFunctions() {
		specs["bloblang-functions"] = append(specs["bloblang-functions"], f.GetName())
	}
	return specs[section]
}

// schemaOptions lists the components the JSON schema offers for a definition,
// such as "processor".
func schemaOptions(t *testing.T, catalog *Catalog, definition string) []string {
	t.Helper()
	var schema struct {
		Definitions map[string]struct {
			AllOf []struct {
				AnyOf []struct {
					Properties map[string]json.RawMessage `json:"properties"`
				} `json:"anyOf"`
			} `json:"allOf"`
		} `json:"definitions"`
	}
	require.NoError(t, json.Unmarshal(catalog.JSONSchema(), &schema))
	var names []string
	for _, branch := range schema.Definitions[definition].AllOf {
		for _, option := range branch.AnyOf {
			for name := range option.Properties {
				names = append(names, name)
			}
		}
	}
	return names
}

func TestCatalogExclusions(t *testing.T) {
	full, err := NewCatalog(Exclusions{})
	require.NoError(t, err)
	assert.Contains(t, componentNames(t, full, "processors"), "command")
	assert.Contains(t, componentNames(t, full, "bloblang-functions"), "file")

	restricted, err := NewCatalog(Exclusions{
		Components:        map[string][]string{"processors": {"command"}, "inputs": {"file"}, "caches": {"file"}},
		BloblangFunctions: []string{"file"},
	})
	require.NoError(t, err)

	tests := []struct {
		name       string
		validateFn func(t *testing.T)
	}{
		{
			name: "the component list drops excluded components and functions",
			validateFn: func(t *testing.T) {
				assert.NotContains(t, componentNames(t, restricted, "processors"), "command")
				assert.NotContains(t, componentNames(t, restricted, "inputs"), "file")
				assert.NotContains(t, componentNames(t, restricted, "caches"), "file")
				assert.NotContains(t, componentNames(t, restricted, "bloblang-functions"), "file")
				assert.Contains(t, componentNames(t, restricted, "processors"), "mapping")
				assert.Len(t, componentNames(t, restricted, "processors"), len(componentNames(t, full, "processors"))-1)
			},
		},
		{
			name: "the JSON schema no longer offers an excluded component",
			validateFn: func(t *testing.T) {
				assert.Contains(t, schemaOptions(t, full, "processor"), "command")
				assert.NotContains(t, schemaOptions(t, restricted, "processor"), "command")
				assert.Contains(t, schemaOptions(t, restricted, "processor"), "mapping")
			},
		},
		{
			name: "linting rejects an excluded component",
			validateFn: func(t *testing.T) {
				config := "input:\n  generate:\n    mapping: root = {}\npipeline:\n  processors:\n    - command:\n        name: sh\noutput:\n  drop: {}\n"
				lints, err := restricted.NewLinter().LintPipelineConfig([]byte(config))
				require.NoError(t, err)
				require.NotEmpty(t, lints)
				assert.Contains(t, lints[0].What, "command")

				lints, err = full.NewLinter().LintPipelineConfig([]byte(config))
				require.NoError(t, err)
				assert.Empty(t, lints)
			},
		},
		{
			name: "linting rejects an excluded Bloblang function, wherever the mapping is",
			validateFn: func(t *testing.T) {
				config := "input:\n  generate:\n    mapping: 'root = file(\"/var/run/secrets/kubernetes.io/serviceaccount/token\")'\noutput:\n  drop: {}\n"
				lints, err := restricted.NewLinter().LintPipelineConfig([]byte(config))
				require.NoError(t, err)
				require.NotEmpty(t, lints)
				assert.True(t, strings.Contains(lints[0].What, "file"), lints[0].What)
			},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, tc.validateFn)
	}
}

func TestCatalogFieldExclusions(t *testing.T) {
	restricted, err := NewCatalog(Exclusions{Fields: []string{"init_files"}})
	require.NoError(t, err)

	for _, config := range []string{
		"input:\n  sql_raw:\n    driver: postgres\n    dsn: postgres://example.com/db\n    query: select 1\n    init_files: [/etc/passwd]\noutput:\n  drop: {}\n",
		"input:\n  generate:\n    mapping: root = {}\ncache_resources:\n  - label: c\n    sql:\n      driver: postgres\n      dsn: postgres://example.com/db\n      table: t\n      key_column: k\n      value_column: v\n      init_files: [/etc/passwd]\noutput:\n  drop: {}\n",
	} {
		lints, err := restricted.NewLinter().LintPipelineConfig([]byte(config))
		require.NoError(t, err)
		require.Len(t, lints, 1)
		assert.Equal(t, "field init_files not recognised", lints[0].What)
	}

	lints, err := restricted.NewLinter().LintPipelineConfig([]byte("input:\n  sql_raw:\n    driver: postgres\n    dsn: postgres://example.com/db\n    query: select 1\noutput:\n  drop: {}\n"))
	require.NoError(t, err)
	assert.Empty(t, lints, "the component itself stays")
	assert.Contains(t, componentNames(t, restricted, "inputs"), "sql_raw")
}

func TestCatalogRejectsWhatTheSchemaDoesNotHave(t *testing.T) {
	_, err := NewCatalog(Exclusions{
		Components:        map[string][]string{"widgets": {"x"}, "processors": {"comand", "command"}},
		BloblangFunctions: []string{"flie"},
		Fields:            []string{"init_flies"},
	})
	require.EqualError(t, err, "the schema has no bloblang-functions/flie, fields/init_flies, processors/comand, widgets/x to exclude")
}

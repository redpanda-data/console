// Copyright 2024 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

// Package rpconnect provides functionality used in endpoints for Redpanda Connect.
package rpconnect

import (
	"context"
	"fmt"

	"github.com/redpanda-data/benthos/v4/public/service"
	"gopkg.in/yaml.v3"
)

// Linter lints Redpanda connect configs.
type Linter struct {
	linter *service.StreamConfigLinter
}

// LinterOption configures a Linter.
type LinterOption func(*service.StreamConfigLinter)

// WithEnvVarLookup sets how the linter resolves `${NAME}` interpolations.
// Without it the linter checks the variables against the process environment.
func WithEnvVarLookup(fn func(ctx context.Context, key string) (string, bool)) LinterOption {
	return func(l *service.StreamConfigLinter) {
		l.SetEnvVarLookupFunc(fn)
	}
}

// NewLinter creates a new Linter instance.
func NewLinter(opts ...LinterOption) (*Linter, error) {
	schema, err := parsedSchema()
	if err != nil {
		return nil, err
	}

	linter := schema.NewStreamConfigLinter()
	for _, opt := range opts {
		opt(linter)
	}
	return &Linter{linter: linter}, nil
}

// LintYAMLConfig attempts to parse a config in YAML format and, if successful,
// returns a slice of linting errors, or an error if the parsing failed.
func (l *Linter) LintYAMLConfig(config []byte) ([]service.Lint, error) {
	return l.linter.LintYAML(config)
}

// LintPipelineConfig lints a config like LintYAMLConfig and additionally
// requires an explicit input and output, which a deployable pipeline needs.
func (l *Linter) LintPipelineConfig(config []byte) ([]service.Lint, error) {
	lints, err := l.linter.LintYAML(config)
	if err != nil {
		return lints, err
	}
	structural, err := validatePipelineStructure(config)
	if err != nil {
		return lints, err
	}
	return append(lints, structural...), nil
}

func validatePipelineStructure(config []byte) ([]service.Lint, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal(config, &doc); err != nil {
		return nil, fmt.Errorf("failed to parse config for the input and output check: %w", err)
	}
	root := &doc
	if root.Kind == yaml.DocumentNode && len(root.Content) > 0 {
		root = root.Content[0]
	}
	if root.Alias != nil {
		root = root.Alias
	}

	hasKey := func(name string) bool {
		if root.Kind != yaml.MappingNode {
			return false
		}
		for i := 0; i+1 < len(root.Content); i += 2 {
			if k := root.Content[i]; k.Kind == yaml.ScalarNode && k.Value == name {
				return true
			}
		}
		return false
	}

	var lints []service.Lint
	for _, field := range []string{"input", "output"} {
		if !hasKey(field) {
			lints = append(lints, service.Lint{
				Line:   0,
				Column: 1,
				Type:   service.LintMissing,
				What:   fmt.Sprintf("an explicit %s type must be specified", field),
			})
		}
	}
	return lints, nil
}

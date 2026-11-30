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
	"fmt"
	"sync"

	dataplanev1 "github.com/redpanda-data/console/backend/pkg/protogen/redpanda/api/dataplane/v1"
)

// listSchema mirrors the `list --format json-full` output of Redpanda Connect.
type listSchema struct {
	Version           string          `json:"version"`
	Buffers           []componentSpec `json:"buffers,omitempty"`
	Caches            []componentSpec `json:"caches,omitempty"`
	Inputs            []componentSpec `json:"inputs,omitempty"`
	Outputs           []componentSpec `json:"outputs,omitempty"`
	Processors        []componentSpec `json:"processors,omitempty"`
	RateLimits        []componentSpec `json:"rate-limits,omitempty"`
	Metrics           []componentSpec `json:"metrics,omitempty"`
	Tracers           []componentSpec `json:"tracers,omitempty"`
	Scanners          []componentSpec `json:"scanners,omitempty"`
	BloblangFunctions []functionSpec  `json:"bloblang-functions,omitempty"`
	BloblangMethods   []methodSpec    `json:"bloblang-methods,omitempty"`
}

type componentSpec struct {
	Name        string             `json:"name"`
	Type        string             `json:"type"`
	Status      string             `json:"status"`
	Summary     string             `json:"summary,omitempty"`
	Description string             `json:"description,omitempty"`
	Categories  []string           `json:"categories"`
	Footnotes   string             `json:"footnotes,omitempty"`
	Examples    []annotatedExample `json:"examples,omitempty"`
	Config      fieldSpec          `json:"config"`
	Version     string             `json:"version,omitempty"`
}

type annotatedExample struct {
	Config string `json:"config"`
}

type fieldSpec struct {
	Name             string      `json:"name"`
	Type             string      `json:"type"`
	Kind             string      `json:"kind"`
	Description      string      `json:"description,omitempty"`
	ShortDescription string      `json:"short_description,omitempty"`
	IsAdvanced       bool        `json:"is_advanced,omitempty"`
	IsDeprecated     bool        `json:"is_deprecated,omitempty"`
	IsOptional       bool        `json:"is_optional,omitempty"`
	Default          *any        `json:"default,omitempty"`
	Examples         []any       `json:"examples,omitempty"`
	AnnotatedOptions [][2]string `json:"annotated_options,omitempty"`
	Children         []fieldSpec `json:"children,omitempty"`
	Version          string      `json:"version,omitempty"`
	Interpolated     bool        `json:"interpolated,omitempty"`
}

type functionSpec struct {
	Name        string        `json:"name"`
	Description string        `json:"description,omitempty"`
	Status      string        `json:"status"`
	Category    string        `json:"category"`
	Params      params        `json:"params"`
	Examples    []exampleSpec `json:"examples,omitempty"`
	Version     string        `json:"version,omitempty"`
}

type methodSpec struct {
	Name        string           `json:"name"`
	Description string           `json:"description,omitempty"`
	Status      string           `json:"status"`
	Params      params           `json:"params"`
	Examples    []exampleSpec    `json:"examples,omitempty"`
	Categories  []methodCategory `json:"categories,omitempty"`
	Version     string           `json:"version,omitempty"`
}

type exampleSpec struct {
	Mapping string `json:"mapping"`
}

type params struct {
	Definitions []paramDefinition `json:"named,omitempty"`
}

type paramDefinition struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Type        string `json:"type"`
	Default     any    `json:"default,omitempty"`
}

type methodCategory struct {
	Category string `json:"category"`
}

var componentList = sync.OnceValues(func() (*dataplanev1.ComponentList, error) {
	var schema listSchema
	if err := json.Unmarshal(schemaBytes, &schema); err != nil {
		return nil, fmt.Errorf("failed to unmarshal schema: %w", err)
	}
	return buildComponentList(schema), nil
})

// ListComponents returns the components of the embedded schema in the shape the
// ListComponents endpoint serves. The returned message is shared; clone it
// before mutating.
func ListComponents() (*dataplanev1.ComponentList, error) {
	return componentList()
}

func buildComponentList(schema listSchema) *dataplanev1.ComponentList {
	return &dataplanev1.ComponentList{
		Version:           schema.Version,
		Buffers:           convertComponentSpecs(schema.Buffers),
		Caches:            convertComponentSpecs(schema.Caches),
		Inputs:            convertComponentSpecs(schema.Inputs),
		Outputs:           convertComponentSpecs(schema.Outputs),
		Processors:        convertComponentSpecs(schema.Processors),
		RateLimits:        convertComponentSpecs(schema.RateLimits),
		Metrics:           convertComponentSpecs(schema.Metrics),
		Tracers:           convertComponentSpecs(schema.Tracers),
		Scanners:          convertComponentSpecs(schema.Scanners),
		BloblangFunctions: convertFunctionSpecs(schema.BloblangFunctions),
		BloblangMethods:   convertMethodSpecs(schema.BloblangMethods),
	}
}

func convertComponentSpecs(components []componentSpec) []*dataplanev1.ComponentSpec {
	out := make([]*dataplanev1.ComponentSpec, 0, len(components))
	for _, c := range components {
		spec := &dataplanev1.ComponentSpec{
			Name:        c.Name,
			Type:        c.Type,
			Status:      componentStatus(c.Status),
			Summary:     c.Summary,
			Description: c.Description,
			Categories:  c.Categories,
			Version:     c.Version,
			Footnotes:   c.Footnotes,
			Config:      convertFieldSpec(c.Config),
		}
		for _, ex := range c.Examples {
			spec.Examples = append(spec.Examples, ex.Config)
		}
		out = append(out, spec)
	}
	return out
}

func convertFunctionSpecs(functions []functionSpec) []*dataplanev1.BloblangFunctionSpec {
	out := make([]*dataplanev1.BloblangFunctionSpec, 0, len(functions))
	for _, f := range functions {
		spec := &dataplanev1.BloblangFunctionSpec{
			Name:        f.Name,
			Description: f.Description,
			Status:      f.Status,
			Categories:  []string{f.Category},
			Version:     f.Version,
			Params:      convertParams(f.Params),
		}
		for _, ex := range f.Examples {
			spec.Examples = append(spec.Examples, ex.Mapping)
		}
		out = append(out, spec)
	}
	return out
}

func convertMethodSpecs(methods []methodSpec) []*dataplanev1.BloblangMethodSpec {
	out := make([]*dataplanev1.BloblangMethodSpec, 0, len(methods))
	for _, m := range methods {
		spec := &dataplanev1.BloblangMethodSpec{
			Name:        m.Name,
			Description: m.Description,
			Status:      m.Status,
			Version:     m.Version,
			Params:      convertParams(m.Params),
		}
		for _, cat := range m.Categories {
			spec.Categories = append(spec.Categories, cat.Category)
		}
		for _, ex := range m.Examples {
			spec.Examples = append(spec.Examples, ex.Mapping)
		}
		out = append(out, spec)
	}
	return out
}

func convertFieldSpec(f fieldSpec) *dataplanev1.FieldSpec {
	spec := &dataplanev1.FieldSpec{
		Name:             f.Name,
		Type:             f.Type,
		Kind:             f.Kind,
		Description:      f.Description,
		ShortDescription: f.ShortDescription,
		Advanced:         f.IsAdvanced,
		Deprecated:       f.IsDeprecated,
		Optional:         f.IsOptional,
		Version:          f.Version,
		Interpolated:     []string{},
	}
	// The proto carries defaults and examples as strings, so non-string values
	// are dropped, matching the Cloud implementation of this endpoint.
	if f.Default != nil {
		if s, ok := (*f.Default).(string); ok {
			spec.DefaultValue = s
		}
	}
	for _, ex := range f.Examples {
		if s, ok := ex.(string); ok {
			spec.Examples = append(spec.Examples, s)
		}
	}
	if f.Interpolated {
		spec.Interpolated = []string{"true"}
	}
	for _, opt := range f.AnnotatedOptions {
		spec.AnnotatedOptions = append(spec.AnnotatedOptions, &dataplanev1.AnnotatedOption{
			Value:       opt[0],
			Description: opt[1],
		})
	}
	for _, child := range f.Children {
		spec.Children = append(spec.Children, convertFieldSpec(child))
	}
	return spec
}

func convertParams(p params) *dataplanev1.ParamSpec {
	spec := &dataplanev1.ParamSpec{}
	for _, def := range p.Definitions {
		param := &dataplanev1.ParamDefinition{
			Name:        def.Name,
			Description: def.Description,
			Type:        def.Type,
		}
		if s, ok := def.Default.(string); ok {
			param.DefaultValue = s
		}
		spec.Definitions = append(spec.Definitions, param)
	}
	return spec
}

func componentStatus(status string) dataplanev1.ComponentStatus {
	switch status {
	case "stable":
		return dataplanev1.ComponentStatus_COMPONENT_STATUS_STABLE
	case "beta":
		return dataplanev1.ComponentStatus_COMPONENT_STATUS_BETA
	case "experimental":
		return dataplanev1.ComponentStatus_COMPONENT_STATUS_EXPERIMENTAL
	case "deprecated":
		return dataplanev1.ComponentStatus_COMPONENT_STATUS_DEPRECATED
	default:
		return dataplanev1.ComponentStatus_COMPONENT_STATUS_UNSPECIFIED
	}
}

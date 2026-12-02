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
	"slices"

	"github.com/redpanda-data/benthos/v4/public/service"

	dataplanev1 "github.com/redpanda-data/console/backend/pkg/protogen/redpanda/api/dataplane/v1"
)

// Exclusions are components and Bloblang functions a deployment does not offer
// its pipelines.
type Exclusions struct {
	// Components maps a component section of the schema, such as "inputs",
	// "outputs", "processors" or "caches", to the names to remove from it.
	Components map[string][]string
	// BloblangFunctions are the Bloblang functions to remove, such as "file".
	BloblangFunctions []string
}

// Catalog is the embedded schema without the excluded components and Bloblang
// functions. Its JSON schema, component list and linter agree, so the editor
// never offers what a save would reject, and a config that uses an excluded
// component or function fails linting.
type Catalog struct {
	schema     *service.ConfigSchema
	jsonSchema []byte
	components *dataplanev1.ComponentList
}

// NewCatalog builds a catalog from the embedded schema.
func NewCatalog(ex Exclusions) (*Catalog, error) {
	raw, err := excludeFromSchema(schemaBytes, ex)
	if err != nil {
		return nil, err
	}
	schema, err := service.ConfigSchemaFromJSONV0(raw)
	if err != nil {
		return nil, fmt.Errorf("failed to parse schema: %w", err)
	}
	jsonSchema, err := schema.MarshalJSONSchema()
	if err != nil {
		return nil, fmt.Errorf("failed to marshal JSON schema: %w", err)
	}
	var list listSchema
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, fmt.Errorf("failed to unmarshal schema: %w", err)
	}
	return &Catalog{schema: schema, jsonSchema: jsonSchema, components: buildComponentList(list)}, nil
}

// JSONSchema is what the GetPipelineServiceConfigSchema endpoint serves.
func (c *Catalog) JSONSchema() []byte {
	return c.jsonSchema
}

// Components is what the ListComponents endpoint serves. The message is
// shared; clone it before mutating.
func (c *Catalog) Components() *dataplanev1.ComponentList {
	return c.components
}

// NewLinter lints configs against the catalog.
func (c *Catalog) NewLinter(opts ...LinterOption) *Linter {
	linter := c.schema.NewStreamConfigLinter()
	for _, opt := range opts {
		opt(linter)
	}
	return &Linter{linter: linter}
}

// excludeFromSchema removes the excluded entries from a `list --format
// json-full` schema, leaving every other key as it is.
func excludeFromSchema(raw []byte, ex Exclusions) ([]byte, error) {
	sections := make(map[string][]string, len(ex.Components)+1)
	for section, names := range ex.Components {
		sections[section] = names
	}
	if len(ex.BloblangFunctions) > 0 {
		sections["bloblang-functions"] = ex.BloblangFunctions
	}
	if len(sections) == 0 {
		return raw, nil
	}

	var schema map[string]json.RawMessage
	if err := json.Unmarshal(raw, &schema); err != nil {
		return nil, fmt.Errorf("failed to unmarshal schema: %w", err)
	}
	for section, names := range sections {
		entries, ok := schema[section]
		if !ok {
			return nil, fmt.Errorf("the schema has no %q section", section)
		}
		var items []json.RawMessage
		if err := json.Unmarshal(entries, &items); err != nil {
			return nil, fmt.Errorf("failed to unmarshal schema section %q: %w", section, err)
		}
		kept := make([]json.RawMessage, 0, len(items))
		for _, item := range items {
			var named struct {
				Name string `json:"name"`
			}
			if err := json.Unmarshal(item, &named); err != nil {
				return nil, fmt.Errorf("failed to read a name in schema section %q: %w", section, err)
			}
			if !slices.Contains(names, named.Name) {
				kept = append(kept, item)
			}
		}
		out, err := json.Marshal(kept)
		if err != nil {
			return nil, err
		}
		schema[section] = out
	}
	return json.Marshal(schema)
}

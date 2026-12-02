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
	"strings"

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
	// Fields are config fields to remove from every component that has them,
	// such as "init_files".
	Fields []string
}

// componentSections are the schema sections that list components.
var componentSections = []string{
	"buffers", "caches", "inputs", "metrics", "outputs", "processors", "rate-limits", "scanners", "tracers",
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
	if len(ex.Components) == 0 && len(ex.BloblangFunctions) == 0 && len(ex.Fields) == 0 {
		return raw, nil
	}
	var schema map[string]json.RawMessage
	if err := json.Unmarshal(raw, &schema); err != nil {
		return nil, fmt.Errorf("failed to unmarshal schema: %w", err)
	}
	removed := removals{}
	for _, section := range componentSections {
		entries, ok := schema[section]
		if !ok {
			continue
		}
		out, err := filterSection(entries, section, ex.Components[section], ex.Fields, removed)
		if err != nil {
			return nil, fmt.Errorf("failed to filter schema section %q: %w", section, err)
		}
		schema[section] = out
	}
	if len(ex.BloblangFunctions) > 0 {
		out, err := filterSection(schema[bloblangFunctions], bloblangFunctions, ex.BloblangFunctions, nil, removed)
		if err != nil {
			return nil, fmt.Errorf("failed to filter Bloblang functions: %w", err)
		}
		schema[bloblangFunctions] = out
	}
	if missing := removed.missing(ex); len(missing) > 0 {
		return nil, fmt.Errorf("the schema has no %s to exclude", strings.Join(missing, ", "))
	}
	return json.Marshal(schema)
}

const bloblangFunctions = "bloblang-functions"

// removals records what excludeFromSchema removed, keyed by section and name,
// so that a misspelt or renamed exclusion fails instead of excluding nothing.
type removals map[string]bool

func (r removals) add(section, name string) {
	r[section+"/"+name] = true
}

func (r removals) missing(ex Exclusions) []string {
	var missing []string
	check := func(section string, names []string) {
		for _, name := range names {
			if !r[section+"/"+name] {
				missing = append(missing, section+"/"+name)
			}
		}
	}
	for section, names := range ex.Components {
		check(section, names)
	}
	check(bloblangFunctions, ex.BloblangFunctions)
	check("fields", ex.Fields)
	slices.Sort(missing)
	return missing
}

// filterSection drops the entries named in names, and the fields from the
// config of the entries it keeps.
func filterSection(raw json.RawMessage, section string, names, fields []string, removed removals) (json.RawMessage, error) {
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	kept := make([]json.RawMessage, 0, len(items))
	for _, item := range items {
		var entry struct {
			Name string `json:"name"`
		}
		if err := json.Unmarshal(item, &entry); err != nil {
			return nil, err
		}
		if slices.Contains(names, entry.Name) {
			removed.add(section, entry.Name)
			continue
		}
		if len(fields) > 0 {
			trimmed, err := dropFields(item, fields, removed)
			if err != nil {
				return nil, err
			}
			item = trimmed
		}
		kept = append(kept, item)
	}
	return json.Marshal(kept)
}

// dropFields removes the named top-level fields from a component's config,
// returning item itself when it has none of them.
func dropFields(item json.RawMessage, fields []string, removed removals) (json.RawMessage, error) {
	var component map[string]json.RawMessage
	if err := json.Unmarshal(item, &component); err != nil {
		return nil, err
	}
	rawConfig, ok := component["config"]
	if !ok {
		return item, nil
	}
	var config map[string]json.RawMessage
	if err := json.Unmarshal(rawConfig, &config); err != nil {
		return nil, err
	}
	rawChildren, ok := config["children"]
	if !ok {
		return item, nil
	}
	var children []json.RawMessage
	if err := json.Unmarshal(rawChildren, &children); err != nil {
		return nil, err
	}
	kept := make([]json.RawMessage, 0, len(children))
	for _, child := range children {
		var named struct {
			Name string `json:"name"`
		}
		if err := json.Unmarshal(child, &named); err != nil {
			return nil, err
		}
		if slices.Contains(fields, named.Name) {
			removed.add("fields", named.Name)
		} else {
			kept = append(kept, child)
		}
	}
	if len(kept) == len(children) {
		return item, nil
	}
	var err error
	if config["children"], err = json.Marshal(kept); err != nil {
		return nil, err
	}
	if component["config"], err = json.Marshal(config); err != nil {
		return nil, err
	}
	return json.Marshal(component)
}

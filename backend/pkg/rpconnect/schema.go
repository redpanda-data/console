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
	_ "embed"
	"sync"
)

// This schema is generated from the Redpanda Connect image the Redpanda
// Operator deploys by default, with the command:
//
//	docker run --rm docker.redpanda.com/redpandadata/connect:<version> list --format json-full | jq -c --sort-keys 'del(.date)' > ./data/schema.json
//
//go:embed data/schema.json
var schemaBytes []byte

// GetConfigSchema returns the static config schema for Redpanda Connect.
func GetConfigSchema() []byte {
	return schemaBytes
}

// fullCatalog is the embedded schema with nothing excluded.
var fullCatalog = sync.OnceValues(func() (*Catalog, error) {
	return NewCatalog(Exclusions{})
})

// GetJSONSchema returns the embedded schema as a JSON Schema document, which is
// what the GetPipelineServiceConfigSchema endpoint serves.
func GetJSONSchema() ([]byte, error) {
	catalog, err := fullCatalog()
	if err != nil {
		return nil, err
	}
	return catalog.JSONSchema(), nil
}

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
	"fmt"
	"sync"

	"github.com/redpanda-data/benthos/v4/public/service"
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

var parsedSchema = sync.OnceValues(func() (*service.ConfigSchema, error) {
	schema, err := service.ConfigSchemaFromJSONV0(schemaBytes)
	if err != nil {
		return nil, fmt.Errorf("failed to parse schema: %w", err)
	}
	return schema, nil
})

var jsonSchema = sync.OnceValues(func() ([]byte, error) {
	schema, err := parsedSchema()
	if err != nil {
		return nil, err
	}
	out, err := schema.MarshalJSONSchema()
	if err != nil {
		return nil, fmt.Errorf("failed to marshal JSON schema: %w", err)
	}
	return out, nil
})

// GetJSONSchema returns the embedded schema as a JSON Schema document, which is
// what the GetPipelineServiceConfigSchema endpoint serves.
func GetJSONSchema() ([]byte, error) {
	return jsonSchema()
}

// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

// Package pipelineapi is the contract between Console and a pipeline API that
// serves Redpanda Connect pipelines for it, such as the Redpanda Operator's on
// Kubernetes, besides the dataplane and console protos the API serves.
package pipelineapi

const (
	// BearerPrefix starts the Authorization header of every call, with
	// Console's service account token for the pipeline API's audience, or a
	// token shared with the pipeline API.
	BearerPrefix = "Bearer "

	// PrincipalHeader carries the Console user a call is made for. Console
	// authorizes the user; the pipeline API trusts the header only from a
	// caller it authenticated, and records it as a pipeline's creator.
	PrincipalHeader = "X-Redpanda-Console-Principal"

	// MinTokenLength keeps a shared token out of guessing range.
	MinTokenLength = 32
)

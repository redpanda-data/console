// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package connect

import (
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/redpanda-data/console/backend/pkg/config"
)

func TestNewServiceReturnsTLSConfigError(t *testing.T) {
	cfg := config.KafkaConnect{Clusters: []config.KafkaConnectCluster{{
		Name: "local",
		URL:  "https://localhost:8083",
		TLS:  config.TLS{Enabled: true, CaFilepath: filepath.Join(t.TempDir(), "missing.pem")},
	}}}
	require.Error(t, cfg.Validate())

	_, err := NewService(cfg, slog.New(slog.DiscardHandler))
	require.ErrorContains(t, err, `Kafka connect cluster "local"`)
}

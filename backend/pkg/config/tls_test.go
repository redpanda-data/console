// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package config

import (
	"crypto/tls"
	"fmt"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	tlspkg "github.com/redpanda-data/console/backend/pkg/tls"
)

func TestTLSConfigAppliesPolicy(t *testing.T) {
	policy := tlspkg.ApplyTLSPolicy(&tls.Config{})
	toTLS13 := func(cfg *tls.Config) error {
		cfg.MinVersion = tls.VersionTLS13
		return nil
	}

	builders := map[string]func(c *TLS, overrides ...func(*tls.Config) error) (*tls.Config, error){
		"TLSConfig": func(c *TLS, overrides ...func(*tls.Config) error) (*tls.Config, error) {
			return c.TLSConfig(overrides...)
		},
		"TLSConfigWithReloader": func(c *TLS, overrides ...func(*tls.Config) error) (*tls.Config, error) {
			return c.TLSConfigWithReloader(t.Context(), slog.New(slog.DiscardHandler), "localhost", overrides...)
		},
	}

	for name, build := range builders {
		for _, enabled := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s enabled=%t", name, enabled), func(t *testing.T) {
				cfg, err := build(&TLS{Enabled: enabled})
				require.NoError(t, err)
				assert.Equal(t, policy.MinVersion, cfg.MinVersion)
				assert.Equal(t, policy.CipherSuites, cfg.CipherSuites)
				assert.Empty(t, cfg.CurvePreferences)
			})
		}

		t.Run(name+" with legacy cipher suites", func(t *testing.T) {
			tlspkg.SetLegacyCipherSuites(true)
			t.Cleanup(func() { tlspkg.SetLegacyCipherSuites(false) })

			cfg, err := build(&TLS{Enabled: true})
			require.NoError(t, err)
			assert.Equal(t, uint16(tls.VersionTLS12), cfg.MinVersion)
			assert.Contains(t, cfg.CipherSuites, tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256)

			cfg, err = build(&TLS{Enabled: false})
			require.NoError(t, err)
			assert.Equal(t, uint16(tls.VersionTLS12), cfg.MinVersion)
			assert.Empty(t, cfg.CipherSuites)
		})

		t.Run(name+" keeps an override", func(t *testing.T) {
			cfg, err := build(&TLS{Enabled: true}, toTLS13)
			require.NoError(t, err)
			assert.Equal(t, uint16(tls.VersionTLS13), cfg.MinVersion)
			assert.Equal(t, policy.CipherSuites, cfg.CipherSuites)
		})
	}
}

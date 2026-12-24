// Copyright 2026 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package tls

import (
	libtls "crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync/atomic"
)

const policyHint = "the peer possibly does not support the Console TLS policy: " +
	"key exchange with P-384, P-521 or a post-quantum hybrid such as X25519MLKEM768, " +
	"and on TLS 1.2 an ECDHE AES-256-GCM suite and no P-256 ECDSA certificate; " +
	"set GODEBUG=tlskex=all to allow X25519 and P-256 again, " +
	"and set tlsPolicy.legacyCipherSuites to true to allow the other TLS 1.2 cipher suites"

var legacyCipherSuites atomic.Bool

// SetLegacyCipherSuites turns the TLS 1.2 cipher suite limit of the policy off or on for the whole process.
func SetLegacyCipherSuites(enabled bool) {
	legacyCipherSuites.Store(enabled)
}

// ApplyTLSPolicy sets the Console TLS policy on cfg and returns cfg.
// The tlskex=no256ecc build default in go.mod limits the key exchange groups, so cfg has no CurvePreferences.
func ApplyTLSPolicy(cfg *libtls.Config) *libtls.Config {
	cfg.MinVersion = libtls.VersionTLS12
	if !legacyCipherSuites.Load() {
		cfg.CipherSuites = []uint16{
			libtls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384,
			libtls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
		}
	}
	return cfg
}

// ApplyTLSPolicyToServer makes srv use the TLS policy on each handshake. It reads srv.TLSConfig on each handshake.
// net/http refuses HTTP/2 if TLSConfig.CipherSuites has no AES-128-GCM suite, so the policy is not set on TLSConfig.
func ApplyTLSPolicyToServer(srv *http.Server) {
	if srv.TLSConfig == nil {
		return
	}
	next := srv.TLSConfig.GetConfigForClient
	srv.TLSConfig.GetConfigForClient = func(hello *libtls.ClientHelloInfo) (*libtls.Config, error) {
		if next != nil {
			cfg, err := next(hello)
			if err != nil {
				return nil, err
			}
			if cfg != nil {
				return ApplyTLSPolicy(cfg.Clone()), nil
			}
		}
		if srv.TLSConfig == nil {
			return nil, errors.New("the server has no TLS configuration")
		}
		cfg := ApplyTLSPolicy(srv.TLSConfig.Clone())
		// net/http adds the "h2" entry only when it serves HTTP/2.
		cfg.NextProtos = []string{"http/1.1"}
		if _, ok := srv.TLSNextProto["h2"]; ok {
			cfg.NextProtos = []string{"h2", "http/1.1"}
		}
		return cfg, nil
	}
}

// WithPolicyHint adds the TLS policy and its override to err if the peer refused the TLS handshake.
func WithPolicyHint(err error) error {
	// crypto/tls does not export the alert type, so the alert text is the only way to identify it.
	var opErr *net.OpError
	if !errors.As(err, &opErr) || opErr.Op != "remote error" || opErr.Err == nil || opErr.Err.Error() != "tls: handshake failure" {
		return err
	}
	return fmt.Errorf("%w: %s", err, policyHint)
}

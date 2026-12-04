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
	"net/http"
)

// ApplyTLSPolicy sets the Console TLS policy on cfg and returns cfg.
func ApplyTLSPolicy(cfg *libtls.Config) *libtls.Config {
	cfg.MinVersion = libtls.VersionTLS12
	cfg.CurvePreferences = []libtls.CurveID{libtls.SecP384r1MLKEM1024, libtls.X25519MLKEM768, libtls.CurveP384}
	cfg.CipherSuites = []uint16{
		libtls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384,
		libtls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
	}
	return cfg
}

// ApplyTLSPolicyToServer makes srv use the TLS policy on each handshake.
// net/http refuses HTTP/2 if TLSConfig.CipherSuites has no AES-128-GCM suite, so the policy is not set on TLSConfig.
func ApplyTLSPolicyToServer(srv *http.Server) {
	if srv.TLSConfig == nil {
		return
	}
	policyCfg := ApplyTLSPolicy(srv.TLSConfig.Clone())
	policyCfg.NextProtos = []string{"h2", "http/1.1"}
	srv.TLSConfig.GetConfigForClient = func(*libtls.ClientHelloInfo) (*libtls.Config, error) {
		return policyCfg, nil
	}
}

// NewHTTPTransport returns a default HTTP transport that uses the TLS policy.
func NewHTTPTransport() *http.Transport {
	transport := &http.Transport{}
	if dt, ok := http.DefaultTransport.(*http.Transport); ok {
		transport = dt.Clone()
	}
	transport.TLSClientConfig = ApplyTLSPolicy(&libtls.Config{})
	return transport
}

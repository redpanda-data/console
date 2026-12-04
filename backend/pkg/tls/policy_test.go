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
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	libtls "crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newP384ServerCert returns a self-signed ECDSA P-384 certificate for localhost and a pool that trusts it.
func newP384ServerCert(t *testing.T) (libtls.Certificate, *x509.CertPool) {
	t.Helper()

	key, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	require.NoError(t, err)

	template := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{Organization: []string{"Test Server"}},
		DNSNames:              []string{"localhost"},
		NotBefore:             time.Now().Add(-time.Minute),
		NotAfter:              time.Now().Add(time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		IsCA:                  true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	require.NoError(t, err)

	leaf, err := x509.ParseCertificate(der)
	require.NoError(t, err)

	roots := x509.NewCertPool()
	roots.AddCert(leaf)
	return libtls.Certificate{Certificate: [][]byte{der}, PrivateKey: key, Leaf: leaf}, roots
}

func handshake(t *testing.T, client, server *libtls.Config) (libtls.ConnectionState, error) {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	defer listener.Close()

	go func() {
		serverConn, err := listener.Accept()
		if err != nil {
			return
		}
		defer serverConn.Close()
		_ = libtls.Server(serverConn, server).HandshakeContext(ctx)
		<-ctx.Done()
	}()

	clientConn, err := (&net.Dialer{}).DialContext(ctx, "tcp", listener.Addr().String())
	require.NoError(t, err)
	defer clientConn.Close()

	conn := libtls.Client(clientConn, client)
	err = conn.HandshakeContext(ctx)
	return conn.ConnectionState(), err
}

func TestApplyTLSPolicyHandshake(t *testing.T) {
	serverCert, roots := newP384ServerCert(t)

	tests := []struct {
		name       string
		server     *libtls.Config
		validateFn func(t *testing.T, state libtls.ConnectionState, err error)
	}{
		{
			name:   "both sides use the policy",
			server: ApplyTLSPolicy(&libtls.Config{}),
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, uint16(libtls.VersionTLS13), state.Version)
				// Go selects by its own order, not by the order of CurvePreferences.
				assert.Equal(t, libtls.X25519MLKEM768, state.CurveID)
			},
		},
		{
			name:   "server allows only P-256",
			server: &libtls.Config{CurvePreferences: []libtls.CurveID{libtls.CurveP256}},
			validateFn: func(t *testing.T, _ libtls.ConnectionState, err error) {
				require.Error(t, err)
			},
		},
		{
			name:   "server allows only X25519MLKEM768 and X25519",
			server: &libtls.Config{CurvePreferences: []libtls.CurveID{libtls.X25519MLKEM768, libtls.X25519}},
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, libtls.X25519MLKEM768, state.CurveID)
			},
		},
		{
			name:   "server allows only SecP384r1MLKEM1024",
			server: &libtls.Config{CurvePreferences: []libtls.CurveID{libtls.SecP384r1MLKEM1024}},
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, libtls.SecP384r1MLKEM1024, state.CurveID)
			},
		},
		{
			name:   "server allows at most TLS 1.2",
			server: &libtls.Config{MaxVersion: libtls.VersionTLS12},
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, uint16(libtls.VersionTLS12), state.Version)
				assert.Equal(t, libtls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384, state.CipherSuite)
				assert.Equal(t, libtls.CurveP384, state.CurveID)
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			tc.server.Certificates = []libtls.Certificate{serverCert}
			client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})

			state, err := handshake(t, client, tc.server)
			tc.validateFn(t, state, err)
		})
	}
}

func TestApplyTLSPolicyToServer(t *testing.T) {
	serverCert, roots := newP384ServerCert(t)

	srv := &http.Server{
		ReadHeaderTimeout: 10 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusNoContent)
		}),
		TLSConfig: &libtls.Config{
			MinVersion: libtls.VersionTLS12,
			GetCertificate: func(*libtls.ClientHelloInfo) (*libtls.Certificate, error) {
				return &serverCert, nil
			},
		},
	}
	ApplyTLSPolicyToServer(srv)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)

	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.ServeTLS(listener, "", "") }()
	t.Cleanup(func() {
		require.NoError(t, srv.Close())
		assert.ErrorIs(t, <-serveErr, http.ErrServerClosed)
	})

	tests := []struct {
		name       string
		client     *libtls.Config
		validateFn func(t *testing.T, res *http.Response, err error)
	}{
		{
			name:   "client uses the policy",
			client: ApplyTLSPolicy(&libtls.Config{}),
			validateFn: func(t *testing.T, res *http.Response, err error) {
				require.NoError(t, err)
				assert.Equal(t, 2, res.ProtoMajor)
				assert.Equal(t, uint16(libtls.VersionTLS13), res.TLS.Version)
				assert.Equal(t, libtls.X25519MLKEM768, res.TLS.CurveID)
			},
		},
		{
			name:   "client allows at most TLS 1.2",
			client: ApplyTLSPolicy(&libtls.Config{MaxVersion: libtls.VersionTLS12}),
			validateFn: func(t *testing.T, res *http.Response, err error) {
				require.NoError(t, err)
				assert.Equal(t, 2, res.ProtoMajor)
				assert.Equal(t, uint16(libtls.VersionTLS12), res.TLS.Version)
				assert.Equal(t, libtls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384, res.TLS.CipherSuite)
			},
		},
		{
			name: "client allows only AES-128 on TLS 1.2",
			client: &libtls.Config{
				MaxVersion:   libtls.VersionTLS12,
				CipherSuites: []uint16{libtls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256},
			},
			validateFn: func(t *testing.T, _ *http.Response, err error) {
				require.Error(t, err)
			},
		},
		{
			name:   "client allows only X25519",
			client: &libtls.Config{CurvePreferences: []libtls.CurveID{libtls.X25519}},
			validateFn: func(t *testing.T, _ *http.Response, err error) {
				require.Error(t, err)
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			tc.client.RootCAs = roots
			tc.client.ServerName = "localhost"
			transport := &http.Transport{TLSClientConfig: tc.client, ForceAttemptHTTP2: true}
			defer transport.CloseIdleConnections()

			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, fmt.Sprintf("https://%s/", listener.Addr()), http.NoBody)
			require.NoError(t, err)

			res, err := (&http.Client{Transport: transport}).Do(req)
			if res != nil {
				defer res.Body.Close()
			}
			tc.validateFn(t, res, err)
		})
	}
}

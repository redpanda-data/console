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
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	libtls "crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"os"
	"os/exec"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newServerCert returns a self-signed certificate for localhost and a pool that trusts it.
func newServerCert(t *testing.T, key crypto.Signer) (libtls.Certificate, *x509.CertPool) {
	t.Helper()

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
	der, err := x509.CreateCertificate(rand.Reader, template, template, key.Public(), key)
	require.NoError(t, err)

	leaf, err := x509.ParseCertificate(der)
	require.NoError(t, err)

	roots := x509.NewCertPool()
	roots.AddCert(leaf)
	return libtls.Certificate{Certificate: [][]byte{der}, PrivateKey: key, Leaf: leaf}, roots
}

func newP384ServerCert(t *testing.T) (libtls.Certificate, *x509.CertPool) {
	t.Helper()

	key, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	require.NoError(t, err)
	return newServerCert(t, key)
}

func newRSAServerCert(t *testing.T) (libtls.Certificate, *x509.CertPool) {
	t.Helper()

	key, err := rsa.GenerateKey(rand.Reader, 3072)
	require.NoError(t, err)
	return newServerCert(t, key)
}

// inChild reports whether the test runs in the child process.
// In the parent, it runs the same test again in a child process with godebug as its GODEBUG.
func inChild(t *testing.T, godebug string) bool {
	t.Helper()

	const childEnv = "TLS_POLICY_TEST_CHILD"
	if os.Getenv(childEnv) == "1" {
		return true
	}

	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^"+t.Name()+"$")
	cmd.Env = append(os.Environ(), childEnv+"=1", "GODEBUG="+godebug)
	out, err := cmd.CombinedOutput()
	require.NoError(t, err, string(out))
	require.NotContains(t, string(out), "no tests to run")
	return false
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

// startPolicyServer starts an HTTPS server with the policy and returns its address.
// It calls afterPolicy after ApplyTLSPolicyToServer and before the server starts.
func startPolicyServer(t *testing.T, cfg *libtls.Config, afterPolicy func(*libtls.Config)) string {
	t.Helper()

	srv := &http.Server{
		ReadHeaderTimeout: 10 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusNoContent)
		}),
		TLSConfig: cfg,
	}
	ApplyTLSPolicyToServer(srv)
	if afterPolicy != nil {
		afterPolicy(srv.TLSConfig)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)

	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.ServeTLS(listener, "", "") }()
	t.Cleanup(func() {
		require.NoError(t, srv.Close())
		assert.ErrorIs(t, <-serveErr, http.ErrServerClosed)
	})
	return listener.Addr().String()
}

// certConfig returns a server configuration that gets cert from a callback, as the Console server does.
func certConfig(cert libtls.Certificate) *libtls.Config {
	return &libtls.Config{
		MinVersion: libtls.VersionTLS12,
		GetCertificate: func(*libtls.ClientHelloInfo) (*libtls.Certificate, error) {
			return &cert, nil
		},
	}
}

func get(t *testing.T, transport *http.Transport, addr string) (*http.Response, error) {
	t.Helper()
	t.Cleanup(transport.CloseIdleConnections)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, fmt.Sprintf("https://%s/", addr), http.NoBody)
	require.NoError(t, err)

	res, err := (&http.Client{Transport: transport}).Do(req)
	if res != nil {
		require.NoError(t, res.Body.Close())
	}
	return res, err
}

// The tlskex build default applies to both peers of these tests, because they share one process.
func TestApplyTLSPolicyHandshake(t *testing.T) {
	ecdsaCert, ecdsaRoots := newP384ServerCert(t)
	rsaCert, rsaRoots := newRSAServerCert(t)

	tests := []struct {
		name       string
		server     *libtls.Config
		rsa        bool
		validateFn func(t *testing.T, state libtls.ConnectionState, err error)
	}{
		{
			name:   "server uses the policy",
			server: ApplyTLSPolicy(&libtls.Config{}),
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, uint16(libtls.VersionTLS13), state.Version)
				assert.Equal(t, libtls.X25519MLKEM768, state.CurveID)
			},
		},
		{
			name:   "server allows only P-384",
			server: &libtls.Config{CurvePreferences: []libtls.CurveID{libtls.CurveP384}},
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, libtls.CurveP384, state.CurveID)
				assert.False(t, state.HelloRetryRequest)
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
			name:   "server allows only X25519",
			server: &libtls.Config{CurvePreferences: []libtls.CurveID{libtls.X25519}},
			validateFn: func(t *testing.T, _ libtls.ConnectionState, err error) {
				require.Error(t, err)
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
		{
			name:   "server has an RSA certificate on TLS 1.2",
			server: &libtls.Config{MaxVersion: libtls.VersionTLS12},
			rsa:    true,
			validateFn: func(t *testing.T, state libtls.ConnectionState, err error) {
				require.NoError(t, err)
				assert.Equal(t, libtls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384, state.CipherSuite)
			},
		},
		{
			name: "server allows only AES-128 on TLS 1.2",
			server: &libtls.Config{
				MaxVersion:   libtls.VersionTLS12,
				CipherSuites: []uint16{libtls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256},
			},
			validateFn: func(t *testing.T, _ libtls.ConnectionState, err error) {
				require.Error(t, err)
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cert, roots := ecdsaCert, ecdsaRoots
			if tc.rsa {
				cert, roots = rsaCert, rsaRoots
			}
			tc.server.Certificates = []libtls.Certificate{cert}
			client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})

			state, err := handshake(t, client, tc.server)
			tc.validateFn(t, state, err)
		})
	}
}

func TestTLSKexOverride(t *testing.T) {
	if !inChild(t, "tlskex=all") {
		return
	}

	cert, roots := newP384ServerCert(t)
	for _, group := range []libtls.CurveID{libtls.CurveP256, libtls.X25519} {
		client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})
		server := &libtls.Config{Certificates: []libtls.Certificate{cert}, CurvePreferences: []libtls.CurveID{group}}

		state, err := handshake(t, client, server)
		require.NoError(t, err)
		assert.Equal(t, group, state.CurveID)
	}
}

func TestApplyTLSPolicyToServer(t *testing.T) {
	cert, roots := newP384ServerCert(t)
	addr := startPolicyServer(t, certConfig(cert), nil)

	tests := []struct {
		name       string
		client     *libtls.Config
		http1Only  bool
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
			name:      "client offers only HTTP/1.1",
			client:    ApplyTLSPolicy(&libtls.Config{}),
			http1Only: true,
			validateFn: func(t *testing.T, res *http.Response, err error) {
				require.NoError(t, err)
				assert.Equal(t, 1, res.ProtoMajor)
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
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			tc.client.RootCAs = roots
			tc.client.ServerName = "localhost"

			res, err := get(t, &http.Transport{TLSClientConfig: tc.client, ForceAttemptHTTP2: !tc.http1Only}, addr)
			tc.validateFn(t, res, err)
		})
	}
}

func TestLegacyCipherSuites(t *testing.T) {
	SetLegacyCipherSuites(true)
	t.Cleanup(func() { SetLegacyCipherSuites(false) })

	cert, roots := newP384ServerCert(t)
	aes128 := []uint16{libtls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256}

	t.Run("client connects to a server that allows only AES-128 on TLS 1.2", func(t *testing.T) {
		client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})
		assert.Equal(t, uint16(libtls.VersionTLS12), client.MinVersion)
		assert.Empty(t, client.CipherSuites)

		server := &libtls.Config{
			Certificates: []libtls.Certificate{cert},
			MaxVersion:   libtls.VersionTLS12,
			CipherSuites: aes128,
		}
		state, err := handshake(t, client, server)
		require.NoError(t, err)
		assert.Equal(t, aes128[0], state.CipherSuite)
	})

	addr := startPolicyServer(t, certConfig(cert), nil)

	t.Run("listener accepts a client that allows only AES-128 on TLS 1.2", func(t *testing.T) {
		client := &libtls.Config{
			RootCAs:      roots,
			ServerName:   "localhost",
			MaxVersion:   libtls.VersionTLS12,
			CipherSuites: aes128,
		}
		res, err := get(t, &http.Transport{TLSClientConfig: client, ForceAttemptHTTP2: true}, addr)
		require.NoError(t, err)
		assert.Equal(t, 2, res.ProtoMajor)
		assert.Equal(t, aes128[0], res.TLS.CipherSuite)
	})

	t.Run("listener serves HTTP/2 on TLS 1.3", func(t *testing.T) {
		client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})
		res, err := get(t, &http.Transport{TLSClientConfig: client, ForceAttemptHTTP2: true}, addr)
		require.NoError(t, err)
		assert.Equal(t, 2, res.ProtoMajor)
		assert.Equal(t, uint16(libtls.VersionTLS13), res.TLS.Version)
	})

	t.Run("listener refuses TLS 1.1", func(t *testing.T) {
		client := &libtls.Config{RootCAs: roots, ServerName: "localhost", MinVersion: libtls.VersionTLS10, MaxVersion: libtls.VersionTLS11}
		_, err := get(t, &http.Transport{TLSClientConfig: client}, addr)
		require.Error(t, err)
	})
}

func TestApplyTLSPolicyToServerWithoutHTTP2(t *testing.T) {
	if !inChild(t, "http2server=0") {
		return
	}

	cert, roots := newP384ServerCert(t)
	addr := startPolicyServer(t, certConfig(cert), nil)
	client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})

	res, err := get(t, &http.Transport{TLSClientConfig: client, ForceAttemptHTTP2: true}, addr)
	require.NoError(t, err)
	assert.Equal(t, 1, res.ProtoMajor)
}

func TestApplyTLSPolicyToServerUsesLaterChanges(t *testing.T) {
	cert, roots := newP384ServerCert(t)
	addr := startPolicyServer(t, certConfig(cert), func(cfg *libtls.Config) {
		cfg.ClientAuth = libtls.RequireAnyClientCert
	})

	client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})
	_, err := get(t, &http.Transport{TLSClientConfig: client}, addr)
	require.ErrorContains(t, err, "certificate required")

	client = client.Clone()
	client.Certificates = []libtls.Certificate{cert}
	res, err := get(t, &http.Transport{TLSClientConfig: client}, addr)
	require.NoError(t, err)
	assert.Len(t, res.TLS.PeerCertificates, 1)
}

func TestApplyTLSPolicyToServerKeepsGetConfigForClient(t *testing.T) {
	cert, roots := newP384ServerCert(t)
	var calls atomic.Int32
	addr := startPolicyServer(t, &libtls.Config{
		GetConfigForClient: func(*libtls.ClientHelloInfo) (*libtls.Config, error) {
			calls.Add(1)
			return &libtls.Config{Certificates: []libtls.Certificate{cert}}, nil
		},
	}, nil)

	client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})
	_, err := get(t, &http.Transport{TLSClientConfig: client}, addr)
	require.NoError(t, err)
	assert.Equal(t, int32(1), calls.Load())

	aes128 := &libtls.Config{
		RootCAs:      roots,
		ServerName:   "localhost",
		MaxVersion:   libtls.VersionTLS12,
		CipherSuites: []uint16{libtls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256},
	}
	_, err = get(t, &http.Transport{TLSClientConfig: aes128}, addr)
	require.Error(t, err)
}

func TestWithPolicyHint(t *testing.T) {
	cert, roots := newP384ServerCert(t)
	client := ApplyTLSPolicy(&libtls.Config{RootCAs: roots, ServerName: "localhost"})
	server := &libtls.Config{Certificates: []libtls.Certificate{cert}, CurvePreferences: []libtls.CurveID{libtls.CurveP256}}

	_, refused := handshake(t, client, server)
	require.Error(t, refused)

	wrapped := fmt.Errorf("unable to dial: %w", refused)
	hinted := WithPolicyHint(wrapped)
	require.ErrorIs(t, hinted, refused)
	assert.Contains(t, hinted.Error(), "GODEBUG=tlskex=all")

	other := errors.New("connection refused")
	assert.Equal(t, other, WithPolicyHint(other))
	assert.NoError(t, WithPolicyHint(nil))
}

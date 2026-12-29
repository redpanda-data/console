// Copyright 2025 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0
package api

import (
	"crypto/rand"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"

	"github.com/redpanda-data/console/backend/pkg/config"
	"github.com/redpanda-data/console/backend/pkg/testutil"
)

func TestCreateHSTSHeaderMiddleware(t *testing.T) {
	for _, enabled := range []bool{true, false} {
		t.Run(fmt.Sprintf("%t", enabled), func(t *testing.T) {
			middleware := createHSTSHeaderMiddleware(enabled)
			ts := httptest.NewServer(middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Write([]byte("ok"))
			})))

			defer ts.Close()

			resp, err := ts.Client().Get(ts.URL)
			require.NoError(t, err)
			require.Equal(t, http.StatusOK, resp.StatusCode)

			val := resp.Header.Get("Strict-Transport-Security")
			if enabled {
				require.Equal(t, "max-age=31536000", val)
			} else {
				require.Equal(t, "", val)
			}
		})
	}
}

func TestCreateSecurityHeadersMiddleware(t *testing.T) {
	tests := []struct {
		name       string
		origins    []string
		wantPolicy string
	}{
		{
			name:       "only Console can frame itself by default",
			wantPolicy: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
		},
		{
			name:       "allowed origins can frame Console",
			origins:    []string{"https://portal.example.com", "http://localhost:3000"},
			wantPolicy: "base-uri 'self'; object-src 'none'; frame-ancestors 'self' https://portal.example.com http://localhost:3000",
		},
		{
			name:       "spaces around an origin are ignored",
			origins:    []string{"https://a.example.com", " https://b.example.com "},
			wantPolicy: "base-uri 'self'; object-src 'none'; frame-ancestors 'self' https://a.example.com https://b.example.com",
		},
		{
			name:       "origins with non-ASCII characters are skipped and the others still apply",
			origins:    []string{"https://münchen.example.com", "https://a.example.com\u200b", "https://b.example.com"},
			wantPolicy: "base-uri 'self'; object-src 'none'; frame-ancestors 'self' https://b.example.com",
		},
		{
			name: "origins the API would never match cannot frame Console",
			origins: []string{
				"",
				"*",
				"portal.example.com",
				"https://",
				"https://*.example.com",
				"https://portal.example.com/app",
				"https://user@portal.example.com",
				"ftp://portal.example.com",
				"https://a.example.com https:",
				"https://a.example.com; script-src *",
				"https://a.example.com;script-src",
			},
			wantPolicy: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			handler := createSecurityHeadersMiddleware(slog.New(slog.DiscardHandler), tc.origins)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				// Browsers apply the headers of a 304 to the page they already have.
				w.WriteHeader(http.StatusNotModified)
			}))
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", http.NoBody))

			require.Equal(t, http.StatusNotModified, rec.Code)
			require.Equal(t, tc.wantPolicy, rec.Header().Get("Content-Security-Policy"))
			require.Equal(t, "same-origin", rec.Header().Get("Referrer-Policy"))
			require.Equal(t, "nosniff", rec.Header().Get("X-Content-Type-Options"))
		})
	}
}

func TestFrameAncestorsCannotCallAPI(t *testing.T) {
	const (
		framingOrigin = "https://frame.example.com"
		allowedOrigin = "https://portal.example.com"
	)
	cfg := &config.Config{}
	cfg.SetDefaults()
	cfg.ServeFrontend = false
	cfg.MetricsNamespace = testutil.MetricNameForTest("frame_ancestors_" + rand.Text())
	cfg.Kafka.Brokers = []string{"localhost:9092"}
	cfg.REST.FrameAncestors = []string{" " + framingOrigin}
	cfg.REST.AllowedOrigins = []string{" " + allowedOrigin}

	api, err := New(cfg, WithLogger(slog.New(slog.DiscardHandler)), WithPrometheusRegistry(prometheus.NewRegistry()))
	require.NoError(t, err)
	router := api.routes()

	for origin, wantAllowOrigin := range map[string]string{framingOrigin: "", allowedOrigin: allowedOrigin} {
		t.Run(origin, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodOptions, "/api/cluster", http.NoBody)
			req.Header.Set("Origin", origin)
			req.Header.Set("Access-Control-Request-Method", http.MethodGet)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)

			require.Contains(t, rec.Header().Get("Content-Security-Policy"), origin)
			require.Equal(t, wantAllowOrigin, rec.Header().Get("Access-Control-Allow-Origin"))
		})
	}
}

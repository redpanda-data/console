// Copyright 2022 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

package api

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/cloudhut/common/rest"
	"github.com/go-chi/chi/v5"
)

// BasePathCtxKey is a helper to avoid allocations, idea taken from chi
var BasePathCtxKey = &struct{ name string }{"ConsoleURLPrefix"}

type basePathMiddleware struct {
	// basePath is the static base path that shall be applied.
	basePath string
	// useDynamicBasePathFromHeaders inherits the base-path from the X-Forwarded-Prefix header.
	useDynamicBasePathFromHeaders bool
	// If a base-path is set (either by the 'base-path' setting, or by the 'X-Forwarded-Prefix' header),
	// they will be removed from the request url. You probably want to leave this enabled, unless you
	// are using a proxy that can remove the prefix automatically (like Traefik's 'StripPrefix' option)
	stripPrefix bool
}

func newBasePathMiddleware(basePath string, useDynamicBasePathFromHeaders, stripPrefix bool) *basePathMiddleware {
	return &basePathMiddleware{
		basePath:                      basePath,
		useDynamicBasePathFromHeaders: useDynamicBasePathFromHeaders,
		stripPrefix:                   stripPrefix,
	}
}

// Wrap implements the middleware interface. It propagates the basePath that shall be used
// to the frontend by injecting it into the HTML as a variable. The frontend therefore knows
// the to be used basePath without sending an HTTP request.
// The basePath can be either a static configuration or dynamically set based on the
// request header 'X-Forwarded-Prefix'.
// Additionally, it may be in charge of stripping the prefix from any requests.
func (b *basePathMiddleware) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		prefix := b.basePath
		if b.useDynamicBasePathFromHeaders && r.Header.Get("X-Forwarded-Prefix") != "" {
			prefix = r.Header.Get("X-Forwarded-Prefix")
		}
		if prefix == "" {
			next.ServeHTTP(w, r)
			return
		}

		// ensure correct prefix slashes
		prefix = ensurePrefixFormat(prefix)

		// Store prefix in context so handle_frontend can use it to inject it into the html
		r = r.WithContext(context.WithValue(r.Context(), BasePathCtxKey, prefix))

		if !b.stripPrefix {
			next.ServeHTTP(w, r)
			return
		}

		// Strip prefix from the request url
		var path string
		rctx := chi.RouteContext(r.Context())
		switch {
		case rctx.RoutePath != "":
			path = rctx.RoutePath
		case r.URL.RawPath != "":
			path = r.URL.RawPath
		default:
			path = r.URL.Path
		}

		// route path
		if after, ok := strings.CutPrefix(path, prefix); ok {
			rctx.RoutePath = "/" + after
		}

		// URL.path
		if after, ok := strings.CutPrefix(r.URL.Path, prefix); ok {
			r.URL.Path = "/" + after
		}

		// URL.RawPath
		if after, ok := strings.CutPrefix(r.URL.RawPath, prefix); ok {
			r.URL.RawPath = "/" + after
		}

		// requestURI
		if after, ok := strings.CutPrefix(r.RequestURI, prefix); ok {
			r.RequestURI = "/" + after
		}
		next.ServeHTTP(w, r)
	})
}

// ensurePrefixFormat ensures that the given path starts and ends with a slash
func ensurePrefixFormat(path string) string {
	isRootPath := len(path) == 1 && path[0] == '/'
	if path == "" || isRootPath {
		return ""
	}

	// add leading slash
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}

	// add trailing slash
	if !strings.HasSuffix(path, "/") {
		path += "/"
	}

	return path
}

// Creates a middleware that adds the build timestamp as a header to each response.
// The frontend uses this object to detect if the backend server has been updated,
// and therefore knows when the Single Page Application should be reloaded as well.
func createSetVersionInfoHeader(builtAt string) func(next http.Handler) http.Handler {
	buildTimestamp := time.Now()
	// Try to parse given string from ldflags as a timestamp
	if timestampInt, err := strconv.Atoi(builtAt); err == nil {
		buildTimestamp = time.Unix(int64(timestampInt), 0)
	}

	return func(next http.Handler) http.Handler {
		fn := func(w http.ResponseWriter, r *http.Request) {
			w.Header().Add("app-build-timestamp", strconv.Itoa(int(buildTimestamp.Unix())))
			next.ServeHTTP(w, r)
		}
		return http.HandlerFunc(fn)
	}
}

// Create a middleware that sets HSTS headers when serving via TLS
func createHSTSHeaderMiddleware(tlsEnabled bool) func(next http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if tlsEnabled {
				w.Header().Set("Strict-Transport-Security", "max-age=31536000")
			}
			next.ServeHTTP(w, r)
		})
	}
}

func isNonASCII(r rune) bool { return r > unicode.MaxASCII }

// createSecurityHeadersMiddleware creates a middleware that stops other sites from showing Console in
// a frame, where a disguised click could change a cluster. Only the given origins may frame it.
func createSecurityHeadersMiddleware(logger *slog.Logger, origins []string) func(next http.Handler) http.Handler {
	frameAncestors := []string{"'self'"}
	for _, origin := range origins {
		// Lists set through environment variables keep the space after each comma.
		origin = strings.TrimSpace(origin)
		// The API matches origins exactly, so skip wildcards, paths and anything that could add directives.
		// One non-ASCII character would make browsers ignore the whole list and let every site frame Console.
		u, err := url.Parse(origin)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" ||
			strings.ContainsAny(u.Host, "*;,") || strings.ContainsFunc(u.Host, isNonASCII) ||
			!strings.EqualFold(origin, u.Scheme+"://"+u.Host) {
			logger.Warn("entry in server.frameAncestors or server.allowedOrigins is not a plain origin and cannot show Console in a frame", slog.String("origin", origin))
			continue
		}
		frameAncestors = append(frameAncestors, origin)
	}
	policy := "base-uri 'self'; object-src 'none'; frame-ancestors " + strings.Join(frameAncestors, " ")

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Security-Policy", policy)
			w.Header().Set("Referrer-Policy", "same-origin")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			next.ServeHTTP(w, r)
		})
	}
}

// forceLoopbackMiddleware blocks requests not coming from the loopback interface.
func forceLoopbackMiddleware(logger *slog.Logger) func(next http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			addr, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr)
			if !ok {
				logger.InfoContext(r.Context(), "request does not contain interface binding information")
				rest.HandleNotFound(logger).ServeHTTP(w, r)
				return
			}
			if !addr.IP.IsLoopback() {
				logger.InfoContext(r.Context(), "blocking request not directed to the loopback interface")
				rest.HandleNotFound(logger).ServeHTTP(w, r)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

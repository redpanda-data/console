// Copyright 2024 Redpanda Data, Inc.
//
// Use of this software is governed by the Business Source License
// included in the file licenses/BSL.md
//
// As of the Change Date specified in that file, in accordance with
// the Business Source License, use of this software will be governed
// by the Apache License, Version 2.0

// Package redpanda provides interfaces and implementations for interacting with
// Redpanda's Admin API. It includes a client factory interface, `ClientFactory`,
// which abstracts the creation and retrieval of Redpanda Admin API clients.
package redpanda

import (
	"context"
	"errors"
	"io"
	"net/http"
	"time"

	"buf.build/gen/go/redpandadata/core/connectrpc/go/redpanda/core/admin/v2/adminv2connect"
	"connectrpc.com/connect"
	"github.com/redpanda-data/common-go/rpadmin"
)

// ClientFactory defines the interface for creating and retrieving Redpanda API clients.
type ClientFactory interface {
	// GetRedpandaAPIClient retrieves a Redpanda admin API client based on the context.
	GetRedpandaAPIClient(ctx context.Context, opts ...ClientOption) (AdminAPIClient, error)
}

// ClientOption is a function that configures ClientOptions.
// It may return an error if the option is invalid.
type ClientOption func(*ClientOptions) error

// ClientOptions holds all configurable parameters for constructing an AdminAPIClient.
type ClientOptions struct {
	URLs []string
	// Timeout overrides the HTTP client timeout of the admin API client
	// (rpadmin defaults to 10s).
	Timeout time.Duration
	// MaxRetries overrides the number of attempts of the admin API client's
	// retrying HTTP client (rpadmin defaults to 3).
	MaxRetries int
}

// WithURLs lets the caller override the URLs that the client will use.
// It requires at least one URL; otherwise it returns an error immediately.
func WithURLs(urls ...string) ClientOption {
	return func(o *ClientOptions) error {
		if len(urls) == 0 {
			return errors.New("WithURLs: at least one URL must be provided")
		}
		o.URLs = urls
		return nil
	}
}

// WithClientTimeout lets the caller override the HTTP client timeout used for
// admin API requests. Used by console-enterprise for requests that are known
// to be slow, such as shadow link status aggregations on large clusters. It
// requires a positive duration; otherwise it returns an error immediately.
func WithClientTimeout(timeout time.Duration) ClientOption {
	return func(o *ClientOptions) error {
		if timeout <= 0 {
			return errors.New("WithClientTimeout: timeout must be greater than zero")
		}
		o.Timeout = timeout
		return nil
	}
}

// WithMaxRetries lets the caller override how many attempts the admin API
// client's retrying HTTP client makes for a request. Used by
// console-enterprise for expensive requests where retrying multiplies load on
// the cluster. It requires a positive value; otherwise it returns an error
// immediately.
func WithMaxRetries(retries int) ClientOption {
	return func(o *ClientOptions) error {
		if retries <= 0 {
			return errors.New("WithMaxRetries: retries must be greater than zero")
		}
		o.MaxRetries = retries
		return nil
	}
}

// AdminAPIClient defines an interface for the rpadmin.AdminAPI struct, so that
// we can return custom clients for other services that implement the same API
// differently.
type AdminAPIClient interface {
	// CreateUser creates a user with the given username and password using the
	// given mechanism (SCRAM-SHA-256, SCRAM-SHA-512).
	CreateUser(ctx context.Context, username, password, mechanism string) error

	// ListUsers returns the current users.
	ListUsers(ctx context.Context) ([]string, error)

	// UpdateUser updates a user with the given username and password using the
	// given mechanism (SCRAM-SHA-256, SCRAM-SHA-512). The api call will error out
	// if no default mechanism given.
	UpdateUser(ctx context.Context, username, password, mechanism string) error

	// DeleteUser deletes the given username, if it exists.
	DeleteUser(ctx context.Context, username string) error

	// DeployWasmTransform deploys a wasm transform to a cluster.
	DeployWasmTransform(ctx context.Context, t rpadmin.TransformMetadata, file io.Reader) error

	// ListWasmTransforms lists the transforms that are running on a cluster.
	ListWasmTransforms(ctx context.Context) ([]rpadmin.TransformMetadata, error)

	// DeleteWasmTransform deletes a wasm transform in a cluster.
	DeleteWasmTransform(ctx context.Context, name string) error

	// Brokers queries one of the client's hosts and returns the list of brokers.
	Brokers(ctx context.Context) ([]rpadmin.Broker, error)

	// GetPartitionStatus gets the cluster partition status.
	GetPartitionStatus(ctx context.Context) (rpadmin.PartitionBalancerStatus, error)

	// Role returns the specific role in Redpanda.
	Role(ctx context.Context, roleName string) (rpadmin.RoleDetailResponse, error)

	// Roles returns the roles in Redpanda, use 'prefix', 'principal', and
	// 'principalType' to filter the results. principalType must be set along with
	// principal. It has no effect on its own.
	Roles(ctx context.Context, prefix, principal, principalType string) (rpadmin.RolesResponse, error)

	// CreateRole creates a Role in Redpanda with the given name.
	CreateRole(ctx context.Context, name string) (rpadmin.CreateRole, error)

	// RoleMembers returns the list of RoleMembers of a given role.
	RoleMembers(ctx context.Context, roleName string) (rpadmin.RoleMemberResponse, error)

	// UpdateRoleMembership updates the role membership for 'roleName' adding and
	// removing the passed members.
	UpdateRoleMembership(ctx context.Context, roleName string, add, remove []rpadmin.RoleMember, createRole bool) (rpadmin.PatchRoleResponse, error)

	// DeleteRole deletes a Role in Redpanda with the given name. If deleteACL is
	// true, Redpanda will delete ACLs bound to the role.
	DeleteRole(ctx context.Context, name string, deleteACL bool) error

	// MountTopics mounts topics according to the provided configuration.
	MountTopics(ctx context.Context, config rpadmin.MountConfiguration) (rpadmin.MigrationInfo, error)

	// UnmountTopics unmounts the provided list of topics.
	UnmountTopics(ctx context.Context, config rpadmin.UnmountConfiguration) (rpadmin.MigrationInfo, error)

	// ListMountableTopics retrieves a list of topics that can be mounted from cloud storage
	ListMountableTopics(ctx context.Context) (rpadmin.ListMountableTopicsResponse, error)

	// ListMigrations returns a list of all migrations in the cluster.
	ListMigrations(ctx context.Context) ([]rpadmin.MigrationState, error)

	// GetMigration gets a migration by its ID.
	GetMigration(ctx context.Context, id int) (rpadmin.MigrationState, error)

	// DeleteMigration deletes a migration by its ID.
	DeleteMigration(ctx context.Context, id int) error

	// ExecuteMigration executes a specific action on a migration identified by its ID.
	// We set all migrations to auto_advance = true so there's generally no reason to call this.
	ExecuteMigration(ctx context.Context, id int, action rpadmin.MigrationAction) error

	// GetHealthOverview gets the cluster health overview.
	GetHealthOverview(ctx context.Context) (rpadmin.ClusterHealthOverview, error)

	// BrokerIDToURL resolves the URL of the broker with the given ID.
	BrokerIDToURL(ctx context.Context, brokerID int) (string, error)

	// GetLicenseInfo gets the license info.
	GetLicenseInfo(ctx context.Context) (rpadmin.License, error)

	// SetLicense sets the base 64 encoding of the license.
	SetLicense(ctx context.Context, license io.Reader) error

	// GetEnterpriseFeatures reports enterprise features in use as well as the license status.
	GetEnterpriseFeatures(ctx context.Context) (rpadmin.EnterpriseFeaturesResponse, error)

	// CreateDebugBundle starts the debug bundle process. This should be called using
	// the host client to issue a request against a specific broker node. jobID is
	// the user-specified job UUID.
	CreateDebugBundle(ctx context.Context, jobID string, opts ...rpadmin.DebugBundleOption) (rpadmin.DebugBundleStartResponse, error)

	// GetDebugBundleStatus gets the current debug bundle process status on the
	// specified broker node. This should be called using the host client to issue a
	// request against a specific broker node.
	GetDebugBundleStatus(ctx context.Context) (rpadmin.DebugBundleStatus, error)

	// CancelDebugBundleProcess cancels the specific debug bundle process that's
	// running. This should be called using the host client to issue a request against a
	// specific broker node.
	CancelDebugBundleProcess(ctx context.Context, jobID string) error

	// DeleteDebugBundleFile deletes the specific debug bundle file on the specified
	// broker node. This should be called using the host client to issue a request
	// against a specific broker node.
	DeleteDebugBundleFile(ctx context.Context, filename string) error

	// DownloadDebugBundleFile gets the specific debug bundle file on the specified
	// broker node. The caller must call close on the response returned as it does
	// not yet have its body read.
	DownloadDebugBundleFile(ctx context.Context, filename string) (*http.Response, error)

	// ShadowLinkService returns a client for the ShadowLinkService of the Admin API V2.
	// This provides access to shadow link operations:
	//   - CreateShadowLink: Creates a new shadow link
	//   - DeleteShadowLink: Deletes an existing shadow link
	//   - GetShadowLink: Retrieves details of a specific shadow link
	//   - ListShadowLinks: Lists all shadow links
	//   - UpdateShadowLink: Updates an existing shadow link
	//   - FailOver: Fails over a shadow link or single shadow topic
	ShadowLinkService(opts ...connect.ClientOption) adminv2connect.ShadowLinkServiceClient

	// ClusterFenceService returns a client for the ClusterFenceService of the Admin API V2.
	ClusterFenceService(opts ...connect.ClientOption) adminv2connect.ClusterFenceServiceClient

	// ClusterService returns a client for listing kafka connections
	ClusterService(opts ...connect.ClientOption) adminv2connect.ClusterServiceClient

	// SecurityService returns a client for the SecurityService of the Admin API V2.
	SecurityService(opts ...connect.ClientOption) adminv2connect.SecurityServiceClient

	// SingleKeyConfig returns the value for a Redpanda Cluster config property
	SingleKeyConfig(ctx context.Context, key string) (rpadmin.Config, error)

	IcebergService(opts ...connect.ClientOption) adminv2connect.IcebergServiceClient

	// FeaturesService returns a client for the FeaturesService of the Admin API V2.
	FeaturesService(opts ...connect.ClientOption) adminv2connect.FeaturesServiceClient
}

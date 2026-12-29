// Copyright 2026 Redpanda Data, Inc.

import { create } from '@bufbuild/protobuf';
import { createRouterTransport } from '@connectrpc/connect';
import { ListSecretsResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { listSecrets } from 'protogen/redpanda/api/console/v1alpha1/secret-SecretService_connectquery';
import { SecretSchema } from 'protogen/redpanda/api/dataplane/v1/secret_pb';
import { ListTopicsResponse_TopicSchema, ListTopicsResponseSchema } from 'protogen/redpanda/api/dataplane/v1/topic_pb';
import { listTopics } from 'protogen/redpanda/api/dataplane/v1/topic-TopicService_connectquery';
import { ListUsersResponse_UserSchema, ListUsersResponseSchema } from 'protogen/redpanda/api/dataplane/v1/user_pb';
import { listUsers } from 'protogen/redpanda/api/dataplane/v1/user-UserService_connectquery';

export type ClusterNames = { secrets?: string[]; topics?: string[]; users?: string[] };

export function serveCluster({ secrets = [], topics = [], users = [] }: ClusterNames = {}) {
  return createRouterTransport(({ rpc }) => {
    rpc(listSecrets, () =>
      create(ListSecretsResponseSchema, { response: { secrets: secrets.map((id) => create(SecretSchema, { id })) } })
    );
    rpc(listTopics, () =>
      create(ListTopicsResponseSchema, {
        topics: topics.map((name) => create(ListTopicsResponse_TopicSchema, { name })),
      })
    );
    rpc(listUsers, () =>
      create(ListUsersResponseSchema, { users: users.map((name) => create(ListUsersResponse_UserSchema, { name })) })
    );
  });
}

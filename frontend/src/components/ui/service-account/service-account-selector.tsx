/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

'use client';

import {
  RoleBinding_ScopeResourceType,
  RoleBinding_ScopeSchema,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/iam/v1/role_binding_pb';
import {
  CreateServiceAccountRequestSchema,
  ServiceAccountCreate_RoleBindingSchema,
  ServiceAccountCreateSchema,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/iam/v1/service_account_pb';
import { create } from '@bufbuild/protobuf';
import type { ConnectError } from '@connectrpc/connect';
import { TransportProvider } from '@connectrpc/connect-query';
import { config } from 'config';
import { useControlplaneTransport } from 'hooks/use-controlplane-transport';
import { CreateSecretRequestSchema as CreateSecretRequestSchemaConsole } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { CreateSecretRequestSchema, Scope } from 'protogen/redpanda/api/dataplane/v1/secret_pb';
import { forwardRef, useEffect, useImperativeHandle } from 'react';
import { useCreateServiceAccountMutation } from 'react-query/api/controlplane/service-account';
import { generateServiceAccountSecretId } from 'utils/secret.utils';
import { formatToastErrorMessageGRPC, showToast } from 'utils/toast.utils';
import { base64ToUInt8Array, encodeBase64 } from 'utils/utils';

type ServiceAccountSelectorProps = {
  serviceAccountName: string;
  // biome-ignore lint/suspicious/noExplicitAny: Using any to accept the mutation function from parent
  createSecret: (request: any) => Promise<any>;
  onPendingChange?: (isPending: boolean) => void;
  resourceType?: string;
  secretScopes?: Scope[];
};

export type ServiceAccountSelectorRef = {
  createServiceAccount: (resourceName: string) => Promise<{ secretName: string; serviceAccountId: string } | null>;
  isPending: boolean;
};

const ServiceAccountSelectorComponent = forwardRef<ServiceAccountSelectorRef, ServiceAccountSelectorProps>(
  (
    {
      serviceAccountName,
      createSecret,
      onPendingChange,
      resourceType = 'resource',
      secretScopes = [Scope.REDPANDA_CONNECT],
    },
    ref
  ) => {
    const { mutateAsync: createServiceAccountMutation, isPending } = useCreateServiceAccountMutation({
      skipInvalidation: true,
    });

    useEffect(() => {
      onPendingChange?.(isPending);
    }, [isPending, onPendingChange]);

    const createServiceAccount = async (
      resourceName: string
    ) => {
      try {
        const request = create(CreateServiceAccountRequestSchema, {
          serviceAccount: create(ServiceAccountCreateSchema, {
            name: serviceAccountName,
            description: `Service account for ${resourceType}: ${resourceName}`,
            roleBindings: [
              create(ServiceAccountCreate_RoleBindingSchema, {
                scope: create(RoleBinding_ScopeSchema, {
                  resourceType: config.isServerless
                    ? RoleBinding_ScopeResourceType.SERVERLESS_CLUSTER
                    : RoleBinding_ScopeResourceType.CLUSTER,
                  resourceId: config.clusterId,
                }),
                roleName: 'Writer',
              }),
            ],
          }),
        });

        const response = await createServiceAccountMutation(request);

        if (!response?.serviceAccount?.id) {
          throw new Error('Service account creation failed - no ID returned');
        }

        const serviceAccountId = response.serviceAccount.id;
        const credentials = response.serviceAccount.auth0ClientCredentials;

        if (credentials?.clientId && credentials?.clientSecret) {
          const secretName = generateServiceAccountSecretId(serviceAccountId);

          const credentialsJson = JSON.stringify({
            client_id: credentials.clientId,
            client_secret: credentials.clientSecret,
          });

          await createSecret(
            create(CreateSecretRequestSchemaConsole, {
              request: create(CreateSecretRequestSchema, {
                id: secretName,
                secretData: base64ToUInt8Array(encodeBase64(credentialsJson)),
                scopes: secretScopes,
                labels: {
                  service_account_id: serviceAccountId,
                },
              }),
            })
          );

          return { secretName, serviceAccountId };
        }

        throw new Error('Service account credentials not provided');
      } catch (error) {
        showToast({ status: 'error', title: formatToastErrorMessageGRPC({
            error: error as ConnectError,
            action: 'create',
            entity: 'service account',
          }) });
        return null;
      }
    };

    useImperativeHandle(ref, () => ({
      createServiceAccount,
      isPending,
    }));

    return null;
  }
);

ServiceAccountSelectorComponent.displayName = 'ServiceAccountSelectorComponent';

export const ServiceAccountSelector = forwardRef<ServiceAccountSelectorRef, ServiceAccountSelectorProps>(
  (props, ref) => {
    const controlplaneTransport = useControlplaneTransport();

    return (
      <TransportProvider transport={controlplaneTransport}>
        <ServiceAccountSelectorComponent ref={ref} {...props} />
      </TransportProvider>
    );
  }
);

ServiceAccountSelector.displayName = 'ServiceAccountSelector';

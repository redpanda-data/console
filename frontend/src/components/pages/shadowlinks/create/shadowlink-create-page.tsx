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

import { create } from '@bufbuild/protobuf';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from '@tanstack/react-router';
import { FenceGuardedButton } from 'components/cluster-fence/fence-guarded-controls';
import { Button } from 'components/redpanda-ui/components/button';
import { Form } from 'components/redpanda-ui/components/form';
import { defineStepper } from 'components/redpanda-ui/components/stepper';
import {
  ACLFilterSchema,
  ConsumerOffsetSyncOptionsSchema,
  CreateShadowLinkRequestSchema,
  NameFilterSchema,
  RoleSyncOptionsSchema,
  SecuritySettingsSyncOptionsSchema,
  ShadowLinkConfigurationsSchema,
  ShadowLinkSchema,
  TopicMetadataSyncOptionsSchema,
} from 'protogen/redpanda/core/admin/v2/shadow_link_pb';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { uiState } from 'state/ui-state';
import { closeToast, showToast } from 'utils/toast.utils';

import { ConfigurationStep } from './configuration/configuration-step';
import { ConnectionStep } from './connection/connection-step';
import { FormSchema, type FormValues, initialValues } from './model';
import { buildSchemaRegistrySyncOptions } from './schema-registry-request';
import { isEmbedded } from '../../../../config';
import {
  ACLOperation,
  ACLPattern,
  ACLPermissionType,
  ACLResource,
} from '../../../../protogen/redpanda/core/common/v1/acl_pb';
import { useCreateShadowLinkMutation } from '../../../../react-query/api/shadowlink';
import { getBasePath } from '../../../../utils/env';
import { allNameFilter, buildClientOptions } from '../edit/shadowlink-edit-utils';

const { Stepper } = defineStepper(
  {
    id: 'shadow-connection',
    title: 'Connection',
  },
  {
    id: 'shadow-configuration',
    title: 'Configuration',
  }
);

export const updatePageTitle = () => {
  uiState.pageTitle = 'Create shadow link';
  uiState.pageBreadcrumbs = [
    { title: 'Shadow Links', linkTo: '/shadowlinks' },
    { title: 'Create', linkTo: '/shadowlinks/create' },
  ];
};

const ALL_ACLS_FILTER = [
  create(ACLFilterSchema, {
    resourceFilter: {
      resourceType: ACLResource.ACL_RESOURCE_ANY,
      patternType: ACLPattern.ACL_PATTERN_ANY,
      name: '',
    },
    accessFilter: {
      principal: '',
      operation: ACLOperation.ACL_OPERATION_ANY,
      permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ANY,
      host: '',
    },
  }),
];

const buildSecuritySyncOptions = (values: FormValues) =>
  create(SecuritySettingsSyncOptionsSchema, {
    aclFilters:
      values.aclsMode === 'all'
        ? ALL_ACLS_FILTER
        : values.aclFilters?.map((acl) =>
            create(ACLFilterSchema, {
              resourceFilter: {
                resourceType: acl.resourceType,
                patternType: acl.resourcePattern,
                name: acl.resourceName || '',
              },
              accessFilter: {
                principal: acl.principal || '',
                operation: acl.operation,
                permissionType: acl.permissionType,
                host: acl.host || '',
              },
            })
          ),
  });

const buildCreateShadowLinkRequest = (values: FormValues, { roleSyncSupported }: { roleSyncSupported: boolean }) => {
  const clientOptions = buildClientOptions(values);

  const topicMetadataSyncOptions = create(TopicMetadataSyncOptionsSchema, {
    autoCreateShadowTopicFilters:
      values.topicsMode === 'all'
        ? allNameFilter
        : values.topics.map((topic) =>
            create(NameFilterSchema, {
              patternType: topic.patternType,
              filterType: topic.filterType,
              name: topic.name,
            })
          ),
    syncedShadowTopicProperties: values.topicProperties || [],
  });

  const consumerOffsetSyncOptions = create(ConsumerOffsetSyncOptionsSchema, {
    groupFilters:
      values.consumersMode === 'all'
        ? allNameFilter
        : values.consumers.map((consumer) =>
            create(NameFilterSchema, {
              patternType: consumer.patternType,
              filterType: consumer.filterType,
              name: consumer.name,
            })
          ),
  });

  // WARNING: Do not send role-sync options to older clusters; an include-all role filter would be unsupported.
  const roleSyncOptions = roleSyncSupported
    ? create(RoleSyncOptionsSchema, {
        roleNameFilters:
          values.rolesMode === 'all'
            ? allNameFilter
            : values.roles.map((role) =>
                create(NameFilterSchema, {
                  patternType: role.patternType,
                  filterType: role.filterType,
                  name: role.name,
                })
              ),
      })
    : undefined;

  const securitySyncOptions = buildSecuritySyncOptions(values);

  const schemaRegistrySyncOptions = buildSchemaRegistrySyncOptions(values);

  const configurations = create(ShadowLinkConfigurationsSchema, {
    clientOptions,
    topicMetadataSyncOptions,
    consumerOffsetSyncOptions,
    roleSyncOptions,
    securitySyncOptions,
    schemaRegistrySyncOptions,
  });

  const shadowLink = create(ShadowLinkSchema, {
    name: values.name,
    configurations,
  });

  return create(CreateShadowLinkRequestSchema, {
    shadowLink,
  });
};

const CREATE_FAILED_TOAST_ID = 'shadowlink-create-failed';

export const ShadowLinkCreatePage = () => {
  const navigate = useNavigate();

  useEffect(() => {
    if (isEmbedded()) {
      window.location.href = `${getBasePath()}/shadowlinks/create`;
    }
  }, []);

  const roleSyncSupported = useSupportedFeaturesStore((s) => s.shadowLinkRoleSync);

  const { mutateAsync: createShadowLink, isPending: isCreating } = useCreateShadowLinkMutation({
    onSuccess: () => {
      closeToast(CREATE_FAILED_TOAST_ID);
      showToast({ status: 'success', title: 'Shadow link created' });
      // WARNING: Handle navigation failures here so they are not reported as a failed create.
      navigate({ to: '/shadowlinks' }).catch((error: unknown) => {
        showToast({ status: 'error', title: 'Failed to navigate', description: String(error) });
      });
    },
    onError: (error) => {
      showToast({
        id: CREATE_FAILED_TOAST_ID,
        status: 'error',
        title: 'Shadow link create failed',
        description: error.message,
      });
    },
  });

  const onSubmit = async (values: FormValues) => {
    const request = buildCreateShadowLinkRequest(values, { roleSyncSupported });
    // WARNING: Settle here so the rejection stays inside the submit handler; onError reports it.
    await createShadowLink(request).then(
      () => true,
      () => false
    );
  };

  const form = useForm<FormValues>({
    resolver: zodResolver(FormSchema),
    defaultValues: initialValues,
    mode: 'onChange',
  });

  useEffect(() => {
    updatePageTitle();
  }, []);

  const next = async (methods: { next: () => void }) => {
    const valid = await form.trigger(['name', 'bootstrapServers', 'mtls', 'scramCredentials']);

    if (valid) {
      methods.next();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="text-body text-muted-foreground" data-testid="shadowLink-create-page-description">
        Shadowing copies data at the byte level, ensuring shadow topics contain identical copies of source topics with
        preserved offsets and timestamps. Select the replicated content for this shadow link.
      </div>

      <Stepper.Provider variant="horizontal">
        {({ methods }) => (
          <div className="flex flex-col gap-4">
            <div className="xl:w-1/3">
              <Stepper.Navigation>
                <Stepper.Step of="shadow-connection" title={<Stepper.Title>Connection</Stepper.Title>} />
                <Stepper.Step of="shadow-configuration" title={<Stepper.Title>Configuration</Stepper.Title>} />
              </Stepper.Navigation>
            </div>

            <div className="xl:w-2/3">
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)}>
                  {methods.current.id === 'shadow-connection' && (
                    <Stepper.Panel>
                      <ConnectionStep />
                    </Stepper.Panel>
                  )}

                  {methods.current.id === 'shadow-configuration' && (
                    <Stepper.Panel>
                      <ConfigurationStep />
                    </Stepper.Panel>
                  )}
                </form>
              </Form>
            </div>

            <div className="w-1/2">
              <Stepper.Controls className="flex justify-start">
                {methods.isLast ? (
                  <FenceGuardedButton
                    action="createShadowLink"
                    disabled={isCreating}
                    onClick={form.handleSubmit(onSubmit)}
                  >
                    Create shadow link
                  </FenceGuardedButton>
                ) : (
                  <Button onClick={() => next(methods)} type="button">
                    Next
                  </Button>
                )}

                {methods.isFirst ? (
                  <Button onClick={() => navigate({ to: '/shadowlinks' })} type="button" variant="ghost">
                    Cancel
                  </Button>
                ) : (
                  <Button
                    onClick={() => {
                      methods.prev();
                    }}
                    type="button"
                    variant="ghost"
                  >
                    Back
                  </Button>
                )}
              </Stepper.Controls>
            </div>
          </div>
        )}
      </Stepper.Provider>
    </div>
  );
};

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

import { Code } from '@connectrpc/connect';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Button } from 'components/redpanda-ui/components/button';
import { Form } from 'components/redpanda-ui/components/form';
import { Tabs, TabsContent, TabsList, TabsTrigger } from 'components/redpanda-ui/components/tabs';
import { useEffect, useState } from 'react';
import { type FieldErrors, useForm } from 'react-hook-form';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { uiState } from 'state/ui-state';
import { closeToast, showToast } from 'utils/toast.utils';

import { ShadowingTab } from './shadowing-tab';
import { SourceTab } from './source-tab';
import { TopicConfigTab } from './topic-config-tab';
import { useEditShadowLink } from '../../../../react-query/api/shadowlink';
import { FormSchema, FormSchemaWithoutSchemaRegistryRules, type FormValues } from '../create/model';
import { ShadowLinkLoadErrorState } from '../list/shadowlink-empty-state';

/**
 * Map form field to its corresponding tab
 */
const getTabForField = (fieldName: string): string => {
  const fieldToTabMap: Record<string, string> = {
    // Source tab fields
    name: 'source',
    bootstrapServers: 'source',
    authMethod: 'source',
    scramCredentials: 'source',
    plainCredentials: 'source',
    advanceClientOptions: 'source',
    useTls: 'source',
    mtls: 'source',
    mtlsMode: 'source',
    // Shadowing tab fields
    topicsMode: 'shadowing',
    topics: 'shadowing',
    rolesMode: 'shadowing',
    roles: 'shadowing',
    consumersMode: 'shadowing',
    consumers: 'shadowing',
    aclsMode: 'shadowing',
    aclFilters: 'shadowing',
    enableSchemaRegistrySync: 'shadowing',
    schemaRegistry: 'shadowing',
    // Topic config tab fields
    topicProperties: 'topic-config',
    excludeDefault: 'topic-config',
  };

  return fieldToTabMap[fieldName] || 'source';
};

/**
 * Display names for tabs used in error messages
 */
const tabDisplayNames: Record<string, string> = {
  source: 'Source',
  shadowing: 'Shadowing',
  'topic-config': 'Topic config',
  all: 'All',
};

type EditShadowLink = ReturnType<typeof useEditShadowLink>;

const useEditShadowLinkPageTitle = (name: string) => {
  useEffect(() => {
    uiState.pageTitle = `Edit Shadow Link: ${name}`;
    uiState.pageBreadcrumbs = [
      { title: 'Shadow Links', linkTo: '/shadowlinks' },
      { title: name, linkTo: `/shadowlinks/${name}` },
      { title: 'Edit', linkTo: `/shadowlinks/${name}/edit` },
    ];
  }, [name]);
};

/** Toasts the update outcome, and returns to the details page once it succeeds. */
const useShadowLinkUpdateFeedback = (
  name: string,
  dataplaneUpdate: EditShadowLink['dataplaneUpdate'],
  controlplaneUpdate: EditShadowLink['controlplaneUpdate']
) => {
  const navigate = useNavigate();
  const updateFailedToastId = `shadowlink-update-failed-${name}`;

  // Set up mutation callbacks
  useEffect(() => {
    const unsubscribeDataplane = dataplaneUpdate.reset;
    const unsubscribeControlplane = controlplaneUpdate.reset;

    return () => {
      unsubscribeDataplane?.();
      unsubscribeControlplane?.();
    };
  }, [dataplaneUpdate.reset, controlplaneUpdate.reset]);

  // Handle success/error for mutations
  useEffect(() => {
    if (dataplaneUpdate.isSuccess || controlplaneUpdate.isSuccess) {
      closeToast(updateFailedToastId);
      showToast({ status: 'success', title: 'Shadow link updated' });
      navigate({ to: `/shadowlinks/${name}` }).catch((error: unknown) => {
        showToast({ status: 'error', title: 'Failed to navigate', description: String(error) });
      });
    }
  }, [dataplaneUpdate.isSuccess, controlplaneUpdate.isSuccess, navigate, name, updateFailedToastId]);

  useEffect(() => {
    const error = dataplaneUpdate.error || controlplaneUpdate.error;
    if (error) {
      showToast({
        id: updateFailedToastId,
        status: 'error',
        title: 'Shadow link update failed',
        description: error.message,
      });
    }
  }, [dataplaneUpdate.error, controlplaneUpdate.error, updateFailedToastId]);
};

const VALIDATION_ERRORS_TOAST_ID = 'shadowlink-validation-errors';

/**
 * Handle validation errors on form submit
 * Navigate to the tab containing the first error
 */
const reportValidationErrors = (errors: FieldErrors<FormValues>, showTab: (tab: string) => void) => {
  // Find the first field with an error
  const firstErrorField = Object.keys(errors)[0];

  if (firstErrorField) {
    // Get the tab that contains this field
    const errorTab = getTabForField(firstErrorField);

    // Navigate to that tab
    showTab(errorTab);

    // Get error count
    const errorCount = Object.keys(errors).length;

    // Format tab name for display
    const tabName = tabDisplayNames[errorTab] || errorTab;

    // Show toast notification with tab information; the id updates it on each submit instead of stacking
    showToast({
      id: VALIDATION_ERRORS_TOAST_ID,
      status: 'error',
      title: `Found ${errorCount} validation ${errorCount === 1 ? 'error' : 'errors'}`,
      description: `Navigated to ${tabName} tab`,
    });
  }
};

// Load errors (e.g. a timeout while Redpanda aggregates shadow link status
// on a large cluster) are not the same as a missing shadow link.
const ShadowLinkEditUnavailable = ({ error }: { error: EditShadowLink['error'] }) => {
  const navigate = useNavigate();

  if (error && error.code !== Code.NotFound) {
    return <ShadowLinkLoadErrorState errorMessage={error.message} />;
  }

  return (
    <div className="flex flex-col items-center justify-center gap-4 p-8">
      <div className="text-body-lg">Shadow link not found</div>
      <Button onClick={() => navigate({ to: '/shadowlinks' })} variant="outline">
        Back to Shadow Links
      </Button>
    </div>
  );
};

type ShadowLinkEditFormProps = {
  name: string;
  formValues: EditShadowLink['formValues'];
  isUpdating: boolean;
  updateShadowLink: EditShadowLink['updateShadowLink'];
};

const ShadowLinkEditForm = ({ name, formValues, isUpdating, updateShadowLink }: ShadowLinkEditFormProps) => {
  const navigate = useNavigate();

  // Track current active tab
  const [currentTab, setCurrentTab] = useState<string>('source');

  // While the SR feature gate is closed, the redesigned Schema Registry
  // section isn't rendered, so its rules must not run: an api-mode link
  // hydrates a basic-auth password that is never returned and has no input
  // to re-enter it, which would otherwise block saving every other field.
  const srGateOpen = useSupportedFeaturesStore((s) => s.shadowLinkSchemaRegistrySync);

  // Initialize form with values that automatically update when shadowLink data changes
  const form = useForm<FormValues>({
    resolver: zodResolver(srGateOpen ? FormSchema : FormSchemaWithoutSchemaRegistryRules),
    values: formValues,
    mode: 'onChange',
  });

  const onSubmit = async (values: FormValues) => {
    closeToast(VALIDATION_ERRORS_TOAST_ID);
    await updateShadowLink(values);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="text-body text-muted-foreground" data-testid="shadowLink-edit-page-description">
        Update shadow link configuration for disaster recovery replication.
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit, (errors) => reportValidationErrors(errors, setCurrentTab))}>
          <Tabs onValueChange={setCurrentTab} value={currentTab}>
            <TabsList>
              <TabsTrigger data-testid="tab-all" value="all">
                All
              </TabsTrigger>
              <TabsTrigger data-testid="tab-source" value="source">
                Source
              </TabsTrigger>
              <TabsTrigger data-testid="tab-shadowing" value="shadowing">
                Shadowing
              </TabsTrigger>
              <TabsTrigger data-testid="tab-topic-config" value="topic-config">
                Topic properties shadowed
              </TabsTrigger>
            </TabsList>

            <TabsContent value="all">
              <div className="space-y-4">
                <SourceTab />
                <ShadowingTab schemaRegistryOriginalMode={formValues?.schemaRegistry.mode} />
                <TopicConfigTab />
              </div>
            </TabsContent>

            <TabsContent value="source">
              <SourceTab />
            </TabsContent>

            <TabsContent value="shadowing">
              <ShadowingTab schemaRegistryOriginalMode={formValues?.schemaRegistry.mode} />
            </TabsContent>

            <TabsContent value="topic-config">
              <TopicConfigTab />
            </TabsContent>
          </Tabs>

          <div className="mt-6 flex gap-2">
            <Button disabled={isUpdating} type="submit">
              Save
            </Button>
            <Button onClick={() => navigate({ to: `/shadowlinks/${name}` })} type="button" variant="ghost">
              Cancel
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
};

export const ShadowLinkEditPage = () => {
  const { name } = useParams({ from: '/shadowlinks/$name/edit' });

  if (!name) {
    throw new Error('Shadow link name is required');
  }

  // Use the unified edit hook that handles embedded/dataplane logic
  const { formValues, isLoading, error, isUpdating, hasData, updateShadowLink, dataplaneUpdate, controlplaneUpdate } =
    useEditShadowLink(name);

  useShadowLinkUpdateFeedback(name, dataplaneUpdate, controlplaneUpdate);
  useEditShadowLinkPageTitle(name);

  if (!(isLoading || hasData)) {
    return <ShadowLinkEditUnavailable error={error} />;
  }

  return (
    <ShadowLinkEditForm
      formValues={formValues}
      isUpdating={isUpdating}
      name={name}
      updateShadowLink={updateShadowLink}
    />
  );
};

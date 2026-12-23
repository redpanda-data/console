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
import { beforeEach, describe, expect, type Mock, rs, test } from '@rstest/core';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ShadowLink, ShadowLinkSchema } from 'protogen/redpanda/api/dataplane/v1/shadowlink_pb';
import {
  ACLFilterSchema,
  AuthenticationConfigurationSchema,
  FilterType,
  NameFilterSchema,
  PatternType,
  SchemaRegistrySyncOptionsSchema,
  ScramConfigSchema,
  ScramMechanism,
  SecuritySettingsSyncOptionsSchema,
  ShadowLinkConfigurationsSchema,
  ShadowLinkState,
  TopicMetadataSyncOptionsSchema,
} from 'protogen/redpanda/core/admin/v2/shadow_link_pb';
import { ACLOperation, ACLPattern, ACLPermissionType, ACLResource } from 'protogen/redpanda/core/common/v1/acl_pb';

import { ShadowLinkEditPage } from './shadowlink-edit-page';

// Mock the hooks
rs.mock('react-query/api/shadowlink', () => ({
  useEditShadowLink: rs.fn(),
}));

// Mock ui-state
rs.mock('state/ui-state', () => ({
  uiState: {
    pageTitle: '',
    pageBreadcrumbs: [],
  },
}));

// Mock config
rs.mock('config', () => {
  const actual = rs.requireActual<typeof import('config')>('config');
  return {
    ...actual,
    config: {
      jwt: 'test-jwt-token',
    },
    isFeatureFlagEnabled: rs.fn(() => false),
  };
});

const SHADOW_LINK_NAME = 'test-shadow-link';

// Set by a test to keep a successful save from loading the details route.
let stubNavigate: ReturnType<typeof rs.fn> | undefined;

rs.mock('@tanstack/react-router', () => {
  const actual = rs.requireActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
  return {
    ...actual,
    useParams: () => ({ name: SHADOW_LINK_NAME }),
    useNavigate: () => {
      const navigate = actual.useNavigate();
      return stubNavigate ?? navigate;
    },
  };
});

import { toast } from 'components/redpanda-ui/components/toast/manager';
import { useEditShadowLink } from 'react-query/api/shadowlink';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { aToast, spyOnToasts } from 'test-toasts';
import { renderWithFileRoutes } from 'test-utils';

import { buildDefaultFormValues } from '../mappers/dataplane';
import {
  type Action,
  addACLFilter,
  addBootstrapServer,
  addConsumerFilter,
  addTopicFilter,
  addTopicFilterWithPattern,
  enableMTLS,
  enableSchemaRegistrySync,
  enableTLS,
  setSchemaRegistrySyncGateSupported,
  toggleExcludeDefault,
  updateAdvancedOption,
  updateMetadataMaxAge,
  uploadCACertificate,
  uploadClientCertificates,
} from '../shadowlink-test-helpers';

/**
 * Create a mock shadow link with minimal configuration
 */
const createMockShadowLink = (): ShadowLink =>
  create(ShadowLinkSchema, {
    name: 'test-shadow-link',
    uid: 'test-uid-123',
    state: ShadowLinkState.ACTIVE,
    configurations: create(ShadowLinkConfigurationsSchema, {
      clientOptions: {
        bootstrapServers: ['localhost:9092'],
        tlsSettings: undefined,
        authenticationConfiguration: create(AuthenticationConfigurationSchema, {
          authentication: {
            case: 'scramConfiguration',
            value: create(ScramConfigSchema, {
              username: 'test-user',
              password: 'test-pass',
              scramMechanism: ScramMechanism.SCRAM_SHA_256,
            }),
          },
        }),
        metadataMaxAgeMs: 10_000,
        connectionTimeoutMs: 1000,
        retryBackoffMs: 100,
        fetchWaitMaxMs: 500,
        fetchMinBytes: 5_242_880,
        fetchMaxBytes: 20_971_520,
        fetchPartitionMaxBytes: 1_048_576,
      },
      topicMetadataSyncOptions: create(TopicMetadataSyncOptionsSchema, {
        excludeDefault: true,
        syncedShadowTopicProperties: [],
        autoCreateShadowTopicFilters: [
          create(NameFilterSchema, {
            name: '*',
            patternType: PatternType.LITERAL,
            filterType: FilterType.INCLUDE,
          }),
        ],
      }),
      consumerOffsetSyncOptions: undefined,
      securitySyncOptions: create(SecuritySettingsSyncOptionsSchema, {
        aclFilters: [],
      }),
    }),
  });

/**
 * Render the edit page with all necessary providers
 */
const renderEditPage = (_shadowLink: ShadowLink) => renderWithFileRoutes(<ShadowLinkEditPage />);

/**
 * Action dispatcher - routes actions to appropriate helpers
 */
const performAction = async (
  user: ReturnType<typeof userEvent.setup>,
  scr: typeof import('@testing-library/react').screen,
  action: Action
): Promise<void> => {
  switch (action.type) {
    case 'addBootstrapServer':
      return await addBootstrapServer(user, scr, action.value);
    case 'enableTLS':
      return await enableTLS(user, scr);
    case 'enableMTLS':
      return await enableMTLS(user, scr);
    case 'uploadCACertificate':
      return await uploadCACertificate(user, scr, action.pemContent);
    case 'uploadClientCertificates':
      return await uploadClientCertificates(user, scr, action.certPem, action.keyPem);
    case 'updateMetadataMaxAge':
      return await updateMetadataMaxAge(user, scr, action.value);
    case 'updateAdvancedOption':
      return await updateAdvancedOption(user, scr, action.field, action.value);
    case 'addTopicFilter':
      return await addTopicFilter(user, scr, action.name);
    case 'addTopicFilterWithPattern':
      return await addTopicFilterWithPattern(user, scr, action.options);
    case 'addConsumerFilter':
      return await addConsumerFilter(user, scr, action.name);
    case 'addACLFilter':
      return await addACLFilter(user, scr, action.principal);
    case 'toggleExcludeDefault':
      return await toggleExcludeDefault(user, scr);
    case 'enableSchemaRegistrySync':
      return await enableSchemaRegistrySync(user, scr);
    default:
      throw new Error(`Unknown action type: ${JSON.stringify(action)}`);
  }
};

/**
 * Test case type definition
 */
type TestCase = {
  description: string;
  actions: Action[];
  expectedFieldMaskPaths: string[];
  verify: (updateRequest: any, exp: typeof import('@rstest/core').expect) => void;
};

/**
 * Test cases for table-driven testing
 *
 * Note: pure `buildDataplaneUpdateRequest` behaviours (field mask / request
 * payload given a form-values diff) live in `shadowlink-edit-utils.test.ts`.
 * These DOM tests only cover end-to-end wiring from the form UI to the hook.
 */
const testCases: TestCase[] = [
  {
    description: 'updates comprehensive set of fields',
    actions: [
      { type: 'addBootstrapServer', value: 'localhost:9093' },
      { type: 'enableTLS' },
      { type: 'updateMetadataMaxAge', value: 20_000 },
      { type: 'addTopicFilter', name: 'first-topic' },
      { type: 'addConsumerFilter', name: 'my-consumer-group' },
      { type: 'addACLFilter', principal: 'User:alice' },
      { type: 'toggleExcludeDefault' },
    ],
    expectedFieldMaskPaths: [
      'configurations.client_options',
      'configurations.topic_metadata_sync_options',
      'configurations.consumer_offset_sync_options',
      'configurations.security_sync_options',
    ],
    verify: (updateRequest, exp) => {
      exp(updateRequest.updateMask.paths).toHaveLength(4);
      exp(updateRequest.shadowLink.configurations.clientOptions.bootstrapServers).toEqual([
        'localhost:9092',
        'localhost:9093',
      ]);
      exp(updateRequest.shadowLink.configurations.clientOptions.tlsSettings?.enabled).toBe(true);
      exp(updateRequest.shadowLink.configurations.clientOptions.metadataMaxAgeMs).toBe(20_000);
      exp(updateRequest.shadowLink.configurations.topicMetadataSyncOptions?.autoCreateShadowTopicFilters).toEqual([
        create(NameFilterSchema, {
          name: 'first-topic',
          patternType: PatternType.LITERAL,
          filterType: FilterType.INCLUDE,
        }),
      ]);
      exp(updateRequest.shadowLink.configurations.consumerOffsetSyncOptions?.groupFilters).toEqual([
        create(NameFilterSchema, {
          name: 'my-consumer-group',
          patternType: PatternType.LITERAL,
          filterType: FilterType.INCLUDE,
        }),
      ]);
      exp(updateRequest.shadowLink.configurations.securitySyncOptions?.aclFilters).toEqual([
        create(ACLFilterSchema, {
          resourceFilter: {
            resourceType: ACLResource.ACL_RESOURCE_ANY,
            patternType: ACLPattern.ACL_PATTERN_ANY,
            name: '',
          },
          accessFilter: {
            principal: 'User:alice',
            operation: ACLOperation.ACL_OPERATION_ANY,
            permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ANY,
            host: '',
          },
        }),
      ]);
      exp(updateRequest.shadowLink.configurations.topicMetadataSyncOptions?.excludeDefault).toBe(false);
    },
  },
  {
    description: 'enables schema registry sync',
    actions: [{ type: 'enableSchemaRegistrySync' }],
    expectedFieldMaskPaths: ['configurations.schema_registry_sync_options'],
    verify: (updateRequest, exp) => {
      exp(updateRequest.updateMask.paths).toHaveLength(1);
      exp(updateRequest.shadowLink.configurations.schemaRegistrySyncOptions).toBeDefined();
      exp(updateRequest.shadowLink.configurations.schemaRegistrySyncOptions?.schemaRegistryShadowingMode?.case).toBe(
        'shadowSchemaRegistryTopic'
      );
      exp(
        updateRequest.shadowLink.configurations.schemaRegistrySyncOptions?.schemaRegistryShadowingMode?.value
      ).toBeDefined();
    },
  },
];

type UpdateShadowLink = ReturnType<typeof useEditShadowLink>['updateShadowLink'];

const mockEditHook = (
  mockUpdateShadowLink: Mock<UpdateShadowLink>,
  mockShadowLink: ShadowLink,
  dataplaneUpdate: { isSuccess?: boolean; isError?: boolean; error?: Error | null } = {}
) => {
  rs.mocked(useEditShadowLink).mockReturnValue({
    formValues: buildDefaultFormValues(mockShadowLink),
    isLoading: false,
    error: null,
    isUpdating: false,
    hasData: true,
    updateShadowLink: mockUpdateShadowLink,
    dataplaneUpdate: {
      isPending: false,
      isSuccess: false,
      isError: false,
      error: null,
      reset: rs.fn(),
      ...dataplaneUpdate,
    } as any,
    controlplaneUpdate: {
      isPending: false,
      isSuccess: false,
      isError: false,
      error: null,
      reset: rs.fn(),
    } as any,
  });
};

/**
 * Mock the edit hook with this shadow link and render the page
 */
const renderEditPageFor = (mockUpdateShadowLink: Mock<UpdateShadowLink>, mockShadowLink: ShadowLink) => {
  mockEditHook(mockUpdateShadowLink, mockShadowLink);
  renderEditPage(mockShadowLink);
};

/**
 * Save the form and build the dataplane update request from the submitted form values
 */
const saveAndBuildUpdateRequest = async (
  user: ReturnType<typeof userEvent.setup>,
  mockUpdateShadowLink: Mock<UpdateShadowLink>,
  mockShadowLink: ShadowLink
) => {
  await user.click(screen.getByText('Save'));

  // Verify updateShadowLink was called
  await waitFor(() => {
    expect(mockUpdateShadowLink).toHaveBeenCalledTimes(1);
  });

  // The hook builds the request internally from the submitted form values, so build it
  // here too to verify the update request structure
  const formValuesArg = mockUpdateShadowLink.mock.calls[0][0];
  const { buildDataplaneUpdateRequest } = await import('./shadowlink-edit-utils');
  return buildDataplaneUpdateRequest(SHADOW_LINK_NAME, formValuesArg, mockShadowLink, {
    roleSyncSupported: true,
  });
};

const replaceInputValue = async (user: ReturnType<typeof userEvent.setup>, input: HTMLElement, value: string) => {
  await user.clear(input);
  await user.type(input, value);
};

const toasts = spyOnToasts();

describe('the ShadowLinkEditPage', () => {
  const mockUpdateShadowLink = rs.fn<UpdateShadowLink>();

  beforeEach(() => {
    rs.clearAllMocks();
    stubNavigate = undefined;
    mockUpdateShadowLink.mockImplementation((_request) => Promise.resolve({}));
    // The SR and role sync feature gates default to closed; api-mode tests seed SR open.
    useSupportedFeaturesStore.setState({
      endpointCompatibility: null,
      shadowLinkSchemaRegistrySync: false,
      shadowLinkRoleSync: false,
    });
  });

  test.each(testCases)('$description', async ({ actions, expectedFieldMaskPaths, verify }) => {
    const user = userEvent.setup();
    const mockShadowLink = createMockShadowLink();
    renderEditPageFor(mockUpdateShadowLink, mockShadowLink);

    // Wait for the form to load
    await waitFor(() => {
      expect(screen.getByTestId('shadowLink-edit-page-description')).toBeInTheDocument();
    });

    // Wait for the source tab content to be visible
    await screen.findByTestId('bootstrap-server-input-0', {}, { timeout: 5000 });

    // Each action edits the same form and later actions read its state, so chain them in order.
    await actions.reduce<Promise<void>>(
      (previous, action) => previous.then(() => performAction(user, screen, action)),
      Promise.resolve()
    );

    const updateRequest = await saveAndBuildUpdateRequest(user, mockUpdateShadowLink, mockShadowLink);

    // Verify field mask includes all expected paths
    expect(updateRequest?.updateMask?.paths).toEqual(expect.arrayContaining(expectedFieldMaskPaths));

    // Run custom verification function
    verify(updateRequest, expect);
  });

  describe('schema registry api mode', () => {
    const createApiModeShadowLink = (): ShadowLink => {
      const link = createMockShadowLink();
      if (link.configurations) {
        link.configurations.schemaRegistrySyncOptions = create(SchemaRegistrySyncOptionsSchema, {
          schemaRegistryShadowingMode: {
            case: 'shadowSchemaRegistryApi',
            value: {
              sourceUrl: 'https://sr.example.com',
              authOptions: {
                authOptions: {
                  case: 'basic',
                  value: { username: 'sr-replicator', password: '', passwordSet: true },
                },
              },
              tlsSettings: { enabled: true },
              tailInterval: { seconds: 10n },
              sourceFilter: { contexts: ['.prod'] },
              paused: true,
            },
          },
        });
      }
      return link;
    };

    const openSrSyncBehavior = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByTestId('tab-shadowing'));
      await screen.findByTestId('sr-source-url-input');
      await user.click(screen.getByTestId('sr-sync-behavior-trigger'));
      await screen.findByTestId('sr-tail-interval-input');
    };

    // With the SR gate open, render an api-mode link and open its sync behavior fields
    const renderApiModeSyncBehavior = async () => {
      setSchemaRegistrySyncGateSupported(true);
      const user = userEvent.setup();
      const mockShadowLink = createApiModeShadowLink();
      renderEditPageFor(mockUpdateShadowLink, mockShadowLink);
      await openSrSyncBehavior(user);
      return { user, mockShadowLink };
    };

    test('edits an api-mode link with a retyped password and emits only the SR mask', async () => {
      const { user, mockShadowLink } = await renderApiModeSyncBehavior();

      // The topic tab is locked for an api-mode link.
      expect(screen.getByTestId('sr-mode-topic-tab')).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByTestId('sr-source-url-input')).toHaveValue('https://sr.example.com');

      const tailInput = screen.getByTestId('sr-tail-interval-input');
      expect(tailInput).toHaveValue('10s');
      await replaceInputValue(user, tailInput, '30s');
      await user.type(screen.getByTestId('sr-basic-password-input'), 'retyped-secret');

      const updateRequest = await saveAndBuildUpdateRequest(user, mockUpdateShadowLink, mockShadowLink);

      expect(updateRequest.updateMask?.paths).toEqual(['configurations.schema_registry_sync_options']);
      expect(
        updateRequest.shadowLink?.configurations?.schemaRegistrySyncOptions?.schemaRegistryShadowingMode
      ).toMatchObject({
        case: 'shadowSchemaRegistryApi',
        value: {
          tailInterval: { seconds: 30n },
          authOptions: { authOptions: { case: 'basic', value: { password: 'retyped-secret' } } },
          // paused was hydrated and must survive the rebuild
          paused: true,
        },
      });
    });

    test('blocks saving an api-mode link until the password is re-entered', async () => {
      const { user } = await renderApiModeSyncBehavior();

      await replaceInputValue(user, screen.getByTestId('sr-tail-interval-input'), '30s');

      await user.click(screen.getByText('Save'));

      await waitFor(() => {
        expect(screen.getByText('Password is required when HTTP Basic is enabled')).toBeInTheDocument();
      });
      expect(mockUpdateShadowLink).not.toHaveBeenCalled();
    });

    test('a valid save closes the validation summary toast', async () => {
      const closedToasts = rs.spyOn(toast, 'close');
      const { user } = await renderApiModeSyncBehavior();

      await user.click(screen.getByText('Save'));
      await waitFor(() => {
        expect(toasts).toHaveBeenCalledWith(aToast('error', 'Found 1 validation error'));
      });
      expect(closedToasts).not.toHaveBeenCalled();

      await user.type(screen.getByTestId('sr-basic-password-input'), 'retyped-secret');
      await user.click(screen.getByText('Save'));

      await waitFor(() => {
        expect(mockUpdateShadowLink).toHaveBeenCalledTimes(1);
      });
      expect(closedToasts).toHaveBeenCalledWith('shadowlink-validation-errors');
      closedToasts.mockRestore();
    });

    test('keeps the read-only card for an api-mode link when the gate is closed', async () => {
      const user = userEvent.setup();
      const mockShadowLink = createApiModeShadowLink();
      mockEditHook(mockUpdateShadowLink, mockShadowLink);

      renderEditPage(mockShadowLink);
      await user.click(screen.getByTestId('tab-shadowing'));

      await screen.findByTestId('sr-api-mode-readonly');
      expect(screen.queryByTestId('sr-mode-api-tab')).not.toBeInTheDocument();
      expect(screen.queryByTestId('sr-enable-switch')).not.toBeInTheDocument();
    });

    test('saves unrelated edits on an api-mode link when the gate is closed', async () => {
      // The hydrated basic-auth password can never be re-entered behind the
      // read-only card, so its validation must not block the rest of the form.
      const user = userEvent.setup();
      const mockShadowLink = createApiModeShadowLink();
      renderEditPageFor(mockUpdateShadowLink, mockShadowLink);

      await screen.findByTestId('bootstrap-server-input-0');
      await addTopicFilter(user, screen, 'unrelated-topic');

      const updateRequest = await saveAndBuildUpdateRequest(user, mockUpdateShadowLink, mockShadowLink);

      // Only the topic change goes out; the untouched SR slice emits no mask.
      expect(updateRequest.updateMask?.paths).toEqual(['configurations.topic_metadata_sync_options']);
    });
  });

  describe('update feedback', () => {
    const UPDATE_FAILED_TOAST_ID = `shadowlink-update-failed-${SHADOW_LINK_NAME}`;

    test('a failed save reports under the link-scoped toast id', async () => {
      const mockShadowLink = createMockShadowLink();
      mockEditHook(mockUpdateShadowLink, mockShadowLink, { isError: true, error: new Error('broker unavailable') });
      renderEditPage(mockShadowLink);

      await waitFor(() => {
        expect(toasts).toHaveBeenCalledWith(
          aToast('error', 'Shadow link update failed', {
            id: UPDATE_FAILED_TOAST_ID,
            description: 'broker unavailable',
          })
        );
      });
    });

    test('a successful save closes the failure toast', async () => {
      const closedToasts = rs.spyOn(toast, 'close');
      stubNavigate = rs.fn(() => Promise.resolve());
      const mockShadowLink = createMockShadowLink();
      mockEditHook(mockUpdateShadowLink, mockShadowLink, { isSuccess: true });
      renderEditPage(mockShadowLink);

      await waitFor(() => {
        expect(toasts).toHaveBeenCalledWith(aToast('success', 'Shadow link updated'));
      });
      expect(closedToasts).toHaveBeenCalledWith(UPDATE_FAILED_TOAST_ID);
      expect(stubNavigate).toHaveBeenCalledWith({ to: `/shadowlinks/${SHADOW_LINK_NAME}` });
      closedToasts.mockRestore();
    });
  });
});

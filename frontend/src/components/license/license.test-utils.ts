// Copyright 2026 Redpanda Data, Inc.

import { create, type MessageInitShape } from '@bufbuild/protobuf';
import { createClient, createRouterTransport, type ServiceImpl } from '@connectrpc/connect';
import { onTestFinished } from '@rstest/core';
import { config } from 'config';
import {
  type License,
  License_Source,
  License_Type,
  LicenseSchema,
  LicenseService,
} from 'protogen/redpanda/api/console/v1alpha1/license_pb';
import { overrideForTest } from 'scoped-override.test-utils';
import { useApiStore } from 'state/backend-api';

const SECONDS_IN_DAY = 86_400;

/** A license that expires `days` from the current (possibly pinned) clock. */
export const licenseExpiringIn = (days: number, init: MessageInitShape<typeof LicenseSchema> = {}) =>
  create(LicenseSchema, {
    source: License_Source.REDPANDA_CORE,
    type: License_Type.ENTERPRISE,
    expiresAt: BigInt(Math.floor(Date.now() / 1000) + days * SECONDS_IN_DAY),
    ...init,
  });

type Enterprise = Awaited<ReturnType<NonNullable<ServiceImpl<typeof LicenseService>['listEnterpriseFeatures']>>>;

/** Serves the license API until the current test ends, starting from a Console that has loaded no license yet. */
export function serveLicenses(licenses: License[] | Promise<License[]>, enterprise: Enterprise = {}) {
  const before = useApiStore.getState();
  onTestFinished(() => useApiStore.setState(before, true));
  useApiStore.setState({
    licenses: [],
    licensesLoaded: undefined,
    licenseViolation: false,
    enterpriseFeaturesUsed: [],
  });
  const transport = createRouterTransport(({ service }) => {
    service(LicenseService, {
      listLicenses: async () => ({ licenses: await licenses }),
      listEnterpriseFeatures: () => enterprise,
    });
  });
  overrideForTest(config, { licenseClient: createClient(LicenseService, transport) });
}

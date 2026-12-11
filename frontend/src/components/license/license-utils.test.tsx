import {
  coreHasActiveEnterpriseLicense,
  coreHasEnterpriseFeatures,
  getPrettyTimeToExpiration,
  licenseIsExpired,
  licenseSoonToExpire,
  licensesToSimplifiedPreview,
  prettyExpirationDate,
  prettyLicenseType,
  resolveEnterpriseCTALink,
} from './license-utils';
import {
  License_Source,
  License_Type,
  LicenseSchema,
  type ListEnterpriseFeaturesResponse_Feature,
  ListEnterpriseFeaturesResponse_FeatureSchema,
} from '../../protogen/redpanda/api/console/v1alpha1/license_pb';
import '../../utils/array-extensions';
import { create } from '@bufbuild/protobuf';
import { rs } from '@rstest/core';

const DATE_FORMAT_REGEX = /\d{2}\/\d{2}\/\d{4}/u;
const NOW = new Date('2026-01-15T12:00:00Z');
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);

const getUnixTimestampWithExpiration = (daysOffset = 0) => NOW_SECONDS + daysOffset * 86_400;

const origDate = Date.prototype.toLocaleDateString;

const mockLicenseCommunity = create(LicenseSchema, {
  type: License_Type.COMMUNITY,
  expiresAt: 20_413_210_650n,
  source: License_Source.REDPANDA_CONSOLE,
});

const mockLicenseEnterprise = create(LicenseSchema, {
  type: License_Type.ENTERPRISE,
  expiresAt: BigInt(NOW_SECONDS + 60 * 60 * 24 * 30),
  source: License_Source.REDPANDA_CORE,
});

const expiredLicense = create(LicenseSchema, {
  type: License_Type.ENTERPRISE,
  expiresAt: BigInt(NOW_SECONDS - 60 * 60 * 24),
  source: License_Source.REDPANDA_CONSOLE,
});

describe('licenseUtils', () => {
  beforeAll(() => {
    Object.defineProperty(Date.prototype, 'toLocaleDateString', {
      value() {
        return origDate.call(this, 'en-US');
      },
    });
  });

  afterAll(() => {
    Object.defineProperty(Date.prototype, 'toLocaleDateString', {
      value() {
        return origDate.call(this);
      },
    });
  });

  beforeEach(() => {
    rs.setSystemTime(NOW);
  });

  afterEach(() => {
    rs.useRealTimers();
  });

  describe('license eligibility', () => {
    describe('coreHasEnterpriseFeatures', () => {
      test('should return true when at least one feature is enabled', () => {
        const features: ListEnterpriseFeaturesResponse_Feature[] = [
          create(ListEnterpriseFeaturesResponse_FeatureSchema, { name: 'rbac', enabled: true }),
          create(ListEnterpriseFeaturesResponse_FeatureSchema, { name: 'datalake_iceberg', enabled: false }),
          create(ListEnterpriseFeaturesResponse_FeatureSchema, { name: 'audit_logging' }),
        ];
        expect(coreHasEnterpriseFeatures(features)).toBe(true);
      });

      test('should return false when no features are enabled', () => {
        const features: ListEnterpriseFeaturesResponse_Feature[] = [
          create(ListEnterpriseFeaturesResponse_FeatureSchema, { name: 'rbac', enabled: false }),
          create(ListEnterpriseFeaturesResponse_FeatureSchema, { name: 'datalake_iceberg', enabled: false }),
          create(ListEnterpriseFeaturesResponse_FeatureSchema, { name: 'audit_logging' }),
        ];
        expect(coreHasEnterpriseFeatures(features)).toBe(false);
      });

      test('should return false for an empty list of features', () => {
        const features: ListEnterpriseFeaturesResponse_Feature[] = [];
        expect(coreHasEnterpriseFeatures(features)).toBe(false);
      });
    });

    describe('licenseIsExpired', () => {
      test('should return false for a community license', () => {
        expect(licenseIsExpired(mockLicenseCommunity)).toBe(false);
      });

      test('should return true for an expired enterprise license', () => {
        expect(licenseIsExpired(expiredLicense)).toBe(true);
      });

      test('should return false for a valid enterprise license', () => {
        expect(licenseIsExpired(mockLicenseEnterprise)).toBe(false);
      });
    });

    describe('licenseSoonToExpire', () => {
      test('should return true for an enterprise license expiring within the default 30 days', () => {
        expect(licenseSoonToExpire(mockLicenseEnterprise)).toBe(true);
      });

      test('should return false for a license not expiring soon', () => {
        const licenseNotExpiringSoon = create(LicenseSchema, {
          ...mockLicenseEnterprise,
          expiresAt: BigInt(NOW_SECONDS + 60 * 60 * 24 * 60),
        });
        expect(licenseSoonToExpire(licenseNotExpiringSoon)).toBe(false);
      });

      test('should return false for a community license', () => {
        expect(licenseSoonToExpire(mockLicenseCommunity)).toBe(false);
      });
    });

    describe('coreHasActiveEnterpriseLicense', () => {
      const coreEnterprise = (daysOffset: number) =>
        create(LicenseSchema, {
          source: License_Source.REDPANDA_CORE,
          type: License_Type.ENTERPRISE,
          expiresAt: BigInt(getUnixTimestampWithExpiration(daysOffset)),
        });

      test('should return true for an unexpired enterprise license on the cluster', () => {
        expect(coreHasActiveEnterpriseLicense([mockLicenseCommunity, coreEnterprise(90)])).toBe(true);
      });

      test('should return false when the cluster enterprise license has expired', () => {
        expect(coreHasActiveEnterpriseLicense([coreEnterprise(-1)])).toBe(false);
      });

      test('should return false when only Console holds an enterprise license', () => {
        const consoleEnterprise = create(LicenseSchema, {
          source: License_Source.REDPANDA_CONSOLE,
          type: License_Type.ENTERPRISE,
          expiresAt: BigInt(getUnixTimestampWithExpiration(90)),
        });
        expect(coreHasActiveEnterpriseLicense([consoleEnterprise])).toBe(false);
      });

      test('should return false for a trial on the cluster', () => {
        const coreTrial = create(LicenseSchema, {
          source: License_Source.REDPANDA_CORE,
          type: License_Type.TRIAL,
          expiresAt: BigInt(getUnixTimestampWithExpiration(30)),
        });
        expect(coreHasActiveEnterpriseLicense([coreTrial])).toBe(false);
      });
    });
  });

  describe('license display', () => {
    describe('prettyLicenseType', () => {
      test('should return "Community" for community licenses', () => {
        expect(prettyLicenseType(mockLicenseCommunity)).toBe('Community');
      });

      test('should return "Enterprise" for enterprise licenses', () => {
        expect(prettyLicenseType(mockLicenseEnterprise)).toBe('Enterprise');
      });

      test('should return detailed version with source when showSource is true, console license', () => {
        expect(prettyLicenseType(mockLicenseEnterprise, true)).toBe('Redpanda Enterprise');
      });
    });

    describe('prettyExpirationDate', () => {
      test('should return a formatted expiration date for an expiring license', () => {
        expect(prettyExpirationDate(mockLicenseEnterprise)).toMatch(DATE_FORMAT_REGEX);
      });

      test('should return an empty string for a community license', () => {
        expect(prettyExpirationDate(mockLicenseCommunity)).toBe('');
      });
    });

    describe('getPrettyTimeToExpiration', () => {
      test('should return a pretty time string for a license about to expire', () => {
        expect(getPrettyTimeToExpiration(mockLicenseEnterprise)).toContain('days');
      });

      test('should return "License has expired" for an expired license', () => {
        expect(getPrettyTimeToExpiration(expiredLicense)).toBe('License has expired');
      });
    });

    describe('licensesToSimplifiedPreview', () => {
      test('should group multiple licenses of the same type and show the earliest expiration', () => {
        const licenses = [
          create(LicenseSchema, {
            type: License_Type.ENTERPRISE,
            expiresAt: 2_041_321_065n,
            source: License_Source.REDPANDA_CONSOLE,
          }),
          create(LicenseSchema, {
            type: License_Type.ENTERPRISE,
            expiresAt: 4_813_575_088n,
            source: License_Source.REDPANDA_CORE,
          }),
        ];

        const result = licensesToSimplifiedPreview(licenses);
        expect(result).toEqual([{ name: 'Enterprise', expiresAt: '09/08/2034', isExpired: false }]);
      });

      test('should handle licenses with different types separately', () => {
        const licenses = [
          create(LicenseSchema, {
            type: License_Type.COMMUNITY,
            expiresAt: 2_041_321_065n,
            source: License_Source.REDPANDA_CONSOLE,
          }),
          create(LicenseSchema, {
            type: License_Type.ENTERPRISE,
            expiresAt: 4_813_575_088n,
            source: License_Source.REDPANDA_CORE,
          }),
        ];

        const result = licensesToSimplifiedPreview(licenses);
        expect(result).toEqual([
          { name: 'Console Community', expiresAt: '', isExpired: false },
          { name: 'Redpanda Enterprise', expiresAt: '07/15/2122', isExpired: false },
        ]);
      });
    });
  });

  describe('resolveEnterpriseCTALink', () => {
    test('should return the correct URL for tryEnterprise with query parameters', () => {
      const result = resolveEnterpriseCTALink('tryEnterprise', '12345-uuid', true);
      expect(result).toBe('https://redpanda.com/try-enterprise?cluster_id=12345-uuid&platform=1');
    });

    test('should return the correct URL for upgrade with query parameters', () => {
      const result = resolveEnterpriseCTALink('upgrade', '67890-uuid', false);
      expect(result).toBe('https://redpanda.com/upgrade?cluster_id=67890-uuid&platform=2');
    });

    test('should encode special characters in query parameters', () => {
      const result = resolveEnterpriseCTALink('tryEnterprise', '12345&uuid', true);
      expect(result).toBe('https://redpanda.com/try-enterprise?cluster_id=12345%26uuid&platform=1');
    });

    test('should throw an error for an invalid EnterpriseLinkType', () => {
      // @ts-expect-error Testing invalid input
      expect(() => resolveEnterpriseCTALink('invalidType', '12345-uuid', true)).toThrow();
    });

    test('should handle redpanda platform correctly', () => {
      const result = resolveEnterpriseCTALink('tryEnterprise', '12345-uuid', true);
      expect(result).toContain('platform=1');
    });

    test('should handle kafka platform correctly', () => {
      const result = resolveEnterpriseCTALink('upgrade', '12345-uuid', false);
      expect(result).toContain('platform=2');
    });
  });
});

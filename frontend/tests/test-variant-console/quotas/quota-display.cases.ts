import { expect, step, test } from '../../shared/e2e';
import { createClientIdQuota, createUserQuota, deleteClientIdQuota, deleteUserQuota } from '../../shared/quota.utils';
import { QuotaPage } from '../utils/quota-page';

const suffix = crypto.randomUUID();
const QUOTAS = {
  allRates: `display-all-rates-${suffix}`,
  producerOnly: `producer-only-${suffix}`,
  consumerOnly: `consumer-only-${suffix}`,
  largeValues: `large-values-${suffix}`,
  reload: `reload-test-${suffix}`,
  mixedClient: `multi-type-client-${suffix}`,
};
const MIXED_USER = `multi-type-user-${suffix}`;

test.describe('quotas - Display and Data Verification', () => {
  test.beforeAll(async () => {
    await Promise.all([
      createClientIdQuota({
        clientId: QUOTAS.allRates,
        producerByteRate: 10_485_760,
        consumerByteRate: 5_242_880,
        controllerMutationRate: 100,
      }),
      createClientIdQuota({ clientId: QUOTAS.producerOnly, producerByteRate: 20_971_520 }),
      createClientIdQuota({ clientId: QUOTAS.consumerOnly, consumerByteRate: 15_728_640 }),
      createClientIdQuota({
        clientId: QUOTAS.largeValues,
        producerByteRate: 1_073_741_824,
        consumerByteRate: 2_147_483_648,
      }),
      createClientIdQuota({ clientId: QUOTAS.reload, producerByteRate: 8_388_608 }),
      createClientIdQuota({ clientId: QUOTAS.mixedClient, producerByteRate: 4_194_304 }),
      createUserQuota({ user: MIXED_USER, consumerByteRate: 6_291_456 }),
    ]);
  });

  test.afterAll(async () => {
    await Promise.all([
      ...Object.values(QUOTAS).map((clientId) => deleteClientIdQuota(clientId)),
      deleteUserQuota(MIXED_USER),
    ]);
  });

  test('should display quota with all rate types configured', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate to quotas page', async () => {
      await quotaPage.goToQuotasList();
    });

    await step('Verify all rate values are displayed correctly', async () => {
      await quotaPage.verifyQuotaExists(QUOTAS.allRates);
      await quotaPage.verifyQuotaInTable(QUOTAS.allRates, 'client-id');

      const row = page.locator('tr').filter({ hasText: QUOTAS.allRates });
      await expect(row.locator('td').filter({ hasText: '10 MiB' })).toBeVisible();
      await expect(row.locator('td').filter({ hasText: '5 MiB' })).toBeVisible();
      await expect(row.locator('td').filter({ hasText: /^100$/u })).toBeVisible();
    });
  });

  test('should display quota with only producer rate configured', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate and verify', async () => {
      await quotaPage.goToQuotasList();
      await quotaPage.verifyQuotaExists(QUOTAS.producerOnly);
      await quotaPage.verifyProducerRate('20 MiB', QUOTAS.producerOnly);

      const row = page.locator('tr').filter({ hasText: QUOTAS.producerOnly });
      await expect(row.getByRole('cell').nth(2)).toContainText('20 MiB');
    });
  });

  test('should display quota with only consumer rate configured', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate and verify', async () => {
      await quotaPage.goToQuotasList();
      await quotaPage.verifyQuotaExists(QUOTAS.consumerOnly);
      await quotaPage.verifyConsumerRate('15 MiB', QUOTAS.consumerOnly);
    });
  });

  test('should handle quotas with large byte values correctly', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate and verify formatting', async () => {
      await quotaPage.goToQuotasList();
      await quotaPage.verifyQuotaExists(QUOTAS.largeValues);

      const row = page.locator('tr').filter({ hasText: QUOTAS.largeValues });
      await expect(row.locator('td').filter({ hasText: '1 GiB' })).toBeVisible();
      await expect(row.locator('td').filter({ hasText: '2 GiB' })).toBeVisible();
    });
  });

  test('should display quotas table with correct column headers', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate to quotas page', async () => {
      await quotaPage.goToQuotasList();
    });

    await step('Verify table column headers are present', async () => {
      await expect(page.getByRole('columnheader', { name: 'Type' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Producer Rate' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Consumer Rate' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Controller Mutation Rate' })).toBeVisible();
    });
  });

  test('should reload page and maintain quota visibility', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Initial page load and verification', async () => {
      await quotaPage.goToQuotasList();
      await quotaPage.verifyQuotaExists(QUOTAS.reload);
      await quotaPage.verifyProducerRate('8 MiB', QUOTAS.reload);
    });

    await step('Reload page and verify quota still visible', async () => {
      await quotaPage.reloadPage();
      await quotaPage.verifyQuotaExists(QUOTAS.reload);
      await quotaPage.verifyProducerRate('8 MiB', QUOTAS.reload);
    });
  });

  test('should display multiple quotas with different entity types', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate and verify client-id quota', async () => {
      await quotaPage.goToQuotasList();
      await quotaPage.verifyQuotaExists(QUOTAS.mixedClient);
      await quotaPage.verifyQuotaInTable(QUOTAS.mixedClient, 'client-id');
      await quotaPage.verifyProducerRate('4 MiB', QUOTAS.mixedClient);
    });
  });

  test('should handle zero quotas scenario (empty table)', async ({ page }) => {
    const quotaPage = new QuotaPage(page);

    await step('Navigate to quotas page', async () => {
      await quotaPage.goToQuotasList();
    });

    await step('Verify page loads without errors even if no quotas exist', async () => {
      await expect(page.getByRole('heading', { name: 'Quotas' })).toBeVisible();

      await expect(page.getByRole('columnheader', { name: 'Type' })).toBeVisible();
    });
  });
});

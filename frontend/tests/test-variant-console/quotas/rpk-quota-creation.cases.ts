import { sizeFactors } from '../../../src/utils/topic-utils';
import { expect, test } from '../../shared/e2e';
import { createClientIdQuota, createUserQuota, deleteClientIdQuota, deleteUserQuota } from '../../shared/quota.utils';
import { QuotaPage } from '../utils/quota-page';

const suffix = crypto.randomUUID();
const PRODUCER_CLIENT = `rpk-producer-client-${suffix}`;
const CONSUMER_CLIENT = `rpk-consumer-client-${suffix}`;
const UPDATED_CLIENT = `rpk-updated-client-${suffix}`;
const DELETED_CLIENT = `rpk-deleted-client-${suffix}`;
const USER = `rpk-user-${suffix}`;

test.describe('quotas - RPK Integration', () => {
  test.beforeAll(async () => {
    await Promise.all([
      createClientIdQuota({ clientId: PRODUCER_CLIENT, producerByteRate: 5 * sizeFactors.MiB }),
      createClientIdQuota({ clientId: CONSUMER_CLIENT, consumerByteRate: 4 * sizeFactors.MiB }),
      createClientIdQuota({ clientId: UPDATED_CLIENT, producerByteRate: 3 * sizeFactors.MiB }),
      createClientIdQuota({ clientId: DELETED_CLIENT, producerByteRate: 2 * sizeFactors.MiB }),
      createUserQuota({ user: USER, producerByteRate: 6 * sizeFactors.MiB, controllerMutationRate: 3 }),
    ]);
  });

  test.afterAll(async () => {
    await Promise.all([
      ...[PRODUCER_CLIENT, CONSUMER_CLIENT, UPDATED_CLIENT].map((clientId) => deleteClientIdQuota(clientId)),
      deleteUserQuota(USER),
    ]);
  });

  // WARNING: Console OSS lists client-ID quotas, not per-user quotas; their absence is not evidence of failed creation.
  test('lists every client-id quota created with rpk', async ({ page }) => {
    const quotaPage = new QuotaPage(page);
    await quotaPage.goToQuotasList();

    await quotaPage.verifyQuotaExists(PRODUCER_CLIENT);
    await quotaPage.verifyQuotaInTable(PRODUCER_CLIENT, 'client-id');
    await quotaPage.verifyProducerRate('5 MiB', PRODUCER_CLIENT);
    await quotaPage.verifyConsumerRate('4 MiB', CONSUMER_CLIENT);
    await quotaPage.verifyProducerRate('3 MiB', UPDATED_CLIENT);
    await quotaPage.verifyProducerRate('2 MiB', DELETED_CLIENT);
  });

  test.describe('after rpk changes a quota', () => {
    test.beforeAll(async () => {
      await createClientIdQuota({
        clientId: UPDATED_CLIENT,
        producerByteRate: 8 * sizeFactors.MiB,
        consumerByteRate: 12 * sizeFactors.MiB,
      });
    });

    test('shows the new rates', async ({ page }) => {
      const quotaPage = new QuotaPage(page);
      await quotaPage.goToQuotasList();

      await quotaPage.verifyProducerRate('8 MiB', UPDATED_CLIENT);
      await quotaPage.verifyConsumerRate('12 MiB', UPDATED_CLIENT);
      await expect(page.locator('tr').filter({ hasText: UPDATED_CLIENT })).not.toContainText('3 MiB');
    });
  });

  test.describe('after rpk deletes a quota', () => {
    test.beforeAll(async () => {
      await deleteClientIdQuota(DELETED_CLIENT);
    });

    test('lists the remaining quotas without it', async ({ page }) => {
      const quotaPage = new QuotaPage(page);
      await quotaPage.goToQuotasList();

      await quotaPage.verifyQuotaExists(PRODUCER_CLIENT);
      await quotaPage.verifyQuotaNotExists(DELETED_CLIENT);
    });
  });
});

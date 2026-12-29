import { expect, type Page, step, test } from '../../shared/e2e';
import { createClientIdQuota, deleteClientIdQuota } from '../../shared/quota.utils';
import { QuotaPage } from '../utils/quota-page';

const PAGE_SIZE = 20;
const LARGEST_PAGE_SIZE = 100;
const QUOTA_COUNT = 55;

const PAGE_0_REGEX = /page=0/u;
const PAGE_1_REGEX = /page=1/u;

const PREFIX = `pagination-test-${crypto.randomUUID()}`;
const QUOTA_IDS = Array.from(
  { length: QUOTA_COUNT },
  (_, index) => `${PREFIX}-${(index + 1).toString().padStart(3, '0')}`
);
const QUOTA_ID_PATTERN = new RegExp(`${PREFIX}-\\d{3}`, 'u');

// WARNING: Keep quota changes sequential; spawning one docker exec per quota in parallel overloads the broker.
const forEachQuota = (change: (clientId: string) => Promise<unknown>) =>
  QUOTA_IDS.reduce<Promise<unknown>>((previous, clientId) => previous.then(() => change(clientId)), Promise.resolve());

const quotaRows = (page: Page) => page.locator('tr').filter({ hasText: PREFIX });

const captureVisibleQuotas = async (page: Page) => {
  await expect(quotaRows(page).first()).toBeVisible();
  const rowTexts = await quotaRows(page).allTextContents();
  return rowTexts.flatMap((text) => text.match(QUOTA_ID_PATTERN)?.[0] ?? []);
};

const openFirstPage = async (page: Page) => {
  await page.goto(`/quotas?page=0&pageSize=${PAGE_SIZE}`);
  return captureVisibleQuotas(page);
};

test.describe('quotas - Pagination', () => {
  test.beforeAll(async () => {
    await forEachQuota((clientId) => createClientIdQuota({ clientId, producerByteRate: 2_097_152 }));
  });

  test.afterAll(async () => {
    await forEachQuota((clientId) => deleteClientIdQuota(clientId));
  });

  test('should disable page navigation when every quota fits on one page', async ({ page }) => {
    const quotaPage = new QuotaPage(page);
    await page.goto(`/quotas?pageSize=${LARGEST_PAGE_SIZE}`);

    await expect(quotaRows(page)).toHaveCount(QUOTA_COUNT);
    await expect(page.getByText('Page 1 of 1')).toBeVisible();
    await expect(quotaPage.getNextPageButton()).toBeDisabled();
    await expect(quotaPage.getPreviousPageButton()).toBeDisabled();
  });

  test('should navigate to the next page and back', async ({ page }) => {
    const quotaPage = new QuotaPage(page);
    const [firstQuota] = await step('Capture page 1 quotas', () => openFirstPage(page));

    const [secondPageQuota] = await step('Navigate to page 2', async () => {
      await quotaPage.clickNextPage();
      await page.waitForURL(PAGE_1_REGEX, { timeout: 5000 });
      await quotaPage.verifyQuotaNotExists(firstQuota);
      return captureVisibleQuotas(page);
    });

    await step('Navigate back to page 1', async () => {
      await quotaPage.clickPreviousPage();
      await page.waitForURL(PAGE_0_REGEX, { timeout: 5000 });
      await quotaPage.verifyQuotaExists(firstQuota);
      await quotaPage.verifyQuotaNotExists(secondPageQuota);
    });
  });

  test('should persist pagination state in URL', async ({ page }) => {
    const quotaPage = new QuotaPage(page);
    const [firstQuota] = await step('Capture page 1 quotas', () => openFirstPage(page));

    await step('Navigate to page 2', async () => {
      await quotaPage.clickNextPage();
      await page.waitForURL(PAGE_1_REGEX, { timeout: 5000 });
      expect(page.url()).toContain(`pageSize=${PAGE_SIZE}`);
    });

    await step('Reload page and verify pagination state persists', async () => {
      await page.reload();
      await expect(quotaRows(page).first()).toBeVisible();

      expect(page.url()).toContain('page=1');
      await quotaPage.verifyQuotaNotExists(firstQuota);
    });
  });

  test('should display the current page and the page count', async ({ page }) => {
    await openFirstPage(page);

    await expect(page.getByText(/^Page 1 of [3-9]$/u)).toBeVisible();
  });
});

import { expect, step, test } from '../../shared/e2e';
import { execRpk, produceToPartition } from '../../shared/rpk.utils';
import { TopicPage } from '../utils/topic-page';

test.describe('view and Filter Messages', () => {
  test('should expand message to view details', async ({ page }) => {
    const topicName = `expand-message-${crypto.randomUUID()}`;
    const messageContent = 'Detailed message content';

    const topicPage = new TopicPage(page);
    await topicPage.createTopic(topicName);
    await topicPage.produceMessage(topicName, messageContent);

    await step('Expand message row', async () => {
      await page.goto(`/topics/${topicName}`);

      await expect(page.getByText(messageContent)).toBeVisible();

      const expandButton = page.getByLabel('Expand row').first();
      await expandButton.click();

      await expect(page.getByTestId('payload-content')).toBeVisible({ timeout: 5000 });

      await expect(page.getByText(/Offset|Partition|Timestamp/iu).first()).toBeVisible();
    });

    await topicPage.deleteTopic(topicName);
  });

  test('should handle empty topic with no messages', async ({ page }) => {
    const topicName = `empty-topic-${crypto.randomUUID()}`;

    const topicPage = new TopicPage(page);
    await topicPage.createTopic(topicName);

    await step('View empty topic', async () => {
      await page.goto(`/topics/${topicName}#messages`);

      await expect(page.getByRole('tablist')).toBeVisible({ timeout: 10_000 });

      await expect(page.getByTestId('produce-record-button')).toBeVisible({ timeout: 10_000 });

      await expect(page.getByText('No messages')).toBeVisible({ timeout: 10_000 });
    });

    await topicPage.deleteTopic(topicName);
  });

  test('should preserve filters in URL parameters', async ({ page }) => {
    const topicName = `url-filters-${crypto.randomUUID()}`;

    const topicPage = new TopicPage(page);
    await topicPage.createTopic(topicName);
    await topicPage.produceMessage(topicName, 'URL filter test');

    await step('Apply filter and check URL', async () => {
      await page.goto(`/topics/${topicName}#messages`);

      const searchInput = page.getByTestId('message-quick-search-input');
      await expect(searchInput).toBeVisible({ timeout: 5000 });
      await searchInput.fill('test-search');
      await page.keyboard.press('Enter');

      await page.waitForURL(/q=test-search/u);

      const currentUrl = page.url();
      expect(currentUrl).toContain('q=test-search');
    });

    await step('Reload page and verify filter persists', async () => {
      await page.reload();

      await expect(page.getByTestId('message-quick-search-input')).toBeVisible({ timeout: 5000 });

      expect(page.url()).toContain('q=test-search');

      await expect(page.getByTestId('message-quick-search-input')).toHaveValue('test-search');
    });

    await topicPage.deleteTopic(topicName);
  });

  test.describe('with messages in two partitions', () => {
    const topicName = `filter-messages-${crypto.randomUUID()}`;

    test.beforeAll(async () => {
      await execRpk(`topic create ${topicName} --partitions 2`);
      await produceToPartition(topicName, 0, 'first in partition 0');
      await produceToPartition(topicName, 0, 'second in partition 0');
      await produceToPartition(topicName, 1, 'first in partition 1');
    });

    test.afterAll(async () => {
      await execRpk(`topic delete ${topicName}`);
    });

    test('should filter the loaded messages by content', async ({ page }) => {
      await page.goto(`/topics/${topicName}`);
      await expect(page.getByText('second in partition 0')).toBeVisible();
      const quickSearch = page.getByTestId('message-quick-search-input');

      await quickSearch.fill('second');
      await expect(page.getByText('first in partition 0')).not.toBeVisible();
      await expect(page.getByText('second in partition 0')).toBeVisible();

      await quickSearch.clear();
      await expect(page.getByText('first in partition 0')).toBeVisible();
      await expect(page.getByText('first in partition 1')).toBeVisible();
    });

    test('should filter messages by partition', async ({ page }) => {
      await step('Read both partitions by default', async () => {
        await page.goto(`/topics/${topicName}`);
        await expect(page.getByText('first in partition 0')).toBeVisible();
        await expect(page.getByText('first in partition 1')).toBeVisible();
      });

      await step('Filter to partition 1', async () => {
        await page.getByTestId('add-topic-filter').click();
        await page.getByTestId('add-topic-filter-partition').click();
        await page.getByTestId('partition-filter-dropdown').click();
        await page.getByRole('option', { name: '1', exact: true }).click();

        await expect(page.getByText('first in partition 0')).not.toBeVisible();
        await expect(page.getByText('first in partition 1')).toBeVisible();
      });
    });

    test('should read from a chosen offset', async ({ page }) => {
      await page.goto(`/topics/${topicName}`);
      await expect(page.getByText('first in partition 0')).toBeVisible();

      await page.getByTestId('start-offset-dropdown').click();
      await page.getByTestId('start-offset-custom').click();
      const startOffset = page.getByText('Start Offset', { exact: true }).locator('xpath=../..');
      await startOffset.getByRole('textbox').fill('1');

      await expect(page.getByText('first in partition 0')).not.toBeVisible();
      await expect(page.getByText('second in partition 0')).toBeVisible();
    });
  });
});

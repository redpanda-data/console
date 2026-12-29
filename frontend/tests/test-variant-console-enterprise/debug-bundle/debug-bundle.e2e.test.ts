import { appURL, expect, test } from '../../shared/e2e';
import { DebugBundlePage } from '../../test-variant-console/utils/debug-bundle-page';

test.describe('debug Bundle - Form', () => {
  test('should open the basic form when no bundle is being generated', async ({ page }) => {
    const debugBundlePage = new DebugBundlePage(page);
    await debugBundlePage.goto();

    await expect(page).toHaveURL(appURL('/debug-bundle'));
    await debugBundlePage.verifyBasicModeActive();
    await expect(page.getByRole('link', { name: /in progress/iu })).not.toBeVisible();
  });

  test('should offer SCRAM credentials in advanced mode only', async ({ page }) => {
    const debugBundlePage = new DebugBundlePage(page);
    await debugBundlePage.goto();
    const scramUser = page.getByLabel('SCRAM user');
    await expect(scramUser).not.toBeVisible();

    await debugBundlePage.switchToAdvancedMode();
    await expect(scramUser).toBeVisible();

    await debugBundlePage.switchToBasicMode();
    await expect(scramUser).not.toBeVisible();
    await debugBundlePage.verifyBasicModeActive();
  });
});

test.describe('debug Bundle - Generation', () => {
  test('should show progress, every broker and a stop button while generating', async ({ page }) => {
    const debugBundlePage = new DebugBundlePage(page);
    await debugBundlePage.generateBasicBundle();

    await expect(page).toHaveURL(/\/debug-bundle\/progress\//u);
    await debugBundlePage.verifyGenerationInProgress();
    await debugBundlePage.verifyBrokerStatus();
    await expect(page.getByTestId('debug-bundle-stop-button')).toBeVisible();
  });

  test('should ask before replacing an existing bundle', async ({ page }) => {
    const debugBundlePage = new DebugBundlePage(page);
    await debugBundlePage.generateBasicBundle();
    await debugBundlePage.goto();

    await page
      .getByRole('button', { name: /generate/iu })
      .first()
      .click();

    const confirmDialog = page.getByRole('alertdialog', { name: 'Generate new debug bundle' });
    await expect(
      confirmDialog.getByText(
        'You have an existing debug bundle; generating a new one will delete the previous one. Are you sure?'
      )
    ).toBeVisible();

    await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog).not.toBeVisible();
    await expect(page).toHaveURL(appURL('/debug-bundle'));
  });

  test('should download and then delete a finished bundle', async ({ page }) => {
    const debugBundlePage = new DebugBundlePage(page);
    await debugBundlePage.generateBasicBundle();
    await debugBundlePage.verifyGenerationComplete();
    await debugBundlePage.clickDoneButton();

    const download = await debugBundlePage.downloadBundle();
    expect(download.suggestedFilename()).toBe('debug-bundle.zip');

    await debugBundlePage.deleteBundle();
  });
});

test.describe('debug Bundle - Entry points', () => {
  test('should open from the header', async ({ page }) => {
    await page.goto('/topics');
    await page.getByRole('link', { name: 'Debug bundle', exact: true }).click();
    await expect(page).toHaveURL(appURL('/debug-bundle'));
  });
});

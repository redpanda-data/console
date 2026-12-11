import type { Page } from 'playwright';

/**
 * Signs in. Startup calls can surface an error dialog at any moment, so Playwright dismisses it whenever it blocks an action.
 */
export async function authenticate(page: Page) {
  const dismissError = page.getByTestId('login-error__ok-button');
  await page.addLocatorHandler(dismissError, () => dismissError.click());

  await page.goto('/');

  await page.getByTestId('auth-username-input').waitFor({ state: 'visible', timeout: 30_000 });

  await page.getByTestId('auth-username-input').fill('e2euser');
  await page.getByTestId('auth-password-input').fill('very-secret');

  await page.getByTestId('auth-submit').click();

  await page.getByTestId('versionTitle').waitFor({ state: 'visible', timeout: 30_000 });
}

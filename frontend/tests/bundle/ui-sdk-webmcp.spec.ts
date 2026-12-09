import { attachScreenshot, test as baseTest } from './fixtures';
import { CompressionType } from '../../src/protogen/redpanda/api/console/v1alpha1/common_pb';
import { expect, type Page, type TestArtifacts } from '../shared/e2e';

const test = baseTest.extend({ featureFlags: { enableDarkMode: true } });

type Tool = { name: string; inputSchema: object; execute: (input: object) => Promise<unknown> };
type TestContext = { tools: Record<string, Tool>; pending?: Promise<unknown> };
type TestDocument = Document & { modelContext: TestContext };

async function installNativeToolHost(page: Page, optIn = true) {
  if (optIn) {
    await page.route('/topics/bundle-test', async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace('__FEATURES_REPLACE_MARKER__', 'WEB_MCP');
      await route.fulfill({ response, body });
    });
  }
  await page.addInitScript(() => {
    const tools: Record<string, Tool> = {};
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        tools,
        registerTool(tool: Tool, options?: { signal?: AbortSignal }) {
          tools[tool.name] = tool;
          options?.signal?.addEventListener('abort', () => {
            if (tools[tool.name] === tool) {
              delete tools[tool.name];
            }
          });
          return Promise.resolve();
        },
      },
    });
  });
}
async function requestProduceThroughWebMcp(page: Page, testInfo: TestArtifacts) {
  await page.evaluate(() => {
    const host = (document as TestDocument).modelContext;
    host.pending = host.tools.console_act.execute({ steps: [{ ref: 'Produce record', action: 'press', args: [] }] });
  });
  await expect(page.getByRole('dialog', { name: 'Agent action request' })).toBeVisible();
  await expect(page.getByTestId('produce-value-editor')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Agent action request' })).toHaveCSS('opacity', '1');
  await expect(page.getByRole('dialog', { name: 'Agent action request' })).toBeInViewport();
  await attachScreenshot(page, testInfo, 'ui-sdk-agent-approval.png');
  await page.getByRole('button', { name: 'Allow once', exact: true }).click();
  const result = await page.evaluate(() => (document as TestDocument).modelContext.pending);
  expect(result).toMatchObject({ ok: true });
}

async function fillRichEditorThroughWebMcp(page: Page) {
  const surface = page.locator('[data-slot="code-editor"]');
  await expect(surface).toBeVisible();
  await expect(surface).not.toHaveAttribute('aria-disabled', 'true');
  await page.evaluate(() => {
    const host = (document as TestDocument).modelContext;
    host.pending = host.tools.console_act.execute({
      steps: [{ ref: 'code-editor', action: 'setValue', args: ['SDK browser value'] }],
    });
  });
  await expect(page.getByRole('dialog', { name: 'Agent action request' })).toBeVisible();
  await page.getByRole('button', { name: 'Allow once', exact: true }).click();
  expect(await page.evaluate(() => (document as TestDocument).modelContext.pending)).toMatchObject({ ok: true });
  await expect(page.getByTestId('valueData')).toHaveValue('SDK browser value');
  await verifyDraftSafeguards(page);
}

async function fillPrivateDraftFields(page: Page) {
  await page.getByRole('textbox', { name: 'Key data', exact: true }).fill('example-record-key');
  const headers = page.getByRole('group', { name: 'Headers', exact: true });
  await headers.getByRole('button', { name: 'Add row', exact: true }).click();
  await headers.getByRole('textbox').nth(0).fill('Authorization');
  await headers.getByRole('textbox').nth(1).fill('example-header-value');
}
async function denyPublishThroughWebMcp(page: Page) {
  await page.evaluate(async () => {
    const host = (document as TestDocument).modelContext;
    const entries = (await host.tools.console_snapshot.execute({})) as { ref: string; label?: string }[];
    const submit = entries.find((entry) => entry.label === 'Produce');
    if (!submit) {
      throw new Error('Missing produce action');
    }
    host.pending = host.tools.console_act.execute({ steps: [{ ref: submit.ref, action: 'press' }] });
  });
  await expect(page.getByRole('dialog', { name: 'Agent action request' })).toContainText(
    'Draft history cannot undo this request'
  );
  await page
    .getByRole('dialog', { name: 'Agent action request' })
    .getByRole('button', { name: 'Deny', exact: true })
    .click();
  expect(await page.evaluate(() => (document as TestDocument).modelContext.pending)).toMatchObject({ ok: false });
}
async function verifyDraftSafeguards(page: Page) {
  await fillPrivateDraftFields(page);
  const snapshot = JSON.stringify(
    await page.evaluate(() => (document as TestDocument).modelContext.tools.console_snapshot.execute({}))
  );
  expect(snapshot).not.toContain('SDK browser value');
  expect(snapshot).not.toContain('example-record-key');
  expect(snapshot).not.toContain('example-header-value');
  await denyPublishThroughWebMcp(page);
}
async function expectNativeToolCatalog(page: Page) {
  await expect(page.getByRole('button', { name: 'Agent activity', exact: true })).toBeVisible();
  const tools = await page.evaluate(() => Object.keys((document as TestDocument).modelContext.tools).sort());
  expect(tools).toEqual([
    'console_act',
    'console_changes',
    'console_history',
    'console_query',
    'console_snapshot',
    'console_stage',
  ]);
}
async function openEncodingWithKeyboard(page: Page) {
  await page.getByTestId('produce-record-button').click();
  const encoding = page.getByRole('group', { name: 'Value', exact: true }).getByRole('combobox');
  await expect(encoding).toBeVisible();
  await encoding.press('ArrowDown');
  await expect(encoding).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('option', { name: 'JSON', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(encoding).toBeFocused();
}

baseTest('standalone WebMCP is opt-in even in a supported browser', async ({ page, errors }) => {
  await installNativeToolHost(page, false);
  await page.goto('/topics/bundle-test');
  await expect(page.getByTestId('produce-record-button')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Agent activity' })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys((document as TestDocument).modelContext.tools))).toEqual([]);
  expect(errors).toEqual([]);
});

test('production WebMCP discovers controls and cannot open a mutation flow without human approval', async ({
  page,
  errors,
  testInfo,
}) => {
  await installNativeToolHost(page);
  await page.goto('/topics/bundle-test');
  await expect(page.getByTestId('produce-record-button')).toBeVisible();
  await expectNativeToolCatalog(page);
  await requestProduceThroughWebMcp(page, testInfo);
  await fillRichEditorThroughWebMcp(page);
  await attachScreenshot(page, testInfo, 'ui-sdk-produce.png');
  await page.getByRole('link', { name: 'Go Back', exact: true }).click();
  await expect(page.getByTestId('produce-record-button')).toBeVisible();
  expect(errors).toEqual([]);
});

async function expectSelectedColor(page: Page) {
  const colors = await page.getByRole('combobox', { name: 'Compression Type', exact: true }).evaluate((control) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--color-foreground)';
    control.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return expected;
  });
  await expect(
    page.getByRole('combobox', { name: 'Compression Type', exact: true }).locator('[data-slot="select-value"]')
  ).toHaveCSS('color', colors);
}
async function captureThemes(page: Page, testInfo: TestArtifacts) {
  await expectSelectedColor(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectSelectedColor(page);
  await attachScreenshot(page, testInfo, 'ui-sdk-produce-dark.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await attachScreenshot(page, testInfo, 'ui-sdk-produce-mobile.png');
}

test('production controls keep keyboard navigation and Redpanda layout in both themes', async ({
  page,
  errors,
  testInfo,
}) => {
  await page.addInitScript(() => localStorage.setItem('redpanda-ui-dark-mode', 'true'));
  await page.goto('/topics/bundle-test');
  await verifySidebarShortcut(page);
  await verifySystemTheme(page);
  await openEncodingWithKeyboard(page);
  await captureThemes(page, testInfo);
  expect(errors).toEqual([]);
});

async function openProduceDraft(page: Page) {
  await installNativeToolHost(page);
  await page.goto('/topics/bundle-test');
  await expectNativeToolCatalog(page);
  await page.getByTestId('produce-record-button').click();
  await expect(page.getByRole('combobox', { name: 'Compression Type', exact: true })).toBeVisible();
}

test('native queries page through choices without opening the list', async ({ page, errors }) => {
  await openProduceDraft(page);
  const compression = page.getByRole('combobox', { name: 'Compression Type', exact: true });
  await expect(compression).toHaveText('SNAPPY');
  const [choices, negative, missingList, hidden, schema] = await page.evaluate(() => {
    const query = (document as TestDocument).modelContext.tools.console_query;
    return Promise.all([
      query.execute({ within: 'Compression Type', from: 2 }),
      query.execute({ within: 'Compression Type', from: -1 }),
      query.execute({ from: 1 }),
      query.execute({ closed: true }),
      query.inputSchema,
    ]);
  });
  expect(choices).toMatchObject([{ items: [{ label: 'SNAPPY' }, { label: 'LZ4' }, { label: 'ZSTD' }] }]);
  expect([negative, missingList, hidden]).toMatchObject([{ isError: true }, { isError: true }, { isError: true }]);
  expect(schema).toHaveProperty('properties.from.minimum', 0);
  expect(schema).not.toHaveProperty('properties.closed');
  await expect(compression).toHaveAttribute('aria-expanded', 'false');
  expect(errors).toEqual([]);
});

async function proposeCompression(page: Page) {
  await page.evaluate(async (value) => {
    const host = (document as TestDocument).modelContext;
    const entries = (await host.tools.console_snapshot.execute({})) as { ref: string; label?: string }[];
    const control = entries.find((entry) => entry.label === 'Compression Type');
    if (!control) {
      throw new Error('Compression control missing from Console snapshot');
    }
    host.pending = host.tools.console_stage.execute({ changes: [{ ref: control.ref, value }] });
  }, String(CompressionType.GZIP));
  await page
    .getByRole('dialog', { name: 'Agent action request' })
    .getByRole('button', { name: 'Allow once', exact: true })
    .click();
  const result = await page.evaluate(() => (document as TestDocument).modelContext.pending);
  expect(result).toMatchObject({ applied: 1, requested: 1 });
  await expect(page.getByRole('combobox', { name: 'Compression Type', exact: true })).toHaveText('GZIP');
}
async function seekDraft(page: Page, position: number) {
  await page.evaluate((value) => {
    const host = (document as TestDocument).modelContext;
    host.pending = host.tools.console_history.execute({ command: 'seek', position: value });
  }, position);
  await page
    .getByRole('dialog', { name: 'Agent action request' })
    .getByRole('button', { name: 'Allow once', exact: true })
    .click();
  expect(await page.evaluate(() => (document as TestDocument).modelContext.pending)).toMatchObject({ ok: true });
}
async function reviewAndDiscardPreview(page: Page, testInfo: TestArtifacts) {
  await page.getByRole('button', { name: 'Agent activity', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Agent activity' })).toContainText('1 staged');
  await expect(page.getByRole('dialog', { name: 'Agent activity' })).toHaveCSS('translate', 'none');
  await attachScreenshot(page, testInfo, 'ui-sdk-agent-history.png');
  await page.getByRole('switch', { name: 'Enable agent tools' }).click();
  await expect(page.getByRole('dialog', { name: 'Agent activity' })).toContainText('WebMCP: paused');
  expect(await page.evaluate(() => Object.keys((document as TestDocument).modelContext.tools))).toEqual([]);
  await page.getByRole('button', { name: 'Discard suggestion', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Agent action request' })
    .getByRole('button', { name: 'Allow once', exact: true })
    .click();
}
test('people can pause tools and discard a staged draft without saving', async ({ page, errors, testInfo }) => {
  await openProduceDraft(page);
  const compression = page.getByRole('combobox', { name: 'Compression Type', exact: true });
  const original = await compression.textContent();
  await proposeCompression(page);
  await reviewAndDiscardPreview(page, testInfo);
  await expect(compression).toHaveText(original ?? '');
  expect(await page.evaluate(() => Object.keys((document as TestDocument).modelContext.tools))).toEqual([]);
  expect(errors).toEqual([]);
});
async function chooseHumanCompression(page: Page) {
  const compression = page.getByRole('combobox', { name: 'Compression Type', exact: true });
  if ((await compression.getAttribute('aria-expanded')) !== 'true') {
    await compression.click();
  }
  await page.getByRole('option', { name: 'LZ4', exact: true }).click();
}
async function undoAgentDraft(page: Page) {
  await page.evaluate(() => {
    const host = (document as TestDocument).modelContext;
    host.pending = host.tools.console_history.execute({ command: 'undo-agent' });
  });
  await page
    .getByRole('dialog', { name: 'Agent action request' })
    .getByRole('button', { name: 'Allow once', exact: true })
    .click();
  expect(await page.evaluate(() => (document as TestDocument).modelContext.pending)).toMatchObject({ ok: true });
}
test('native draft history seeks both ways and undoSource preserves newer human choices', async ({ page, errors }) => {
  await openProduceDraft(page);
  await proposeCompression(page);
  await seekDraft(page, 0);
  await seekDraft(page, 1);
  await chooseHumanCompression(page);
  await undoAgentDraft(page);
  await expect(page.getByRole('combobox', { name: 'Compression Type', exact: true })).toHaveText('LZ4');
  expect(errors).toEqual([]);
});

async function verifySidebarShortcut(page: Page) {
  const sidebar = page.locator('[data-slot="sidebar"][data-state]');
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  await verifyModalShortcutPause(page);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
}
async function verifySystemTheme(page: Page) {
  await page.getByRole('button', { name: 'System', exact: true }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await verifyPersistedLightTheme(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'System', exact: true }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
}

async function verifyModalShortcutPause(page: Page) {
  const sidebar = page.locator('[data-slot="sidebar"][data-state]');
  const dialog = page.locator('[data-slot="dialog-content"]');
  await page.getByTestId('message-settings-button').click();
  await page.getByTestId('preview-fields-menu-item').click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('ControlOrMeta+b');
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

async function verifyPersistedLightTheme(page: Page) {
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('redpanda-ui-theme'))).toBe('light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
}

for (const { platform, modifier } of [
  { platform: 'MacIntel', modifier: 'Meta' },
  { platform: 'Win32', modifier: 'Control' },
]) {
  test(`sidebar shortcut and accessible hint match ${platform}`, async ({ page, errors }) => {
    await page.addInitScript((value) => Object.defineProperty(navigator, 'platform', { get: () => value }), platform);
    await page.goto('/overview');
    await expect(page.getByRole('button', { name: 'Toggle Sidebar', exact: true })).toHaveAttribute(
      'aria-keyshortcuts',
      `${modifier}+B`
    );
    await page.keyboard.press(`${modifier}+b`);
    await expect(page.locator('[data-slot="sidebar"][data-state]')).toHaveAttribute('data-state', 'collapsed');
    expect(errors).toEqual([]);
  });
}

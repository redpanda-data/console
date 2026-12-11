/* biome-ignore-all lint/performance/useTopLevelRegex: e2e test */
import type { Locator, Page } from '../../shared/e2e';
import { appURL, expect, test } from '../../shared/e2e';
import { execRpk, execRpkWithStdin } from '../../shared/rpk.utils';
import { SchemaPage } from '../utils/schema-page';

const SCHEMA_REGISTRY_TABLE_NAME_TESTID = 'schema-registry-table-name';
const SCHEMA_GUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/u;

async function registerSchema(subject: string, schemaContext: string) {
  const schema = JSON.stringify({
    type: 'record',
    name: subject.replaceAll('-', '_'),
    fields: [{ name: 'id', type: 'string' }],
  });
  const created = await execRpkWithStdin(
    `registry schema create ${subject} --schema /dev/stdin --type avro --format json --schema-context ${schemaContext}`,
    schema
  );
  return (JSON.parse(created) as { guid: string }).guid;
}

async function selectOption(selectContainer: Locator, optionText: string) {
  await selectContainer.click();

  const option = selectContainer.page().getByText(optionText, { exact: true });
  await option.click();
}

async function filterSubjectsInContext(page: Page, schemaContext: string, subject: string) {
  await page.goto('/schema-registry');
  await page.getByTestId('schema-context-selector').click();
  await page.getByRole('option', { name: schemaContext }).click();
  await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill(subject);
}

async function selectTopic(page: Page) {
  await page.getByTestId('schema-create-topic-select').click();
  await page.getByRole('option', { name: 'owlshop-orders', exact: true }).click();
  await expect(page.getByTestId('schema-create-key-value-radio')).toBeVisible();
}

async function expectAllSchemaFormats(page: Page) {
  const formatRadio = page.getByTestId('schema-create-format-radio');
  await expect(formatRadio.getByText('Avro')).toBeVisible();
  await expect(formatRadio.getByText('Protobuf')).toBeVisible();
  await expect(formatRadio.getByText('JSON')).toBeVisible();
}

async function openFirstSchema(page: Page) {
  await page.goto('/schema-registry');
  await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).first().click();
}

function describeSubjectListSuites() {
  test.describe('schema - Filtering (OwlShop dependent)', () => {
    test('should filter on schema ID', async ({ page }) => {
      await page.goto('/schema-registry');
      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill('7');
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('com.shop.v1.avro.Address').waitFor();
      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(1);

      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill('1');
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('shop/v1/customer.proto').waitFor();
      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(1);
    });

    test('should filter on schema GUID', async ({ page }) => {
      await page.goto('/schema-registry');
      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill('7');
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('com.shop.v1.avro.Address').click();

      const guidText = await page.getByTestId('schema-definition-schema-guid').textContent();
      const guid = guidText?.match(SCHEMA_GUID_RE)?.[0];
      expect(guid).toBeDefined();

      await page.goto('/schema-registry');
      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill(guid ?? '');
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('com.shop.v1.avro.Address').waitFor();
      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(1);
    });

    test("should show 'Schema search help'", async ({ page }) => {
      await page.goto('/schema-registry');
      await expect(page.getByTestId('schema-help-title')).not.toBeVisible();
      await page.getByTestId('schema-search-help').click();
      await expect(page.getByTestId('schema-help-title')).toBeVisible();
    });

    test('should filter on schema name', async ({ page }) => {
      await page.goto('/schema-registry');
      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill('com.shop.v1.avro.Address');
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('com.shop.v1.avro.Address').waitFor({
        timeout: 1000,
      });
      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(1);
    });

    test('should filter on schema name by regexp', async ({ page }) => {
      await page.goto('/schema-registry');
      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill('com.shop.v[1-8].avro');
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('com.shop.v1.avro.Address').waitFor({
        timeout: 1000,
      });
      await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).getByText('com.shop.v1.avro.Customer').waitFor({
        timeout: 1000,
      });
      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(2);
    });
  });

  test.describe('schema - Creation and Management', () => {
    test('should show edit compatibility button', async ({ page }) => {
      await page.goto('/schema-registry');
      await expect(page.getByRole('button', { name: 'Edit compatibility' })).toBeVisible();
    });

    test('should show soft-deleted schemas when checkbox is checked', async ({ page }) => {
      await page.goto('/schema-registry');

      const checkbox = page.getByText('Show soft-deleted').locator('..');
      await checkbox.click();

      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).first()).toBeVisible();
    });

    test('should navigate to schema details page', async ({ page }) => {
      await page.goto('/schema-registry');

      const firstSchemaLink = page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).first();
      const schemaName = await firstSchemaLink.textContent();

      await firstSchemaLink.click();

      await expect(page).toHaveURL(/\/schema-registry\/subjects\//u);
      await expect(page.getByText(schemaName || '').first()).toBeVisible();
    });
  });

  test.describe('schema - Search and Clear', () => {
    test('should clear search filter', async ({ page }) => {
      await page.goto('/schema-registry');

      const searchInput = page.getByPlaceholder('Filter by subject name, schema ID or GUID...');
      await searchInput.fill('test-search-term');

      const initialCount = await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).count();

      await searchInput.clear();

      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).first()).toBeVisible();

      const finalCount = await page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).count();
      expect(finalCount).toBeGreaterThanOrEqual(initialCount);
    });

    test('should show no results message for non-existent schema', async ({ page }) => {
      await page.goto('/schema-registry');

      const searchInput = page.getByPlaceholder('Filter by subject name, schema ID or GUID...');
      await searchInput.fill('non-existent-schema-12345-xyz');

      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(0);
    });
  });

  test.describe('schema - Navigation', () => {
    test('should navigate back to schema list from details page', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page).toHaveURL(/\/schema-registry\/subjects\//u);

      await page.getByRole('link', { name: 'Schema Registry' }).first().click();

      await expect(page).toHaveURL(appURL('/schema-registry?showSoftDeleted=false'));
    });
  });
}

function describeSchemaWorkflowSuites() {
  test.describe('schema Creation - Strategy and Format', () => {
    test('should create schema with TOPIC_NAME strategy (AVRO)', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoCreate();

      await expect(page.getByTestId('schema-create-strategy-select')).toBeVisible();
      await expect(page.getByTestId('schema-create-format-radio')).toBeVisible();

      await selectOption(page.getByTestId('schema-create-strategy-select'), 'Topic-Record Name');

      await selectTopic(page);

      await expectAllSchemaFormats(page);
    });

    test('should create schema with CUSTOM strategy', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoCreate();

      const strategySelectContainer = page.getByTestId('schema-create-strategy-select');
      await selectOption(strategySelectContainer, 'Custom');

      const subjectInput = page.getByTestId('schema-create-subject-name-input');
      await expect(subjectInput).toBeVisible();
    });

    test('should show validation button on create page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoCreate();

      const validateButton = page.getByTestId('schema-create-validate-btn');
      await expect(validateButton).toBeVisible();
    });

    test('should show save button on create page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoCreate();

      const saveButton = page.getByTestId('schema-create-save-btn');
      await expect(saveButton).toBeVisible();
    });

    test('should show cancel button on create page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoCreate();

      const cancelButton = page.getByTestId('schema-create-cancel-btn');
      await expect(cancelButton).toBeVisible();
    });

    test('should cancel schema creation', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoCreate();

      await schemaPage.cancelCreation();
      await expect(page).toHaveURL(appURL('/schema-registry?showSoftDeleted=false'));
    });

    test('should navigate to create page from list', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      await schemaPage.clickCreateButton();
      await expect(page).toHaveURL(appURL('/schema-registry/contexts/default/create'));
    });
  });

  test.describe('schema Version Management - Switching and Display', () => {
    test('should display version selector', async ({ page }) => {
      await openFirstSchema(page);

      const versionSelect = page.getByTestId('schema-definition-version-select');
      await expect(versionSelect).toBeVisible();
    });

    test('should display schema ID', async ({ page }) => {
      await openFirstSchema(page);

      const schemaId = page.getByTestId('schema-definition-schema-id');
      await expect(schemaId).toBeVisible();
    });

    test('should display schema GUID', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-definition-schema-guid')).toContainText(SCHEMA_GUID_RE);
    });

    test('should display schema code block', async ({ page }) => {
      await openFirstSchema(page);

      const codeBlock = page.getByTestId('schema-definition-code-block');
      await expect(codeBlock).toBeVisible();
    });

    test('should show add version button', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-details-add-version-btn')).toBeEnabled();
    });

    test('should show delete version button', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-definition-delete-version-btn')).toBeEnabled();
    });

    test('should display tabs (Definition, Diff, References)', async ({ page }) => {
      await openFirstSchema(page);

      const tabs = page.getByTestId('schema-details-tabs');
      await expect(tabs).toBeVisible();
    });

    test('should display diff tab with version selectors', async ({ page }) => {
      await openFirstSchema(page);

      await page.getByRole('tab', { name: /diff/iu }).click();

      const leftSelect = page.getByTestId('schema-diff-version-left-select');
      const rightSelect = page.getByTestId('schema-diff-version-right-select');

      await expect(leftSelect).toBeVisible();
      await expect(rightSelect).toBeVisible();
    });
  });

  test.describe('schema Compatibility Editing', () => {
    test('should navigate to global compatibility edit page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      await schemaPage.clickEditCompatibilityButton();
      await expect(page).toHaveURL(appURL('/schema-registry/edit-compatibility'));
    });

    test('should show save button on compatibility edit page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoEditCompatibility();

      const saveButton = page.getByTestId('edit-compatibility-save-btn');
      await expect(saveButton).toBeVisible();
    });

    test('should show cancel button on compatibility edit page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoEditCompatibility();

      const cancelButton = page.getByTestId('edit-compatibility-cancel-btn');
      await expect(cancelButton).toBeVisible();
    });

    test('should display compatibility description', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.gotoEditCompatibility();

      const description = page.getByTestId('edit-compatibility-description');
      await expect(description).toBeVisible();
      await expect(description).toContainText('Compatibility determines how schema validation occurs');
    });

    test('should navigate to subject-specific compatibility edit', async ({ page }) => {
      await openFirstSchema(page);

      await page.getByTestId('schema-details-edit-compatibility-icon').click();
      await expect(page).toHaveURL(/\/schema-registry\/subjects\/.+\/edit-compatibility/u);
      await expect(page.getByTestId('edit-compatibility-subject-name')).toBeVisible();
    });
  });

  test.describe('schema Details and References', () => {
    test('should display edit compatibility button on details page', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-details-edit-compatibility-icon')).toBeEnabled();
    });

    test('should display delete subject button on details page', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-details-delete-subject-btn')).toBeEnabled();
    });

    test('should display schema references section', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-references-heading')).toBeVisible();
    });

    test('should display referenced by section', async ({ page }) => {
      await openFirstSchema(page);

      await expect(page.getByTestId('schema-referenced-by-heading')).toBeVisible();
    });

    test('should display schema mode and compatibility in list header', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      const stats = page.getByTestId('schema-list-stats');
      await expect(stats).toBeVisible();
      await expect(stats).toContainText('Mode');
      await expect(stats).toContainText('Compatibility');
    });

    test('should display search field on list page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      const searchField = page.getByTestId('schema-list-search-field');
      await expect(searchField).toBeVisible();
    });
  });

  test.describe('schema Permissions', () => {
    test('should show create button on list page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      const createButton = page.getByTestId('schema-list-create-btn');
      await expect(createButton).toBeVisible();
    });

    test('should show edit compatibility button on list page', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      const editButton = page.getByTestId('schema-list-edit-compatibility-btn');
      await expect(editButton).toBeVisible();
    });

    test('should show delete action in row actions menu', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      const firstSchema = page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID).first();
      const schemaName = await firstSchema.textContent();

      await page.getByTestId(`schema-list-actions-trigger-${schemaName}`).click();
      await expect(page.getByTestId(`schema-list-delete-btn-${schemaName}`)).toBeVisible();
    });

    test('should display soft-deleted checkbox', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      const checkbox = page.getByTestId('schema-list-show-soft-deleted-checkbox');
      await expect(checkbox).toBeVisible();
    });
  });

  test.describe('schema Error Handling', () => {
    test('should handle empty search results', async ({ page }) => {
      const schemaPage = new SchemaPage(page);
      await schemaPage.goto();

      await schemaPage.searchSchemas('nonexistent-schema-xyz-12345');

      await expect(page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID)).toHaveCount(0);
    });
  });
}

const RUN_ID = crypto.randomUUID().slice(0, 8);
const SCHEMA_CONTEXT = `.e2e-${RUN_ID}`;
const LIVE_SUBJECT = `e2e-live-${RUN_ID}-value`;
const DELETED_SUBJECT = `e2e-deleted-${RUN_ID}-value`;

test.describe('schema Registry E2E Tests', () => {
  describeSubjectListSuites();
  describeSchemaWorkflowSuites();

  test.describe('schema - Subjects in another context', () => {
    const schema = { guid: '' };

    test.beforeAll(async () => {
      schema.guid = await registerSchema(LIVE_SUBJECT, SCHEMA_CONTEXT);
      await registerSchema(DELETED_SUBJECT, SCHEMA_CONTEXT);
      await execRpk(`registry subject delete ${DELETED_SUBJECT} --schema-context ${SCHEMA_CONTEXT}`);
    });

    test.afterAll(async () => {
      await execRpk(`registry subject delete ${LIVE_SUBJECT} --schema-context ${SCHEMA_CONTEXT}`);
    });

    test('should find a schema GUID in another context', async ({ page }) => {
      await page.goto('/schema-registry');
      await page.getByPlaceholder('Filter by subject name, schema ID or GUID...').fill(schema.guid);

      const names = page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID);
      await expect(names).toHaveCount(1);
      await expect(names).toContainText(LIVE_SUBJECT);
      await expect(names).toContainText(SCHEMA_CONTEXT);
    });

    test('should offer to recover a soft-deleted schema', async ({ page }) => {
      await filterSubjectsInContext(page, SCHEMA_CONTEXT, DELETED_SUBJECT);
      const names = page.getByTestId(SCHEMA_REGISTRY_TABLE_NAME_TESTID);
      await expect(names).toHaveCount(0);

      await page.getByTestId('schema-list-show-soft-deleted-checkbox').check();
      await expect(names).toHaveCount(1);
      await expect(page.getByTestId('schema-list-soft-deleted-icon')).toBeVisible();

      await names.click();
      await expect(page.getByTestId('schema-definition-soft-deleted-alert')).toBeVisible();
      await expect(page.getByTestId('schema-definition-recover-btn')).toBeEnabled();
    });
  });
});

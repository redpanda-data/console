import type { Locator, Page } from '../../shared/e2e';
import { expect, test } from '../../shared/e2e';
import { execRpk, execRpkWithStdin, type HexRecord, produceHexRecord } from '../../shared/rpk.utils';

/**
 * E2E tests for the places a record can carry its schema locator.
 *
 * Setup:
 *   1. Register one Avro schema in each of two new contexts. Both get the same
 *      schema ID. The default context stays as it is, because other specs
 *      depend on its schema IDs.
 *   2. Produce four records to a topic that is bound to the first context:
 *      - payload-id:   schema ID at the start of the value
 *      - header-id:    schema ID in the `__value_schema_id` header
 *      - header-guid:  schema GUID in the `__value_schema_id` header
 *      - payload-guid: GUID of the schema in the second context at the start of the value
 *
 * Result: each message shows its decoded value and the subject, ID, GUID and
 * location of the schema. The payload-guid message links to the subject in the
 * second context, although the topic reads the first context.
 */

const RUN_ID = crypto.randomUUID().slice(0, 8);
const TOPIC_NAME = `e2e-schema-locators-${RUN_ID}`;
const TOPIC_CONTEXT = `.e2e-topic-${RUN_ID}`;
const OTHER_CONTEXT = `.e2e-other-${RUN_ID}`;
const ORDER_SUBJECT = `e2e-locator-order-${RUN_ID}-value`;
const SHIPMENT_SUBJECT = `e2e-locator-shipment-${RUN_ID}-value`;
const SCHEMA_ID_HEADER = '__value_schema_id';
// A subject in a named context shows with its context name.
const ORDER_SUBJECT_TEXT = `\\.e2e-topic-${RUN_ID}.*${ORDER_SUBJECT}`;
const SHIPMENT_SUBJECT_TEXT = `\\.e2e-other-${RUN_ID}.*${SHIPMENT_SUBJECT}`;

// The record names carry the run ID, so each run gets its own schema IDs and GUIDs.
const ORDER_SCHEMA = JSON.stringify({
  type: 'record',
  name: `E2EOrder_${RUN_ID}`,
  fields: [
    { name: 'id', type: 'string' },
    { name: 'amount', type: 'int' },
  ],
});
const SHIPMENT_SCHEMA = JSON.stringify({
  type: 'record',
  name: `E2EShipment_${RUN_ID}`,
  fields: [{ name: 'city', type: 'string' }],
});

// Avro bytes of {"id":"order-77","amount":5} and {"city":"Lima"}.
const ORDER_HEX = '106f726465722d37370a';
const SHIPMENT_HEX = '084c696d61';

const CASES = ['payload-id', 'header-id', 'header-guid', 'payload-guid'] as const;
type CaseName = (typeof CASES)[number];

type RegisteredSchema = { id: number; guid: string };

type Expectation = {
  /** Pattern of the subject name. */
  subject: string;
  schema: RegisteredSchema;
  /** True if the record carries the GUID. */
  showsGuid: boolean;
  /** Locator text in the schema table. */
  carries: string;
  /** Locator text in the new message view. */
  location: string;
  decoded: string;
};

const registered: { order?: RegisteredSchema; shipment?: RegisteredSchema } = {};

async function registerSchema(subject: string, schema: string, context: string): Promise<RegisteredSchema> {
  const output = await execRpkWithStdin(
    `registry schema create ${subject} --schema /dev/stdin --type avro --format json --schema-context ${context}`,
    schema
  );
  const result: unknown = JSON.parse(output);
  if (
    result === null ||
    typeof result !== 'object' ||
    !('id' in result) ||
    typeof result.id !== 'number' ||
    !('guid' in result) ||
    typeof result.guid !== 'string'
  ) {
    throw new Error('rpk did not return a schema ID and GUID');
  }
  return { id: result.id, guid: result.guid };
}

function registeredSchema(name: 'order' | 'shipment'): RegisteredSchema {
  const schema = registered[name];
  if (!schema) {
    throw new Error(`schema ${name} is not registered`);
  }
  return schema;
}

const idLocator = (id: number) => `00${id.toString(16).padStart(8, '0')}`;
const guidLocator = (guid: string) => `01${guid.replaceAll('-', '')}`;
const recordKey = (name: CaseName) => `locator-${name}`;

function recordFor(name: CaseName): HexRecord {
  const order = registeredSchema('order');
  const shipment = registeredSchema('shipment');
  const key = recordKey(name);
  switch (name) {
    case 'payload-id':
      return { key, value: `${idLocator(order.id)}${ORDER_HEX}` };
    case 'header-id':
      return { key, value: ORDER_HEX, headers: { [SCHEMA_ID_HEADER]: idLocator(order.id) } };
    case 'header-guid':
      return { key, value: ORDER_HEX, headers: { [SCHEMA_ID_HEADER]: guidLocator(order.guid) } };
    case 'payload-guid':
      return { key, value: `${guidLocator(shipment.guid)}${SHIPMENT_HEX}` };
    default:
      throw new Error('Unknown schema locator case');
  }
}

function expectationFor(name: CaseName): Expectation {
  const order = { subject: ORDER_SUBJECT_TEXT, schema: registeredSchema('order'), decoded: 'order-77' };
  switch (name) {
    case 'payload-id':
      return { ...order, showsGuid: false, carries: 'ID in payload', location: 'in the payload' };
    case 'header-id':
      return { ...order, showsGuid: false, carries: 'ID in header', location: 'in the record header' };
    case 'header-guid':
      return {
        ...order,
        showsGuid: true,
        carries: 'GUID in header',
        location: 'from the GUID in the record header',
      };
    case 'payload-guid':
      return {
        subject: SHIPMENT_SUBJECT_TEXT,
        schema: registeredSchema('shipment'),
        showsGuid: true,
        carries: 'GUID in payload',
        location: 'from the GUID in the payload',
        decoded: 'Lima',
      };
    default:
      throw new Error('Unknown schema locator case');
  }
}

/** Checks a row of the schema table: part, subject, version, schema ID, locator and GUID. */
async function expectSchemaRow(row: Locator, want: Expectation) {
  const cells = row.getByRole('cell');
  await expect(row.getByRole('link')).toHaveText(new RegExp(`${want.subject}$`));
  await expect(cells.nth(2)).toHaveText('1');
  await expect(cells.nth(3)).toHaveText(String(want.schema.id));
  await expect(cells.nth(4)).toHaveText(want.carries);
  if (want.showsGuid) {
    await expect(cells.nth(5)).toHaveText(want.schema.guid);
  } else {
    await expect(cells).toHaveCount(5);
  }
}

async function expectSchemaInfo(info: Locator, want: Expectation) {
  await expect(info.getByRole('link')).toHaveText(new RegExp(`${want.subject} \\(version 1\\)`));
  await expect(info).toContainText(`ID ${want.schema.id}, ${want.location}`);
  if (want.showsGuid) {
    await expect(info).toContainText(want.schema.guid);
  } else {
    await expect(info).not.toContainText('GUID');
  }
}

/** Expands the message in the legacy view and returns its table row. */
async function openLegacyMessage(page: Page, name: CaseName) {
  await page.goto(`/topics/${TOPIC_NAME}`);
  const row = page.getByRole('row').filter({ hasText: recordKey(name) });
  await row.getByLabel('Expand row').click();
  return row;
}

async function openNewViewMessage(page: Page, name: CaseName) {
  await page.goto(`/topics/${TOPIC_NAME}`);
  await page
    .getByTestId('messages-table-row')
    .filter({ hasText: recordKey(name) })
    .click();
}

const newViewTest = test.extend({ featureFlags: { enableNewTopicMessagesPage: true } });

test.describe('topic Messages - Schema locators', () => {
  test.beforeAll(async () => {
    registered.order = await registerSchema(ORDER_SUBJECT, ORDER_SCHEMA, TOPIC_CONTEXT);
    registered.shipment = await registerSchema(SHIPMENT_SUBJECT, SHIPMENT_SCHEMA, OTHER_CONTEXT);

    await execRpk(`topic create ${TOPIC_NAME} -c redpanda.schema.registry.context=${TOPIC_CONTEXT}`);
    // One record at a time, so the offsets follow the order of CASES.
    await CASES.reduce<Promise<unknown>>(
      (previousProduce, name) => previousProduce.then(() => produceHexRecord(TOPIC_NAME, recordFor(name))),
      Promise.resolve()
    );
  });

  test.afterAll(async () => {
    await execRpk(`topic delete ${TOPIC_NAME}`);
    await execRpk(`registry subject delete ${ORDER_SUBJECT} --schema-context ${TOPIC_CONTEXT}`);
    await execRpk(`registry subject delete ${SHIPMENT_SUBJECT} --schema-context ${OTHER_CONTEXT}`);
  });

  test.describe('message details', () => {
    for (const name of CASES) {
      test(`should show the schema of a ${name} record`, async ({ page }) => {
        const want = expectationFor(name);
        const row = await openLegacyMessage(page, name);

        await expect(row).toContainText(want.decoded);
        await expectSchemaRow(page.getByTestId('message-value-schema'), want);
      });
    }
  });

  test.describe('new message view', () => {
    for (const name of CASES) {
      newViewTest(`should show the schema of a ${name} record`, async ({ page }) => {
        const want = expectationFor(name);
        await openNewViewMessage(page, name);

        await expect(page.getByTestId('detail-value-section')).toContainText(want.decoded);
        await expectSchemaInfo(page.getByTestId('detail-value-schema'), want);
      });
    }
  });
});

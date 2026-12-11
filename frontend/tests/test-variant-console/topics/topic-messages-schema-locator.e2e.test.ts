import type { Locator, Page } from '../../shared/e2e';
import { expect, test } from '../../shared/e2e';
import { execRpk, execRpkWithStdin, type HexRecord, produceHexRecord } from '../../shared/rpk.utils';

const RUN_ID = crypto.randomUUID().slice(0, 8);
const TOPIC_NAME = `e2e-schema-locators-${RUN_ID}`;
const TOPIC_CONTEXT = `.e2e-topic-${RUN_ID}`;
const OTHER_CONTEXT = `.e2e-other-${RUN_ID}`;
const ORDER_SUBJECT = `e2e-locator-order-${RUN_ID}-value`;
const SHIPMENT_SUBJECT = `e2e-locator-shipment-${RUN_ID}-value`;
const SCHEMA_ID_HEADER = '__value_schema_id';
const ORDER_SUBJECT_TEXT = `\\.e2e-topic-${RUN_ID}.*${ORDER_SUBJECT}`;
const SHIPMENT_SUBJECT_TEXT = `\\.e2e-other-${RUN_ID}.*${SHIPMENT_SUBJECT}`;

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

const ORDER_77_AMOUNT_5_AVRO_HEX = '106f726465722d37370a';
const SHIPMENT_LIMA_AVRO_HEX = '084c696d61';

const CASES = ['payload-id', 'header-id', 'header-guid', 'payload-guid'] as const;
type CaseName = (typeof CASES)[number];

type RegisteredSchema = { id: number; guid: string };

type Expectation = {
  subject: string;
  schema: RegisteredSchema;
  showsGuid: boolean;
  carries: string;
  location: string;
  decoded: string;
};

const registered: { order?: RegisteredSchema; shipment?: RegisteredSchema } = {};

async function registerSchema(subject: string, schema: string, context: string) {
  const output = await execRpkWithStdin(
    `registry schema create ${subject} --schema /dev/stdin --type avro --format json --schema-context ${context}`,
    schema
  );
  const schemaInfo: RegisteredSchema = JSON.parse(output);
  return schemaInfo;
}

function registeredSchema(name: 'order' | 'shipment') {
  const schema = registered[name];
  if (!schema) {
    throw new Error(`schema ${name} is not registered`);
  }
  return schema;
}

const idLocator = (id: number) => `00${id.toString(16).padStart(8, '0')}`;
const guidLocator = (guid: string) => `01${guid.replaceAll('-', '')}`;
const recordKey = (name: CaseName) => `locator-${name}`;

const recordFor: (name: CaseName) => HexRecord = (name) => {
  const order = registeredSchema('order');
  const shipment = registeredSchema('shipment');
  const key = recordKey(name);
  switch (name) {
    case 'payload-id':
      return { key, value: `${idLocator(order.id)}${ORDER_77_AMOUNT_5_AVRO_HEX}` };
    case 'header-id':
      return { key, value: ORDER_77_AMOUNT_5_AVRO_HEX, headers: { [SCHEMA_ID_HEADER]: idLocator(order.id) } };
    case 'header-guid':
      return { key, value: ORDER_77_AMOUNT_5_AVRO_HEX, headers: { [SCHEMA_ID_HEADER]: guidLocator(order.guid) } };
    default:
      return { key, value: `${guidLocator(shipment.guid)}${SHIPMENT_LIMA_AVRO_HEX}` };
  }
};

const expectationFor: (name: CaseName) => Expectation = (name) => {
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
    default:
      return {
        subject: SHIPMENT_SUBJECT_TEXT,
        schema: registeredSchema('shipment'),
        showsGuid: true,
        carries: 'GUID in payload',
        location: 'from the GUID in the payload',
        decoded: 'Lima',
      };
  }
};

async function expectSchemaRow(row: Locator, want: Expectation) {
  const cells = row.getByRole('cell');
  await expect(row.getByRole('link')).toHaveText(new RegExp(`${want.subject}$`, 'u'));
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
  await expect(info.getByRole('link')).toHaveText(new RegExp(`${want.subject} \\(version 1\\)`, 'u'));
  await expect(info).toContainText(`ID ${want.schema.id}, ${want.location}`);
  if (want.showsGuid) {
    await expect(info).toContainText(want.schema.guid);
  } else {
    await expect(info).not.toContainText('GUID');
  }
}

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

import { type DescMessage, isMessage } from '@bufbuild/protobuf';
import type { JSONSchemaType } from '../../json-field/json-value';

import type { ParsedField } from '../../../lib/form-types';
import { protoToFormValues } from '../../../lib/protobuf-provider/form-values';
import { getProtoFieldCustomData } from '../../../lib/protobuf-provider/metadata';

export function getProtoJsonSchema(field: ParsedField) {
  const protoData = getProtoFieldCustomData(field);

  const jsonKind = protoData?.jsonKind;
  switch (jsonKind) {
    case 'listValue':
      return { type: 'array' } satisfies JSONSchemaType;
    case 'any':
      return {
        type: 'object',
        properties: {
          typeUrl: { type: 'string', title: 'Type URL' },
          valueBase64: { type: 'string', title: 'Base64 Payload' },
        },
      } satisfies JSONSchemaType;
    case undefined:
    case 'struct':
    case 'value':
      return { type: 'object' } satisfies JSONSchemaType;
    default:
      throw new Error(jsonKind satisfies never);
  }
}

export function normalizeProtoInitialValues(desc: DescMessage, values?: Partial<Record<string, unknown>>) {
  if (values === undefined) {
    return;
  }

  if (isMessage(values, desc)) {
    return protoToFormValues(desc, values);
  }

  return values;
}

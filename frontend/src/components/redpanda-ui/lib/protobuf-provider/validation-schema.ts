import { type DescMessage, isMessage, type MessageShape, type MessageValidType } from '@bufbuild/protobuf';
import type { ValidatorOptions, Violation } from '@bufbuild/protovalidate';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { createProtoValidator } from '../proto-validator';

function violationIssue(violation: Violation) {
  const path: Array<string | number> = [];
  for (const segment of violation.field) {
    switch (segment.kind) {
      case 'field':
        path.push(...(segment.oneof === undefined ? [segment.localName] : [segment.oneof.localName, 'value']));
        break;
      case 'oneof':
        path.push(segment.localName);
        break;
      case 'list_sub':
        path.push(segment.index);
        break;
      case 'map_sub':
        path.push(typeof segment.key === 'number' ? segment.key : String(segment.key));
        break;
      case 'extension':
        path.push(`[${segment.typeName}]`);
        break;
      default:
        throw new Error(segment satisfies never);
    }
  }
  if (violation.forKey) {
    path.push('$key');
  }
  return { path, message: violation.message } satisfies StandardSchemaV1.Issue;
}

/** Preserve map-key metadata that the upstream Standard Schema adapter discards. */
export function createProtoValidationSchema<Desc extends DescMessage>(desc: Desc, options?: ValidatorOptions) {
  const validator = createProtoValidator(options);
  return {
    '~standard': {
      version: 1,
      vendor: 'protovalidate-es',
      validate(value) {
        if (!isMessage(value, desc)) {
          return { issues: [{ message: `Expected a ${desc.typeName} protobuf message.` }] };
        }
        const result = validator.validate(desc, value);
        switch (result.kind) {
          case 'valid':
            return { value: result.message };
          case 'invalid':
            return { issues: result.violations.map(violationIssue) };
          case 'error':
            throw result.error;
          default:
            throw new Error(result satisfies never);
        }
      },
    },
  } satisfies StandardSchemaV1<MessageShape<Desc>, MessageValidType<Desc>>;
}

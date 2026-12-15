// Copyright 2026 Redpanda Data, Inc.
import type { DescMessage, MessageShape, MessageValidType } from '@bufbuild/protobuf';
import type { ValidatorOptions } from '@bufbuild/protovalidate';
import { toNestErrors, validateFieldsNatively } from '@hookform/resolvers';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Resolver } from 'react-hook-form';
import type { SchemaValidation } from '../form-types';
import { humanizeValidationError, isGenericValidationMessage } from '../humanize-validation-error';
import { affectedByConversion, type ConversionContext, conversionIssuePath } from './conversion-context';
import { collectProtoFormDiagnostics } from './form-values';
import { createProtoValidationSchema } from './validation-schema';

export const PROTO_FORM_ROOT_ERROR_KEY = '__protoFormRoot__';

type SchemaIssue = StandardSchemaV1.Issue;

function normalizeIssuePath(issue: SchemaIssue, context: ConversionContext) {
  const path = (issue.path ?? []).map((segment) => {
    const key = typeof segment === 'object' ? segment.key : segment;
    return typeof key === 'number' ? key : String(key);
  });
  return conversionIssuePath(context, path);
}

function mapValidationResult<Desc extends DescMessage>(
  context: ConversionContext,
  validationResult: StandardSchemaV1.Result<MessageValidType<Desc>>
) {
  if ('issues' in validationResult && validationResult.issues !== undefined) {
    return {
      success: false,
      errors: validationResult.issues.map((issue) => ({
        path: normalizeIssuePath(issue, context),
        message: issue.message,
      })),
    } satisfies SchemaValidation<MessageValidType<Desc>>;
  }

  return {
    success: true,
    data: validationResult.value,
  } satisfies SchemaValidation<MessageValidType<Desc>>;
}

function combineConversionErrors<Desc extends DescMessage>(
  context: ConversionContext,
  validation: SchemaValidation<MessageValidType<Desc>>
) {
  const conversionErrors = context.state.errors;
  if (conversionErrors.length === 0) {
    return validation;
  }
  const independentErrors = validation.success
    ? []
    : validation.errors.filter((error) => !affectedByConversion(error.path, conversionErrors));
  return {
    success: false,
    errors: [
      ...conversionErrors,
      ...independentErrors,
      {
        path: [],
        message:
          'Message-level and affected collection constraints could not be fully evaluated until the protobuf conversion errors are fixed.',
      },
    ],
  } satisfies SchemaValidation<MessageValidType<Desc>>;
}

function validationFailure(error: unknown, conversionErrors: ValidationErrors) {
  return {
    success: false,
    errors: [
      ...conversionErrors,
      {
        path: [],
        message: error instanceof Error ? error.message : 'Failed to validate protobuf form values.',
      },
    ],
  } satisfies SchemaValidation<never>;
}

export function validateProtoValues<Desc extends DescMessage>(
  desc: Desc,
  values: Record<string, unknown>,
  schema: StandardSchemaV1<MessageShape<Desc>, MessageValidType<Desc>>
) {
  let conversionErrors: ValidationErrors = [];
  try {
    const { projection, context } = collectProtoFormDiagnostics(desc, values);
    conversionErrors = context.state.errors;
    const validationResult = schema['~standard'].validate(projection);
    const finish = (result: StandardSchemaV1.Result<MessageValidType<Desc>>) =>
      combineConversionErrors<Desc>(context, mapValidationResult<Desc>(context, result));
    if (validationResult instanceof Promise) {
      return validationResult.then(finish).catch((error: unknown) => validationFailure(error, conversionErrors));
    }
    return finish(validationResult);
  } catch (error) {
    return validationFailure(error, conversionErrors);
  }
}

type ValidationErrors = Extract<SchemaValidation, { success: false }>['errors'];
type FlatErrors = Record<string, { message: string; type: string }>;

function flattenFieldErrors(errors: ValidationErrors) {
  const raw: Record<string, { message: string; isGeneric: boolean }> = {};
  for (const error of errors) {
    if (error.path.length === 0) {
      continue;
    }
    const path = error.path.join('.');
    const generic = isGenericValidationMessage(error.message);
    const existing = raw[path];
    if (existing === undefined || (existing.isGeneric && !generic)) {
      raw[path] = { message: error.message, isGeneric: generic };
    }
  }
  const flattened: FlatErrors = {};
  for (const [path, entry] of Object.entries(raw)) {
    flattened[path] = { message: humanizeValidationError(entry.message), type: 'validation' };
  }
  return flattened;
}

function flattenValidationErrors(errors: ValidationErrors) {
  const flattened = flattenFieldErrors(errors);
  const rootMessages = errors.flatMap((error) =>
    error.path.length === 0 ? [humanizeValidationError(error.message)] : []
  );
  if (rootMessages.length > 0) {
    const root = { type: 'validation', message: rootMessages.join('\n') };
    flattened['root'] = root;
    flattened[PROTO_FORM_ROOT_ERROR_KEY] = root;
  }
  return flattened;
}

export function createProtoResolver<
  Desc extends DescMessage,
  Input extends Record<string, unknown> = Record<string, unknown>,
>(desc: Desc, options?: ValidatorOptions) {
  return createProtoResolverFromSchema<Desc, Input>(desc, createProtoValidationSchema(desc, options));
}

/** Reuse a provider-owned validator without sharing mutable validation state across providers. */
export function createProtoResolverFromSchema<
  Desc extends DescMessage,
  Input extends Record<string, unknown> = Record<string, unknown>,
>(desc: Desc, standardSchema: StandardSchemaV1<MessageShape<Desc>, MessageValidType<Desc>>) {
  const resolver: Resolver<Input, unknown, MessageValidType<Desc>> = async (values, _context, resolverOptions) => {
    const validation = await validateProtoValues(desc, values, standardSchema);
    if (validation.success) {
      if (resolverOptions.shouldUseNativeValidation === true) {
        validateFieldsNatively({}, resolverOptions);
      }
      return { values: validation.data, errors: {} };
    }
    return { values: {}, errors: toNestErrors(flattenValidationErrors(validation.errors), resolverOptions) };
  };
  return resolver;
}

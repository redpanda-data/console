/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { create } from '@bufbuild/protobuf';
import { ConnectError } from '@connectrpc/connect';
import { zodResolver } from '@hookform/resolvers/zod';
import clsx from 'clsx';
import { BadRequestSchema } from 'protogen/google/rpc/error_details_pb';
import {
  ACL_Operation,
  ACL_PermissionType,
  ACL_ResourcePatternType,
  ACL_ResourceType,
  CreateACLRequestSchema,
} from 'protogen/redpanda/api/dataplane/v1/acl_pb';
import { useState } from 'react';
import { type Control, type UseFormSetError, useForm, useWatch } from 'react-hook-form';
import { asyncEvent } from 'utils/async-event';
import { reportActionError } from 'utils/toast.utils';
import { z } from 'zod';

import { useCreateACLMutation } from '../../../../react-query/api/acl';
import { api } from '../../../../state/backend-api';
import { isNonEmptyString } from '../../../../utils/string-utils';
import { Alert, AlertDescription } from '../../../redpanda-ui/components/alert';
import { Button } from '../../../redpanda-ui/components/button';
import { Combobox } from '../../../redpanda-ui/components/combobox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../redpanda-ui/components/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '../../../redpanda-ui/components/form';
import { Input } from '../../../redpanda-ui/components/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../redpanda-ui/components/select';
import { InlineCode } from '../../../redpanda-ui/components/typography';
import { usePrincipalPicker } from '../hooks/use-principal-picker';

const schema = z.object({
  principal: z.string().min(1, 'Principal is required'),
  resourceType: z.nativeEnum(ACL_ResourceType),
  patternType: z.nativeEnum(ACL_ResourcePatternType),
  resourceName: z.string(),
  operation: z.nativeEnum(ACL_Operation),
  permissionType: z.nativeEnum(ACL_PermissionType),
  host: z.string(),
});

type FormValues = z.infer<typeof schema>;

const isFormField = (value: string): value is keyof FormValues => Object.hasOwn(schema.shape, value);

const FORM_FIELD_NAMES = new Set<string>(Object.keys(schema.shape));

const BASE_resourceTypeOptions = [
  { value: ACL_ResourceType.TOPIC, label: 'Topic' },
  { value: ACL_ResourceType.GROUP, label: 'Consumer Group' },
  { value: ACL_ResourceType.CLUSTER, label: 'Cluster' },
  { value: ACL_ResourceType.TRANSACTIONAL_ID, label: 'Transactional ID' },
];

const REDPANDA_resourceTypeOptions = [
  { value: ACL_ResourceType.SUBJECT, label: 'Subject' },
  { value: ACL_ResourceType.REGISTRY, label: 'Schema Registry' },
];

const OPERATION_OPTIONS = [
  { value: ACL_Operation.ALL, label: 'All' },
  { value: ACL_Operation.READ, label: 'Read' },
  { value: ACL_Operation.WRITE, label: 'Write' },
  { value: ACL_Operation.CREATE, label: 'Create' },
  { value: ACL_Operation.DELETE, label: 'Delete' },
  { value: ACL_Operation.ALTER, label: 'Alter' },
  { value: ACL_Operation.DESCRIBE, label: 'Describe' },
  { value: ACL_Operation.DESCRIBE_CONFIGS, label: 'Describe Configs' },
  { value: ACL_Operation.ALTER_CONFIGS, label: 'Alter Configs' },
  { value: ACL_Operation.IDEMPOTENT_WRITE, label: 'Idempotent Write' },
  { value: ACL_Operation.CLUSTER_ACTION, label: 'Cluster Action' },
];

const PATTERN_TYPE_HELP: Partial<Record<ACL_ResourcePatternType, string>> = {
  [ACL_ResourcePatternType.LITERAL]: 'Matches the exact resource name.',
  [ACL_ResourcePatternType.PREFIXED]: 'Matches any resource name starting with this prefix.',
  [ACL_ResourcePatternType.ANY]: 'Matches any resource name.',
};

const getResourceFieldOptions = (resourceType: ACL_ResourceType, patternType: ACL_ResourcePatternType) => {
  const showPatternAndName = resourceType !== ACL_ResourceType.CLUSTER && resourceType !== ACL_ResourceType.REGISTRY;
  return {
    resourceTypeOptions: api.isRedpanda
      ? [...BASE_resourceTypeOptions, ...REDPANDA_resourceTypeOptions]
      : BASE_resourceTypeOptions,
    showPatternAndName,
    showResourceName:
      showPatternAndName &&
      (patternType === ACL_ResourcePatternType.LITERAL || patternType === ACL_ResourcePatternType.PREFIXED),
  };
};

const getResourceName = (values: FormValues) => {
  if (values.resourceType === ACL_ResourceType.CLUSTER) {
    return 'kafka-cluster';
  }
  // ANY is a query-only pattern type; it is created as LITERAL with a wildcard name
  return values.patternType === ACL_ResourcePatternType.ANY ? '*' : values.resourceName || '*';
};

const toCreateAclRequest = (values: FormValues) =>
  create(CreateACLRequestSchema, {
    resourceType: values.resourceType,
    resourceName: getResourceName(values),
    resourcePatternType:
      values.patternType === ACL_ResourcePatternType.ANY ? ACL_ResourcePatternType.LITERAL : values.patternType,
    principal: values.principal,
    host: values.host || '*',
    operation: values.operation,
    permissionType: values.permissionType,
  });

// A violation the form can show next to its field.
const isRenderableViolation = (violation: { field: string }, renderableFieldNames: Set<string>) =>
  Boolean(violation.field) && renderableFieldNames.has(violation.field);

/**
 * Puts each server field violation on its rendered field and returns the message for the form-level alert:
 * the other violations, else the raw error when no field took one, else `null`.
 */
const getSubmitErrorMessage = (
  err: unknown,
  setError: UseFormSetError<FormValues>,
  renderableFieldNames: Set<string>
): string | null => {
  if (!(err instanceof ConnectError)) {
    return err instanceof Error ? err.message : String(err);
  }
  const violations = err.findDetails(BadRequestSchema).flatMap((badRequest) => badRequest.fieldViolations);
  const fieldViolations = violations.filter((v) => isRenderableViolation(v, renderableFieldNames));
  applyFieldViolations(fieldViolations, setError);
  const globalMessages = violations
    .filter((v) => !isRenderableViolation(v, renderableFieldNames))
    .map((v) => (v.field ? `${v.field}: ${v.description}` : v.description));
  if (globalMessages.length > 0) {
    return globalMessages.join('\n');
  }
  return fieldViolations.length > 0 ? null : err.rawMessage;
};

type PrincipalFieldProps = {
  control: Control<FormValues>;
  picker: ReturnType<typeof usePrincipalPicker>;
};

const PrincipalField = ({ control, picker }: PrincipalFieldProps) => {
  const { principalType, setPrincipalType, principalValue, setPrincipalValue, userOptions } = picker;

  return (
    <FormField
      control={control}
      name="principal"
      render={({ field }) => (
        <FormItem>
          <FormLabel>Principal</FormLabel>
          <FormControl>
            <div className="flex gap-2">
              <Select
                onValueChange={(v: unknown) => {
                  if (v !== 'User' && v !== 'Group') {
                    return;
                  }
                  setPrincipalType(v);
                  setPrincipalValue('');
                  field.onChange('');
                }}
                value={principalType}
              >
                <SelectTrigger className="w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="User">User</SelectItem>
                  <SelectItem value="Group">Group</SelectItem>
                </SelectContent>
              </Select>
              {principalType === 'User' ? (
                <Combobox
                  className="flex-1"
                  clearable={false}
                  creatable
                  createActionLabel="Use"
                  createHint="Type any user name..."
                  onChange={(v) => {
                    setPrincipalValue(v);
                    field.onChange(v ? `${principalType}:${v}` : '');
                  }}
                  options={userOptions}
                  placeholder="Select or type a user..."
                  value={principalValue}
                />
              ) : (
                <Input
                  autoFocus
                  className="flex-1"
                  onChange={(e) => {
                    setPrincipalValue(e.target.value);
                    field.onChange(e.target.value ? `${principalType}:${e.target.value}` : '');
                  }}
                  placeholder="Enter group name..."
                  value={principalValue}
                />
              )}
            </div>
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
};

type AddAclDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When provided the principal selector is hidden and this value is used directly. */
  principal?: string;
};

export const AddAclDialog = ({ open, onOpenChange, principal }: AddAclDialogProps) => {
  const { mutateAsync: createACL, isPending } = useCreateACLMutation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const picker = usePrincipalPicker(!(principal !== null && principal !== undefined && principal !== ''));

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      principal: principal ?? '',
      resourceType: ACL_ResourceType.TOPIC,
      patternType: ACL_ResourcePatternType.LITERAL,
      resourceName: '',
      operation: ACL_Operation.ALL,
      permissionType: ACL_PermissionType.ALLOW,
      host: '*',
    },
  });

  const [resourceType, patternType] = useWatch({ control: form.control, name: ['resourceType', 'patternType'] });
  const { resourceTypeOptions, showPatternAndName, showResourceName } = getResourceFieldOptions(
    resourceType,
    patternType
  );

  const closeAndReset = () => {
    onOpenChange(false);
    form.reset();
    if (!(principal !== null && principal !== undefined && principal !== '')) {
      picker.reset();
    }
  };

  const onSubmit = async (values: FormValues) => {
    setSubmitError(null);
    form.clearErrors();
    // When principal is pre-set via prop its field isn't rendered, so server violations
    // on it must go to the global alert rather than being silently dropped.
    const renderableFieldNames =
      principal !== null && principal !== undefined && principal !== ''
        ? new Set([...FORM_FIELD_NAMES].filter((f) => f !== 'principal'))
        : FORM_FIELD_NAMES;
    try {
      await createACL(toCreateAclRequest(values));
      closeAndReset();
    } catch (error) {
      setSubmitError(getSubmitErrorMessage(error, form.setError, renderableFieldNames));
    }
  };

  const handleClose = () => {
    setSubmitError(null);
    closeAndReset();
  };

  return (
    <Dialog onOpenChange={handleClose} open={open}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Add ACL</DialogTitle>
          {isNonEmptyString(principal) && (
            <DialogDescription>Define a new access control rule for {principal}.</DialogDescription>
          )}
        </DialogHeader>

        <DialogBody>
          <Form {...form}>
            <form id="add-acl-form" onSubmit={asyncEvent(form.handleSubmit(onSubmit), reportActionError)}>
              <div className="space-y-4 py-2">
                {!(principal !== null && principal !== undefined && principal !== '') && (
                  <PrincipalField control={form.control} picker={picker} />
                )}

                <FormField
                  control={form.control}
                  name="resourceType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Resource Type</FormLabel>
                      <Select onValueChange={(v: unknown) => field.onChange(Number(v))} value={String(field.value)}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue>
                              {(value) => resourceTypeOptions.find((opt) => String(opt.value) === value)?.label}
                            </SelectValue>
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {resourceTypeOptions.map((opt) => (
                            <SelectItem key={opt.value} value={String(opt.value)}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {showPatternAndName && (
                  <FormField
                    control={form.control}
                    name="patternType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Pattern Type</FormLabel>
                        <div className="inline-flex h-10 w-full items-center justify-center rounded-md bg-muted p-1">
                          {[
                            { value: ACL_ResourcePatternType.LITERAL, label: 'Literal' },
                            { value: ACL_ResourcePatternType.PREFIXED, label: 'Prefixed' },
                            { value: ACL_ResourcePatternType.ANY, label: 'Any' },
                          ].map((opt) => (
                            <Button
                              className={clsx(
                                // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
                                'inline-flex flex-1 items-center justify-center rounded-sm px-3 py-1.5 text-body font-medium whitespace-nowrap ring-offset-background transition-all focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none',
                                field.value === opt.value
                                  ? // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
                                    'bg-background text-foreground shadow-sm'
                                  : // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
                                    'text-muted-foreground hover:text-foreground'
                              )}
                              key={opt.value}
                              onClick={() => field.onChange(opt.value)}
                              type="button"
                              variant="unstyled"
                            >
                              {opt.label}
                            </Button>
                          ))}
                        </div>
                        {isNonEmptyString(PATTERN_TYPE_HELP[field.value]) && (
                          <div className="mt-1 text-body text-muted-foreground">{PATTERN_TYPE_HELP[field.value]}</div>
                        )}
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                {showResourceName && (
                  <FormField
                    control={form.control}
                    name="resourceName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Resource Name</FormLabel>
                        <FormControl>
                          <Input placeholder="e.g. my-topic" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                <FormField
                  control={form.control}
                  name="operation"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Operation</FormLabel>
                      <Select onValueChange={(v: unknown) => field.onChange(Number(v))} value={String(field.value)}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue>
                              {(value) => OPERATION_OPTIONS.find((opt) => String(opt.value) === value)?.label}
                            </SelectValue>
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {OPERATION_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={String(opt.value)}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="permissionType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Permission</FormLabel>
                      <Select onValueChange={(v: unknown) => field.onChange(Number(v))} value={String(field.value)}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue>
                              {(value) => {
                                if (value === String(ACL_PermissionType.ALLOW)) {
                                  return <span className="text-success">Allow</span>;
                                }
                                if (value === String(ACL_PermissionType.DENY)) {
                                  return <span className="text-destructive">Deny</span>;
                                }
                                return null;
                              }}
                            </SelectValue>
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value={String(ACL_PermissionType.ALLOW)}>
                            <span className="text-success">Allow</span>
                          </SelectItem>
                          <SelectItem value={String(ACL_PermissionType.DENY)}>
                            <span className="text-destructive">Deny</span>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="host"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Host</FormLabel>
                      <FormDescription>
                        Use <InlineCode>*</InlineCode> for all hosts, or an exact IP address. CIDR ranges are not
                        supported by the Kafka API.
                      </FormDescription>
                      <FormControl>
                        <Input placeholder="*" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {isNonEmptyString(submitError) && (
                  <Alert variant="destructive">
                    <AlertDescription>{submitError}</AlertDescription>
                  </Alert>
                )}
              </div>
            </form>
          </Form>
        </DialogBody>
        <DialogFooter className="mt-4">
          <Button onClick={handleClose} type="button" variant="outline">
            Cancel
          </Button>
          <Button disabled={isPending} form="add-acl-form" type="submit">
            Add ACL
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

function applyFieldViolations(
  violations: { field: string; description: string }[],
  setError: UseFormSetError<FormValues>
) {
  for (const violation of violations) {
    if (isFormField(violation.field)) {
      setError(violation.field, { type: 'server', message: violation.description });
    }
  }
}

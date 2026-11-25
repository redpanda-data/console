/**
 * Copyright 2022 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { CopyButton } from 'components/redpanda-ui/components/copy-button';
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/redpanda-ui/components/tooltip';

import { useSchemaUsagesByIdQuery } from '../../../react-query/api/schema-registry';
import type { Payload, SchemaVersion } from '../../../state/rest-interfaces';
import { pickSubjectForContext } from '../schemas/schema-context-utils';

export const UNKNOWN_SUBJECT = 'Unknown subject';
export const SUBJECT_LOOKUP_FAILED = 'Subject lookup failed';

/** What the record carries and where, for example "GUID in header". */
export function describeRecordLocator(payload: Pick<Payload, 'schemaGuid' | 'schemaIdLocation'>): string | undefined {
  if (!payload.schemaIdLocation) {
    return;
  }
  return `${payload.schemaGuid ? 'GUID' : 'ID'} in ${payload.schemaIdLocation}`;
}

/** A schema GUID with a copy button. */
export const SchemaGuid = ({ guid }: { guid: string }) => (
  <span className="inline-flex items-center gap-1">
    <span className="font-mono">{guid}</span>
    <Tooltip>
      <TooltipTrigger
        render={<CopyButton aria-label="Copy schema GUID" content={guid} size="icon-xs" variant="ghost" />}
      />
      <TooltipContent side="top">Copy schema GUID</TooltipContent>
    </Tooltip>
  </span>
);

/** The subject that uses the schema ID in the context the backend resolved it in. */
export function useSchemaSubject(payload: Payload): { subject?: SchemaVersion; lookupFailed: boolean } {
  const { data: subjects, isError } = useSchemaUsagesByIdQuery(payload.schemaId > 0 ? payload.schemaId : null);
  // The same schema ID can name different schemas in different contexts.
  const subject = subjects?.length ? pickSubjectForContext(subjects, payload.schemaContext ?? '.') : undefined;
  return { subject, lookupFailed: isError };
}

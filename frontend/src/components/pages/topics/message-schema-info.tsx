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

import { Link as RouterLink } from '@tanstack/react-router';
import { CopyButton } from 'components/redpanda-ui/components/copy-button';
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/redpanda-ui/components/tooltip';
import { Link } from 'components/redpanda-ui/components/typography';
import { isNonEmptyString } from 'utils/string-utils';

import { useSchemaUsagesByIdQuery } from '../../../react-query/api/schema-registry';
import type { Payload, SchemaVersion } from '../../../state/rest-interfaces';
import { pickSubjectForContext } from '../schemas/schema-context-utils';

export const UNKNOWN_SUBJECT = 'Unknown subject';
export const SUBJECT_LOOKUP_FAILED = 'Subject lookup failed';

/** Where the schema ID comes from, for example "from the GUID in the record header". */
export function describeSchemaLocator(payload: Pick<Payload, 'schemaGuid' | 'schemaIdLocation'>): string | undefined {
  if (!payload.schemaIdLocation) {
    return;
  }
  const place = payload.schemaIdLocation === 'header' ? 'in the record header' : 'in the payload';
  return isNonEmptyString(payload.schemaGuid) ? `from the GUID ${place}` : place;
}

/** What the record carries and where, for example "GUID in header". */
export function describeRecordLocator(payload: Pick<Payload, 'schemaGuid' | 'schemaIdLocation'>): string | undefined {
  if (!payload.schemaIdLocation) {
    return;
  }
  return `${isNonEmptyString(payload.schemaGuid) ? 'GUID' : 'ID'} in ${payload.schemaIdLocation}`;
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

type SchemaInfoProps = {
  payload: Payload;
  /** The subject and version that use the schema, if known. */
  subject?: SchemaVersion;
  /** The subject lookup failed, so the subject is not known to be missing. */
  lookupFailed?: boolean;
  testId?: string;
};

/** The schema that decoded a key or value: its subject, ID, GUID and where the record carries it. */
export const SchemaInfo = ({ payload, subject, lookupFailed, testId }: SchemaInfoProps) => {
  const locator = describeSchemaLocator(payload);
  const noSubject = lookupFailed === true ? SUBJECT_LOOKUP_FAILED : UNKNOWN_SUBJECT;
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <div>
        {subject ? (
          <Link
            as={RouterLink}
            params={{ subjectName: encodeURIComponent(subject.subject) }}
            search={{ version: String(subject.version) }}
            to="/schema-registry/subjects/$subjectName"
          >
            {subject.subject} (version {subject.version})
          </Link>
        ) : (
          noSubject
        )}
      </div>
      <div className="text-sm text-muted-foreground">
        ID {payload.schemaId}
        {locator === undefined ? '' : `, ${locator}`}
      </div>
      {isNonEmptyString(payload.schemaGuid) ? (
        <div className="flex items-center gap-1 text-sm text-muted-foreground">
          <span>GUID</span>
          <SchemaGuid guid={payload.schemaGuid} />
        </div>
      ) : null}
    </div>
  );
};

/** The subject that uses the schema ID in the context the backend resolved it in. */
export function useSchemaSubject(payload: Payload): { subject?: SchemaVersion; lookupFailed: boolean } {
  const { data: subjects, isError } = useSchemaUsagesByIdQuery(payload.schemaId > 0 ? payload.schemaId : null);
  // The same schema ID can name different schemas in different contexts.
  const subject = pickSubjectForContext(subjects ?? [], payload.schemaContext ?? '.');
  return { subject, lookupFailed: isError };
}

export const MessageSchemaInfo = ({ payload, testId }: { payload: Payload; testId?: string }) => (
  <SchemaInfo payload={payload} testId={testId} {...useSchemaSubject(payload)} />
);

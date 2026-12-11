/**
 * Copyright 2026 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { Link as RouterLink } from '@tanstack/react-router';
import { Badge } from 'components/redpanda-ui/components/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from 'components/redpanda-ui/components/table';
import { Link } from 'components/redpanda-ui/components/typography';
import { isNonEmptyString } from 'utils/string-utils';

import type { Payload, TopicMessage } from '../../../../../state/rest-interfaces';
import {
  describeRecordLocator,
  SchemaGuid,
  SUBJECT_LOOKUP_FAILED,
  UNKNOWN_SUBJECT,
  useSchemaSubject,
} from '../../message-schema-info';

type SchemaRowProps = {
  part: string;
  payload: Payload;
  showGuid: boolean;
  testId: string;
};

const SchemaRow = ({ part, payload, showGuid, testId }: SchemaRowProps) => {
  const { subject, lookupFailed } = useSchemaSubject(payload);
  const noSubject = lookupFailed ? SUBJECT_LOOKUP_FAILED : UNKNOWN_SUBJECT;
  const locator = describeRecordLocator(payload);
  const { schemaGuid } = payload;
  return (
    <TableRow testId={testId}>
      <TableCell weight="medium">{part}</TableCell>
      <TableCell>
        {subject ? (
          <Link
            as={RouterLink}
            params={{ subjectName: encodeURIComponent(subject.subject) }}
            search={{ version: String(subject.version) }}
            to="/schema-registry/subjects/$subjectName"
          >
            {subject.subject}
          </Link>
        ) : (
          noSubject
        )}
      </TableCell>
      <TableCell>{subject?.version}</TableCell>
      <TableCell>{payload.schemaId}</TableCell>
      <TableCell>
        {locator === undefined ? null : (
          <Badge size="sm" tone={isNonEmptyString(schemaGuid) ? 'informative' : 'default'} variant="subtle">
            {locator}
          </Badge>
        )}
      </TableCell>
      {showGuid ? (
        <TableCell>{isNonEmptyString(schemaGuid) ? <SchemaGuid guid={schemaGuid} /> : null}</TableCell>
      ) : null}
    </TableRow>
  );
};

/** The schemas that decoded the key and the value. Shows nothing for a record without a schema. */
export const MessageSchemaTable = ({ msg }: { msg: TopicMessage }) => {
  const rows = [
    { part: 'Key', payload: msg.key, testId: 'message-key-schema' },
    { part: 'Value', payload: msg.value, testId: 'message-value-schema' },
  ].filter((row) => row.payload.schemaId > 0);
  if (rows.length === 0) {
    return null;
  }
  // The GUID column shows only when a record carries a GUID.
  const showGuid = rows.some((row) => Boolean(row.payload.schemaGuid));

  return (
    <div className="flex flex-col gap-2">
      <div className="text-body-lg font-semibold">Schemas</div>
      <Table size="sm" testId="message-schemas">
        <TableHeader>
          <TableRow>
            <TableHead>Part</TableHead>
            <TableHead>Subject</TableHead>
            <TableHead>Version</TableHead>
            <TableHead>Schema ID</TableHead>
            <TableHead>Record carries</TableHead>
            {showGuid ? <TableHead>GUID</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <SchemaRow key={row.part} showGuid={showGuid} {...row} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
};

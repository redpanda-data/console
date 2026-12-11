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

import type React from 'react';

import { MessageSchemaTable } from './message-schema-table';
import type { TopicMessage } from '../../../../../state/rest-interfaces';
import { numberToThousandsString } from '../../../../../utils/tsx-utils';
import { prettyBytes, titleCase } from '../../../../../utils/utils';

export const MessageMetaData = (props: { msg: TopicMessage }) => {
  const msg = props.msg;
  const data: Record<string, React.ReactNode> = {
    Partition: msg.partitionID,
    Offset: numberToThousandsString(msg.offset),
    Key: msg.key.isPayloadNull ? 'Null' : `${titleCase(msg.key.encoding ?? 'unknown')} (${prettyBytes(msg.key.size)})`,
    Value: msg.value.isPayloadNull
      ? 'Null'
      : `${titleCase(msg.value.encoding ?? 'unknown')} (${prettyBytes(msg.value.size)})`,
    Headers: msg.headers.length > 0 ? `${msg.headers.length}` : 'No headers set',
    Compression: msg.compression,
    Transactional: msg.isTransactional ? 'true' : 'false',
  };

  return (
    <div className="my-6 flex flex-col gap-6">
      <div className="flex gap-10">
        {Object.entries(data).map(([k, v]) => (
          <div className="flex flex-col gap-1.5" key={k}>
            <div className="text-body-lg font-semibold">{k}</div>
            <div className="text-body">{v}</div>
          </div>
        ))}
      </div>
      <MessageSchemaTable msg={msg} />
    </div>
  );
};

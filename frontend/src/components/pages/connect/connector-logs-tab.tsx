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

import { useLogMessages } from 'hooks/use-log-messages';
import { isFilterMatch } from 'utils/message-table-helpers';
import 'components/legacy-layout.css';
import { useMemo, useState } from 'react';

import { api, type MessageSearch, type MessageSearchRequest } from '../../../state/backend-api';
import type { ConnectClusterStore } from '../../../state/connect/state';
import type { Topic, TopicMessage } from '../../../state/rest-interfaces';
import type { ClusterConnectorInfo } from '../../../types/kafka-connect';
import { TimestampDisplay } from '../../../utils/tsx-utils';
import { SearchInput } from '../../misc/search-input';
import './helper';
import { ChevronDownIcon, ChevronRightIcon } from 'components/icons';
import { Button } from 'components/redpanda-ui/components/button';
import {
  DataTable,
  type DataTableColumnDef,
  DataTableColumnHeader,
} from 'components/redpanda-ui/components/data-table';

import { Section } from '../../misc/section';
import { ExpandedMessage } from '../topics/Tab.Messages/message-display/expanded-message';
import { MessagePreview } from '../topics/Tab.Messages/message-display/message-preview';

// Stable identity keeps an expanded row on its message when the list is filtered or refreshed.
const LOGS_TABLE_OPTIONS = {
  enableHiding: false,
  initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  getRowId: (message: TopicMessage) => `${message.partitionID}-${message.offset}`,
};

export const LOGS_TOPIC_NAME = '__redpanda.connectors_logs';
function useLogMessageColumns(topic: Topic | undefined): DataTableColumnDef<TopicMessage>[] {
  // Memoised: a new columns array per render makes the table re-create every header and cell, which
  // this tab would do every 200 ms while logs stream (the sort menu could never stay open).
  return useMemo(
    () => [
      // The Registry DataTable renders no expander column for `subComponent`.
      {
        id: 'expander',
        enableSorting: false,
        cell: ({ row }) =>
          row.getCanExpand() ? (
            <Button
              aria-expanded={row.getIsExpanded()}
              aria-label={row.getIsExpanded() ? 'Collapse row' : 'Expand row'}
              onClick={row.getToggleExpandedHandler()}
              size="icon-xs"
              variant="ghost"
            >
              {row.getIsExpanded() ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
            </Button>
          ) : null,
      },
      {
        id: 'timestamp',
        header: ({ column }) => <DataTableColumnHeader column={column} title="Timestamp" />,
        accessorKey: 'timestamp',
        cell: ({
          row: {
            original: { timestamp },
          },
        }) => (
          <span className="whitespace-nowrap">
            <TimestampDisplay format="default" unixEpochMillisecond={timestamp} />
          </span>
        ),
      },
      {
        id: 'value',
        header: 'Value',
        accessorKey: 'value',
        // A decoded preview; sorting the raw value means nothing.
        enableSorting: false,
        // The Registry DataTable ignores column sizes; a viewport-wide max-content hands this column the slack.
        cell: ({ row: { original } }) => (
          <div className="w-screen max-w-full">
            <MessagePreview
              isCompactTopic={topic ? topic.cleanupPolicy.includes('compact') : false}
              msg={original}
              previewFields={() => []}
            />
          </div>
        ),
      },
    ],
    [topic]
  );
}

export const LogsTab = (p: {
  clusterName: string;
  connectClusterStore: ConnectClusterStore;
  connector: ClusterConnectorInfo;
}) => {
  const topic = api.topics?.find((x) => x.topicName === LOGS_TOPIC_NAME);
  const { messages, isComplete, loadLargeMessage, refresh } = useLogMessages(
    LOGS_TOPIC_NAME,
    p.connector.name,
    executeMessageSearch
  );
  const [logsQuickSearch, setLogsQuickSearch] = useState('');
  const messageTableColumns = useLogMessageColumns(topic);

  const filteredMessages = messages.filter((x) => {
    if (!logsQuickSearch) {
      return true;
    }
    return isFilterMatch(logsQuickSearch, x);
  });

  return (
    <>
      <div className="my-4">The logs below are for the last three hours.</div>

      <Section className="min-w-[800px]">
        <div className="mb-6 flex">
          <SearchInput
            containerClassName="w-[230px]"
            onChange={setLogsQuickSearch}
            placeholder="Search..."
            value={logsQuickSearch}
          />
          <div className="ml-auto">
            <Button onClick={refresh} variant="outline">
              Refresh logs
            </Button>
          </div>
        </div>

        <DataTable<TopicMessage>
          columns={messageTableColumns}
          data={filteredMessages}
          emptyText="No messages"
          isLoading={!isComplete}
          pagination={filteredMessages.length > 0}
          subComponent={({ row: { original } }) => (
            <ExpandedMessage
              loadLargeMessage={() => loadLargeMessage(original.partitionID, original.offset)}
              msg={original}
            />
          )}
          tableOptions={LOGS_TABLE_OPTIONS}
        />
      </Section>
    </>
  );
};

function executeMessageSearch(search: MessageSearch, request: MessageSearchRequest) {
  try {
    return search.startSearch(request).catch((error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      // biome-ignore lint/suspicious/noConsole: intentional console usage
      console.error(`error in connectorLogsMessageSearch: ${msg}`);
      return [];
    });
  } catch (error: unknown) {
    // biome-ignore lint/suspicious/noConsole: intentional console usage
    console.error(`error in connectorLogsMessageSearch: ${error instanceof Error ? error.message : String(error)}`);
    return Promise.resolve([]);
  }
}

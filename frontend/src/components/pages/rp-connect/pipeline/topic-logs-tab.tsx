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

import { ConnectError } from '@connectrpc/connect';
import { ChevronDownIcon, ChevronRightIcon } from 'components/icons';
import { SearchInput } from 'components/misc/search-input';
import Section from 'components/misc/section';
import { ExpandedMessage } from 'components/pages/topics/Tab.Messages/message-display/expanded-message';
import { MessagePreview } from 'components/pages/topics/Tab.Messages/message-display/message-preview';
import { Button } from 'components/redpanda-ui/components/button';
import {
  DataTable,
  type DataTableColumnDef,
  DataTableColumnHeader,
} from 'components/redpanda-ui/components/data-table';
import { RefreshCcw } from 'lucide-react';
import { PayloadEncoding } from 'protogen/redpanda/api/console/v1alpha1/common_pb';
import type { Pipeline } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, createMessageSearch, type MessageSearch, type MessageSearchRequest } from 'state/backend-api';
import type { TopicMessage } from 'state/rest-interfaces';
import { PartitionOffsetOrigin } from 'state/ui';
import { sanitizeString } from 'utils/filter-helper';
import { isFilterMatch } from 'utils/message-table-helpers';
import { formatToastErrorMessageGRPC, showToast } from 'utils/toast.utils';
import { TimestampDisplay } from 'utils/tsx-utils';
import { encodeBase64 } from 'utils/utils';

// The pipeline logs Redpanda Cloud writes to a topic, for embedded Console without enableNewPipelineLogs.
// The Registry pager owns page and pageSize, where the legacy table seeded them from the URL.
// No column-visibility UI, so hiding is off. `getRowId` keeps an expanded row on its message.
const LOGS_TABLE_OPTIONS = {
  enableHiding: false,
  initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  getRowId: (message: TopicMessage) => `${message.partitionID}-${message.offset}`,
};

/**
 * Streams the last hours of the pipeline's log messages, re-running the search when `refresh` is
 * called, and loads a message's full content on demand.
 */
const PIPELINE_LOGS_TOPIC = '__redpanda.connect.logs';

function usePipelineLogMessages(pipelineId: string) {
  const [logState, setLogState] = useState<{ messages: TopicMessage[]; isComplete: boolean }>({
    messages: [],
    isComplete: false,
  });
  const searchRef = useRef<MessageSearch | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional to force message search to re-run when pipeline.id and refreshCount changes
  useEffect(() => {
    searchRef.current?.stopSearch();
    const search = createMessageSearch();
    searchRef.current = search;
    queueMicrotask(() => setLogState({ messages: [], isComplete: false }));
    executeMessageSearch(search, PIPELINE_LOGS_TOPIC, pipelineId).finally(() => {
      setLogState({ messages: [...search.messages], isComplete: true });
    });
    return () => {
      search.stopSearch();
    };
  }, [refreshCount, pipelineId]);

  useEffect(() => {
    const interval = setInterval(() => {
      const search = searchRef.current;
      if (search) {
        setLogState((prev) => {
          if (prev.messages.length === search.messages.length) {
            return prev;
          }
          return { ...prev, messages: [...search.messages] };
        });
      }
    }, 200);
    return () => clearInterval(interval);
  }, []);

  const loadLargeMessage = useCallback(async (partitionID: number, offset: number) => {
    const search = createMessageSearch();
    const searchReq: MessageSearchRequest = {
      filterInterpreterCode: '',
      maxResults: 1,
      partitionId: partitionID,
      startOffset: offset,
      startTimestamp: 0,
      topicName: searchRef.current?.searchRequest?.topicName ?? '',
      includeRawPayload: true,
      ignoreSizeLimit: true,
      keyDeserializer: PayloadEncoding.UNSPECIFIED,
      valueDeserializer: PayloadEncoding.UNSPECIFIED,
    };
    const loadedMessages = await search.startSearch(searchReq);

    if (loadedMessages && loadedMessages.length === 1) {
      setLogState((prev) => {
        const idx = prev.messages.findIndex((x) => x.partitionID === partitionID && x.offset === offset);
        if (idx === -1) {
          return prev;
        }
        const updated = [...prev.messages];
        updated[idx] = loadedMessages[0];
        return { ...prev, messages: updated };
      });
    } else {
      throw new Error("LoadLargeMessage: Couldn't load the message content, the response was empty");
    }
  }, []);

  return {
    ...logState,
    loadLargeMessage,
    refresh: () => setRefreshCount((c) => c + 1),
  };
}

export const LogsTab = ({ pipeline }: { pipeline: Pipeline }) => {
  const topic = api.topics?.first((x) => x.topicName === PIPELINE_LOGS_TOPIC);

  const { messages, isComplete, loadLargeMessage, refresh } = usePipelineLogMessages(pipeline.id);
  const [logsQuickSearch, setLogsQuickSearch] = useState('');

  const isCompactTopic = topic ? topic.cleanupPolicy.includes('compact') : false;
  const messageTableColumns: DataTableColumnDef<TopicMessage>[] = useMemo(
    () => [
      // `subComponent` renders no affordance of its own, so the expander is explicit.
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
        }) => <TimestampDisplay format="default" unixEpochMillisecond={timestamp} />,
      },
      {
        id: 'value',
        header: 'Value',
        accessorKey: 'value',
        // The cell renders a decoded preview, so the raw value is not worth sorting.
        enableSorting: false,
        // The Registry DataTable ignores column sizes.
        cell: ({ row: { original } }) => (
          <div className="w-screen max-w-full">
            <MessagePreview isCompactTopic={isCompactTopic} msg={original} previewFields={() => []} />
          </div>
        ),
      },
    ],
    [isCompactTopic]
  );

  const renderSubComponent = useCallback(
    ({ row: { original } }: { row: { original: TopicMessage } }) => (
      <ExpandedMessage
        loadLargeMessage={() => loadLargeMessage(original.partitionID, original.offset)}
        msg={original}
      />
    ),
    [loadLargeMessage]
  );

  const filteredMessages = useMemo(
    () =>
      messages.filter((x) => {
        if (!logsQuickSearch) {
          return true;
        }
        return isFilterMatch(logsQuickSearch, x);
      }),
    [messages, logsQuickSearch]
  );

  return (
    <>
      <div className="my-4">The logs below are for the last five hours.</div>

      <Section className="min-w-[800px] overflow-y-auto">
        <div className="mb-6 flex items-center justify-between gap-2">
          <SearchInput
            containerClassName="w-[230px]"
            onChange={setLogsQuickSearch}
            placeholder="Search..."
            value={logsQuickSearch}
          />
          <Button onClick={refresh} size="icon" variant="ghost">
            <RefreshCcw />
          </Button>
        </div>

        <DataTable<TopicMessage>
          columns={messageTableColumns}
          // No pager under the loading or empty row.
          data={filteredMessages}
          emptyText="No messages"
          getRowCanExpand={() => true}
          isLoading={!isComplete && messages.length === 0}
          pagination={filteredMessages.length > 0}
          sorting
          // todo: message rendering should be extracted from TopicMessagesTab into a standalone component, in its own folder,
          //       to make it clear that it does not depend on other functinoality from TopicMessagesTab
          subComponent={renderSubComponent}
          tableOptions={LOGS_TABLE_OPTIONS}
        />
      </Section>
    </>
  );
};

function executeMessageSearch(search: MessageSearch, topicName: string, pipelineId: string) {
  const filterCode: string = `return key == "${pipelineId}";`;

  const lastXHours = 5;
  const startTime = new Date();
  startTime.setHours(startTime.getHours() - lastXHours);

  const request = {
    topicName,
    partitionId: -1,

    startOffset: PartitionOffsetOrigin.Timestamp,
    startTimestamp: startTime.getTime(),
    maxResults: 1000,
    filterInterpreterCode: encodeBase64(sanitizeString(filterCode)),
    includeRawPayload: false,

    keyDeserializer: PayloadEncoding.UNSPECIFIED,
    valueDeserializer: PayloadEncoding.UNSPECIFIED,
  } as MessageSearchRequest;

  try {
    return search.startSearch(request);
  } catch (error) {
    const connectError = ConnectError.from(error);
    showToast({
      status: 'error',
      title: formatToastErrorMessageGRPC({ error: connectError, action: 'search', entity: 'pipeline logs' }),
    });
    return Promise.resolve([]);
  }
}

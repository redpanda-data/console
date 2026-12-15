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
import { Link } from '@tanstack/react-router';
import { AlertIcon, ChevronDownIcon, ChevronRightIcon } from 'components/icons';
import { Alert, AlertDescription } from 'components/redpanda-ui/components/alert';
import { Button } from 'components/redpanda-ui/components/button';
import {
  DataTable,
  type DataTableColumnDef,
  DataTableColumnHeader,
} from 'components/redpanda-ui/components/data-table';
import { useLogMessages } from 'hooks/use-log-messages';
import { RefreshCcw } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { toast as sonnerToast } from 'sonner';
import { asyncEvent } from 'utils/async-event';
import { formatToastErrorMessageGRPC, reportActionError, showToast } from 'utils/toast.utils';

import { openDeleteModal } from './modals';
import { PipelineStatus } from './pipelines-list';
import { cpuToTasks } from './tasks';
import {
  type Pipeline,
  type Pipeline_Resources,
  Pipeline_State,
} from '../../../protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { appGlobal } from '../../../state/app-global';
import { api, type MessageSearch, type MessageSearchRequest, pipelinesApi } from '../../../state/backend-api';
import type { TopicMessage } from '../../../state/rest-interfaces';
import { arrayFirst } from '../../../utils/array-utils';
import { isFilterMatch } from '../../../utils/message-table-helpers';
import { nonzeroNumber } from '../../../utils/number-utils';
import { DefaultSkeleton, quickTable, TimestampDisplay } from '../../../utils/tsx-utils';
import { decodeURIComponentPercents, delay } from '../../../utils/utils';
import { PageContent } from '../../misc/page-content';
import { PipelinesYamlEditor } from '../../misc/pipelines-yaml-editor';
import { SearchInput } from '../../misc/search-input';
import { Section } from '../../misc/section';
import { Tabs } from '../../misc/tabs/tabs';
import { PageComponent, type PageInitHelper } from '../page';
import { ExpandedMessage } from '../topics/Tab.Messages/message-display/expanded-message';
import { MessagePreview } from '../topics/Tab.Messages/message-display/message-preview';

class RpConnectPipelinesDetails extends PageComponent<{
  pipelineId: string;
}> {
  initPage(p: PageInitHelper): void {
    const pipelineId = decodeURIComponentPercents(this.props.pipelineId);
    const pipeline = pipelinesApi.pipelines?.find((x) => x.id === pipelineId);
    p.title = pipeline?.displayName ?? pipelineId;
    p.addBreadcrumb('Redpanda Connect', '/connect-clusters');
    p.addBreadcrumb(pipelineId, `/rp-connect/${pipelineId}`);

    this.refreshData(true);
    appGlobal.onRefresh = () => this.refreshData(true);
  }

  refreshData(_force: boolean) {
    pipelinesApi.refreshPipelines(_force).catch(reportActionError);
  }

  render() {
    if (!pipelinesApi.pipelines) {
      return DefaultSkeleton;
    }
    const pipelineId = decodeURIComponentPercents(this.props.pipelineId);
    const pipeline = arrayFirst(pipelinesApi.pipelines, (x) => x.id === pipelineId);
    if (!pipeline) {
      return DefaultSkeleton;
    }

    return <RpConnectPipelinesDetailsContent pipeline={pipeline} pipelineId={pipelineId} />;
  }
}

export { RpConnectPipelinesDetails };

const RpConnectPipelinesDetailsContent = ({ pipeline, pipelineId }: { pipeline: Pipeline; pipelineId: string }) => {
  const [isChangingPauseState, setIsChangingPauseState] = useState(false);

  const isStopped = pipeline.state === Pipeline_State.STOPPED;
  const isTransitioningState = pipeline.state === Pipeline_State.STARTING || pipeline.state === Pipeline_State.STOPPING;

  const error = pipeline.status?.error;

  return (
    <PageContent>
      <div className="my-4">
        {quickTable(
          [
            { key: 'ID', value: pipeline.id },
            { key: 'Name', value: pipeline.displayName },
            { key: 'Description', value: pipeline.description ?? '' },
            { key: 'Status', value: <PipelineStatus status={pipeline.state} /> },
            { key: 'Resources', value: <PipelineResources resources={pipeline.resources} /> },
            ...(pipeline.url ? [{ key: 'URL', value: pipeline.url }] : []),
          ],
          { gapHeight: '.5rem', keyClassName: 'font-semibold' }
        )}
      </div>

      <div className="mb-4 flex gap-4">
        <Link params={{ pipelineId }} to="/rp-connect/$pipelineId/edit">
          <Button variant="primary">Edit</Button>
        </Link>

        <Button
          // `isLoading` hides the label, so the button needs its own name.
          aria-label={isStopped ? 'Start' : 'Stop'}
          disabled={isChangingPauseState || isTransitioningState}
          isLoading={isChangingPauseState}
          onClick={asyncEvent(async () => {
            setIsChangingPauseState(true);
            try {
              if (isStopped) {
                await pipelinesApi.startPipeline(pipeline.id);
              } else {
                await pipelinesApi.stopPipeline(pipeline.id);
              }
              showToast({ status: 'success', duration: 4000, title: `Pipeline ${isStopped ? 'started' : 'stopped'}` });
              // Watching owns its lifetime; failures remain visible without keeping the action pending.
              watchPipelineUpdates(pipeline.id).catch(reportActionError);
            } catch (pauseStateError) {
              showToast({
                status: 'error',
                title: `Failed to ${isStopped ? 'start' : 'stop'} pipeline`,
                description: String(pauseStateError),
              });
            } finally {
              setIsChangingPauseState(false);
            }
          }, reportActionError)}
          variant="outline"
        >
          {isStopped ? 'Start' : 'Stop'}
        </Button>
        <Button
          onClick={() => {
            openDeleteModal(
              pipeline.displayName,
              asyncEvent(async () => {
                try {
                  await pipelinesApi.deletePipeline(pipeline.id);
                  showToast({ status: 'success', duration: 4000, title: 'Pipeline deleted' });
                  pipelinesApi.refreshPipelines(true).catch(reportActionError);
                  appGlobal.historyPush('/connect-clusters');
                } catch (deleteError) {
                  showToast({ status: 'error', title: 'Failed to delete pipeline', description: String(deleteError) });
                }
              }, reportActionError)
            );
          }}
          variant="destructive-outline"
        >
          Delete
        </Button>
      </div>

      {/* The Registry Alert renders its own icon; AlertDescription is a grid. */}
      {Boolean(error) && (
        <Alert icon={<AlertIcon />} variant="destructive">
          <AlertDescription>
            <div>{error}</div>
          </AlertDescription>
        </Alert>
      )}

      <Tabs
        tabs={[
          {
            key: 'config',
            title: 'Configuration',
            content: <PipelineEditor pipeline={pipeline} />,
          },
          {
            key: 'logs',
            title: 'Logs',
            content: <LogsTab pipeline={pipeline} />,
          },
        ]}
      />
    </PageContent>
  );
};

// Back-off between polls while a started or stopped pipeline settles.
const PIPELINE_TRANSITION_POLL_DELAYS = [200, 400, 1000, 1000, 1000, 5000];

/**
 * Refreshes the pipeline list until the pipeline leaves its starting/stopping state, or is gone. Each
 * poll backs off from the previous one and inspects only the list it refreshed.
 */
async function watchPipelineUpdates(pipelineId: string, attempt = 0): Promise<void> {
  let currentAttempt = attempt;
  while (true) {
    // biome-ignore lint/performance/noAwaitInLoops: Polls back off in order while the same pipeline transition is pending.
    await delay(PIPELINE_TRANSITION_POLL_DELAYS[Math.min(PIPELINE_TRANSITION_POLL_DELAYS.length - 1, currentAttempt)]);
    // Inspect only the list produced by this completed refresh.
    await pipelinesApi.refreshPipelines(true);
    const pipeline = pipelinesApi.pipelines?.find((entry) => entry.id === pipelineId);
    if (!pipeline || (pipeline.state !== Pipeline_State.STARTING && pipeline.state !== Pipeline_State.STOPPING)) {
      return;
    }
    currentAttempt++;
  }
}

const PipelineEditor = (p: { pipeline: Pipeline }) => {
  const { pipeline } = p;

  return (
    <div>
      <div className="mt-4 flex h-[400px]">
        <PipelinesYamlEditor
          defaultPath="config.yaml"
          language="yaml"
          options={{
            readOnly: true,
          }}
          path="config.yaml"
          value={pipeline.configYaml}
        />
      </div>
    </div>
  );
};

// The Registry pager owns page and pageSize, where the legacy table seeded them from the URL.
// No column-visibility UI, so hiding is off. `getRowId` keeps an expanded row on its message.
const LOGS_TABLE_OPTIONS = {
  enableHiding: false,
  initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  getRowId: (message: TopicMessage) => `${message.partitionID}-${message.offset}`,
};

const PIPELINE_LOGS_TOPIC = '__redpanda.connect.logs';

export const LogsTab = ({ pipeline }: { pipeline: Pipeline }) => {
  const topic = api.topics?.find((x) => x.topicName === PIPELINE_LOGS_TOPIC);
  const { messages, isComplete, loadLargeMessage, refresh } = useLogMessages(
    PIPELINE_LOGS_TOPIC,
    pipeline.id,
    executeMessageSearch
  );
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
    ({
      row: { original },
    }: {
      row: {
        original: TopicMessage;
      };
    }) => (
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

function executeMessageSearch(search: MessageSearch, request: MessageSearchRequest) {
  try {
    return search.startSearch(request);
  } catch (error) {
    const connectError = ConnectError.from(error);
    sonnerToast.error(formatToastErrorMessageGRPC({ error: connectError, action: 'search', entity: 'pipeline logs' }));
    return Promise.resolve([]);
  }
}

export const PipelineResources = (p: { resources?: Pipeline_Resources }) => {
  const r = p.resources;

  if (!r) {
    return 'Not set';
  }
  const tasks = cpuToTasks(r.cpuShares);
  return (
    <div className="flex gap-4">
      {nonzeroNumber(tasks) ?? '-'} Compute Units ({r.cpuShares} CPU / {r.memoryShares} Memory)
    </div>
  );
};

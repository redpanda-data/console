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

import { ChevronDownIcon, ChevronRightIcon } from 'components/icons';
import { Button } from 'components/redpanda-ui/components/button';
import {
  DataTable,
  type DataTableColumnDef,
  DataTableColumnHeader,
} from 'components/redpanda-ui/components/data-table';
import { Fragment, useMemo, useState } from 'react';
import { showToast } from 'utils/toast.utils';

import { openDeleteModal } from './modals';
import { PartitionStatus } from './transforms-list';
import { useLogMessages } from '../../../hooks/use-log-messages';
import {
  type PartitionTransformStatus,
  PartitionTransformStatus_PartitionStatus,
  type TransformMetadata,
} from '../../../protogen/redpanda/api/dataplane/v1/transform_pb';
import { appGlobal } from '../../../state/app-global';
import { api, transformsApi } from '../../../state/backend-api';
import type { TopicMessage } from '../../../state/rest-interfaces';
import { isFilterMatch } from '../../../utils/message-table-helpers';
import { DefaultSkeleton, quickTable, TimestampDisplay } from '../../../utils/tsx-utils';
import { decodeURIComponentPercents } from '../../../utils/utils';
import { DEFAULT_TABLE_PAGE_SIZE } from '../../constants';
import { LogsError } from '../../misc/logs-error';
import PageContent from '../../misc/page-content';
import { SearchInput } from '../../misc/search-input';
import Section from '../../misc/section';
import Tabs from '../../misc/tabs/tabs';
import { PageComponent, type PageInitHelper } from '../page';
import { ExpandedMessage } from '../topics/Tab.Messages/message-display/expanded-message';
import { MessagePreview } from '../topics/Tab.Messages/message-display/message-preview';

class TransformDetails extends PageComponent<{ transformName: string }> {
  private isOnPage = false;

  initPage(p: PageInitHelper): void {
    const transformName = decodeURIComponentPercents(this.props.transformName);
    p.title = transformName;
    p.addBreadcrumb('Transforms', '/transforms');
    p.addBreadcrumb(transformName, `/transforms/${transformName}`, undefined, {
      canBeCopied: true,
      canBeTruncated: true,
    });

    this.refreshData(true);
    appGlobal.onRefresh = () => this.refreshData(true);
  }

  componentDidMount() {
    super.componentDidMount();
    this.isOnPage = true;
  }

  componentWillUnmount() {
    super.componentWillUnmount();
    this.isOnPage = false;
  }

  refreshData(force: boolean) {
    transformsApi.refreshTransforms(force);
  }

  /** The user can move on to another page, or another transform, while a request runs. */
  isShowing(transformName: string) {
    return this.isOnPage && decodeURIComponentPercents(this.props.transformName) === transformName;
  }

  render() {
    if (!transformsApi.transforms) {
      return DefaultSkeleton;
    }
    if (transformsApi.transforms.length === 0) {
      appGlobal.historyReplace('/transforms-setup');
      return null;
    }

    const transformName = decodeURIComponentPercents(this.props.transformName);
    const transform = transformsApi.transformDetails.get(transformName);
    if (!transform) {
      return DefaultSkeleton;
    }

    return (
      <PageContent>
        <div>
          <Button
            className="mt-2"
            onClick={() =>
              openDeleteModal(transformName, () => {
                transformsApi
                  .deleteTransform(transformName)
                  .then(() => {
                    showToast({
                      status: 'success',
                      duration: 4000,
                      title: 'Transform deleted',
                    });
                    transformsApi.refreshTransforms(true);
                    // This page has nothing left to show. Replace it so Back does not return here.
                    if (this.isShowing(transformName)) {
                      appGlobal.historyReplace('/transforms');
                    }
                  })
                  .catch((err) => {
                    showToast({
                      status: 'error',
                      title: 'Failed to delete transform',
                      description: String(err),
                    });
                  });
              })
            }
            variant="destructive-outline"
          >
            Delete
          </Button>
        </div>

        <Tabs
          tabs={[
            { key: 'overview', title: <>Overview</>, content: <OverviewTab transform={transform} /> },
            { key: 'logs', title: <>Logs</>, content: <LogsTab transform={transform} /> },
          ]}
        />
      </PageContent>
    );
  }
}
export default TransformDetails;

// Legacy table parity: 50 rows a page, pager only past that. No column-visibility UI, so hiding is off.
const TABLE_OPTIONS = {
  enableHiding: false,
  initialState: { pagination: { pageIndex: 0, pageSize: DEFAULT_TABLE_PAGE_SIZE } },
};
// Stable identity keeps an expanded row on its message when the list is filtered or refreshed.
const LOGS_TABLE_OPTIONS = {
  enableHiding: false,
  initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  getRowId: (message: TopicMessage) => `${message.partitionID}-${message.offset}`,
};

const partitionStatusColumns: DataTableColumnDef<PartitionTransformStatus>[] = [
  {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Partition" />,
    accessorKey: 'partitionId',
  },
  {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Node" />,
    accessorKey: 'brokerId',
  },
  {
    id: 'status',
    header: 'Status',
    cell: ({ row: { original: r } }) => <PartitionStatus status={r.status} />,
  },
  {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lag" />,
    accessorKey: 'lag',
  },
];

const OverviewTab = (p: { transform: TransformMetadata }) => {
  let overallStatus: React.ReactNode;
  if (p.transform.statuses.all((x) => x.status === PartitionTransformStatus_PartitionStatus.RUNNING)) {
    overallStatus = <PartitionStatus status={PartitionTransformStatus_PartitionStatus.RUNNING} />;
  } else {
    // biome-ignore lint/style/noNonNullAssertion: not touching to avoid breaking code during migration
    const partitionTransformStatus = p.transform.statuses.first(
      (x) => x.status !== PartitionTransformStatus_PartitionStatus.RUNNING
    )!;
    overallStatus = <PartitionStatus status={partitionTransformStatus.status} />;
  }

  return (
    <>
      <div className="my-6">
        {quickTable(
          [
            { key: 'Status', value: overallStatus },
            { key: 'Input topic', value: p.transform.inputTopicName },
            {
              key: 'Output topics',
              value: (
                <>
                  {p.transform.outputTopicNames
                    .map((x) => <Fragment key={x}>{x}</Fragment>)
                    .genericJoin(() => (
                      <br />
                    ))}
                </>
              ),
            },
            // { key: '', value: p.transform.environmentVariables }
          ],
          {
            keyStyle: { fontWeight: 600, verticalAlign: 'baseline' },
            keyAlign: 'left',
            gapHeight: '.5rem',
            gapWidth: '4rem',
          }
        )}
      </div>
      <div className="max-w-[35rem]">
        <DataTable<PartitionTransformStatus>
          columns={partitionStatusColumns}
          data={p.transform.statuses}
          pagination={p.transform.statuses.length > DEFAULT_TABLE_PAGE_SIZE}
          sorting
          tableOptions={TABLE_OPTIONS}
        />
      </div>
    </>
  );
};

const TRANSFORM_LOGS_TOPIC = '_redpanda.transform_logs';

const LogsTab = (p: { transform: TransformMetadata }) => {
  const topic = api.topics?.first((x) => x.topicName === TRANSFORM_LOGS_TOPIC);
  const { messages, isComplete, error, refresh, loadLargeMessage } = useLogMessages(
    TRANSFORM_LOGS_TOPIC,
    p.transform.name
  );
  const [logsQuickSearch, setLogsQuickSearch] = useState('');

  const messageTableColumns: DataTableColumnDef<TopicMessage>[] = useMemo(
    () => [
      // `subComponent` renders no affordance of its own, so the expander is explicit.
      // The Registry only sets aria-expanded on the row, and only for `expandRowByClick`, so it goes here.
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
        header: 'Value',
        // The cell renders a decoded preview; sorting the raw value was never meaningful.
        enableSorting: false,
        accessorKey: 'value',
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

  const filteredMessages = messages.filter((x) => {
    if (!logsQuickSearch) {
      return true;
    }
    return isFilterMatch(logsQuickSearch, x);
  });

  return (
    <>
      <div className="my-4">The logs below are for the last five hours.</div>
      <LogsError message={error} />

      <Section className="min-w-[800px]">
        <div className="mb-6 flex">
          <SearchInput
            containerClassName="w-[230px]"
            onChange={setLogsQuickSearch}
            placeholder="Search..."
            value={logsQuickSearch}
          />
          <Button className="ml-auto" onClick={refresh} variant="outline">
            Refresh logs
          </Button>
        </div>

        <DataTable<TopicMessage>
          columns={messageTableColumns}
          // No pager under the loading or empty row.
          data={filteredMessages}
          emptyText="No messages"
          isLoading={!isComplete && messages.length === 0}
          pagination={filteredMessages.length > 0}
          sorting
          // todo: message rendering should be extracted from TopicMessagesTab into a standalone component, in its own folder,
          //       to make it clear that it does not depend on other functinoality from TopicMessagesTab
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

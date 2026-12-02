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

import ErrorResult from 'components/misc/error-result';
import { Badge } from 'components/redpanda-ui/components/badge';
import {
  DataTable,
  type DataTableColumnDef,
  DataTableColumnHeader,
} from 'components/redpanda-ui/components/data-table';
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/redpanda-ui/components/tooltip';
import { InlineCode, Link } from 'components/redpanda-ui/components/typography';
import { WaitingRedpanda } from 'components/redpanda-ui/components/waiting-redpanda';
import { Component, type FunctionComponent, useCallback, useMemo, useState } from 'react';
import { useKafkaConnectConnectorsQuery } from 'react-query/api/kafka-connect';
import { docsLinks } from 'utils/docs-links';
import { closeToast, showToast } from 'utils/toast.utils';

import {
  ConnectorClass,
  ConnectorsColumn,
  errIcon,
  mr05,
  NotConfigured,
  OverviewStatisticsCard,
  TaskState,
  TasksColumn,
} from './helper';
import { isEmbedded, isServerless } from '../../../config';
import { appGlobal } from '../../../state/app-global';
import { api } from '../../../state/backend-api';
import type { ClusterConnectorInfo, ClusterConnectors, ClusterConnectorTaskInfo } from '../../../state/rest-interfaces';
import { useSupportedFeaturesStore } from '../../../state/supported-features';
import { uiSettings } from '../../../state/ui';
import { DefaultSkeleton } from '../../../utils/tsx-utils';
import { DEFAULT_TABLE_PAGE_SIZE } from '../../constants';
import PageContent from '../../misc/page-content';
import SearchBar from '../../misc/search-bar';
import Section from '../../misc/section';
import Tabs, { type Tab } from '../../misc/tabs/tabs';
import { PageComponent, type PageInitHelper } from '../page';
import { PipelineListPage } from '../rp-connect/pipeline/list';
import { RedpandaConnectIntro } from '../rp-connect/redpanda-connect-intro';

const CONNECT_CLUSTERS_ERROR_TOAST_ID = 'connect-clusters-load-error';

// Legacy table parity: 50 rows a page, pager only past that. No column-visibility UI, so hiding is off.
const TABLE_OPTIONS = {
  enableHiding: false,
  initialState: { pagination: { pageIndex: 0, pageSize: DEFAULT_TABLE_PAGE_SIZE } },
};

const ConnectView = {
  KafkaConnect: 'kafka-connect',
  RedpandaConnect: 'redpanda-connect',
  RedpandaConnectSecret: 'redpanda-connect-secret',
} as const;

type ConnectView = (typeof ConnectView)[keyof typeof ConnectView];

/**
 * The Redpanda Connect Secret Manager introduces a new tab in Redpanda Connect.
 * this logic determines which tab should be opened based on the `defaultTab`
 * query parameter in the URL.
 */
const getDefaultView = (defaultView: string): { initialTab: ConnectView; redpandaConnectTab: ConnectView } => {
  const showKafkaTab = { initialTab: ConnectView.KafkaConnect, redpandaConnectTab: ConnectView.RedpandaConnect };
  const showRedpandaConnectTab = {
    initialTab: ConnectView.RedpandaConnect,
    redpandaConnectTab: ConnectView.RedpandaConnect,
  };

  switch (defaultView) {
    case 'kafka-connect':
      return showKafkaTab;
    case 'redpanda-connect':
      return showRedpandaConnectTab;
    case 'redpanda-connect-secret':
      return { initialTab: ConnectView.RedpandaConnect, redpandaConnectTab: ConnectView.RedpandaConnectSecret };
    default:
      return showRedpandaConnectTab;
  }
};

const WrapKafkaConnectOverview: FunctionComponent<{
  matchedPath: string;
  defaultTab?: ConnectView;
}> = (props) => {
  const { data: kafkaConnectors, isLoading: isLoadingKafkaConnectors } = useKafkaConnectConnectorsQuery();

  const isKafkaConnectEnabled = kafkaConnectors?.isConfigured === true;
  const hasPipelinesApi = useSupportedFeaturesStore((s) => s.pipelinesApi);
  // Before endpoint compatibility loads, every service reads as supported.
  const endpointsLoaded = useSupportedFeaturesStore((s) => s.endpointCompatibility !== null);

  return (
    <KafkaConnectOverview
      defaultView={props.defaultTab ?? ''}
      endpointsLoaded={endpointsLoaded}
      hasPipelinesApi={hasPipelinesApi}
      isKafkaConnectEnabled={isKafkaConnectEnabled}
      isLoadingKafkaConnectors={isLoadingKafkaConnectors}
      matchedPath={props.matchedPath}
    />
  );
};

class KafkaConnectOverview extends PageComponent<{
  defaultView: string;
  endpointsLoaded: boolean;
  hasPipelinesApi: boolean;
  isKafkaConnectEnabled: boolean;
  isLoadingKafkaConnectors: boolean;
}> {
  initPage(p: PageInitHelper): void {
    p.title = 'Connect';
    p.addBreadcrumb('Connect', '/connect-clusters');

    this.refreshData();
    appGlobal.onRefresh = () => this.refreshData();
  }

  // HTTP errors land in api.connectConnectorsError; this reports requests that fail outright.
  // Auto-refresh retries every few seconds: the id keeps one toast up, and a refresh that gets through closes it.
  refreshData() {
    api.refreshConnectClusters().then(
      () => closeToast(CONNECT_CLUSTERS_ERROR_TOAST_ID),
      (error: unknown) => {
        showToast({
          id: CONNECT_CLUSTERS_ERROR_TOAST_ID,
          status: 'error',
          title: 'Failed to load Kafka Connect clusters',
          description: String(error),
        });
      }
    );
  }

  // Wherever pipelines exist, the new list. Standalone waits for endpoint compatibility to know.
  renderPipelineList() {
    if (!(isEmbedded() || this.props.endpointsLoaded)) {
      return <WaitingRedpanda />;
    }
    return <PipelineListPage defaultTab={getDefaultView(this.props.defaultView).initialTab} />;
  }

  render() {
    // Without pipelines, the Redpanda Connect intro and Kafka Connect tabs.
    if (isEmbedded() || !this.props.endpointsLoaded || this.props.hasPipelinesApi) {
      return this.renderPipelineList();
    }
    if (this.props.isLoadingKafkaConnectors) {
      return <WaitingRedpanda />;
    }
    const tabs = [
      {
        key: ConnectView.RedpandaConnect,
        title: (
          <div className="min-w-[180px]">
            Redpanda Connect{' '}
            <Badge className="ml-2" tone="default" variant="subtle">
              Recommended
            </Badge>
          </div>
        ),
        content: (
          <div className="mb-4 flex flex-col gap-4">
            <div className="text-body">
              {this.props.isKafkaConnectEnabled
                ? 'Redpanda Connect is an alternative to Kafka Connect. Choose from a growing ecosystem of readily available connectors.'
                : 'Redpanda Connect is a data streaming service for building scalable, high-performance data pipelines that drive real-time analytics and actionable business insights. Integrate data across systems with hundreds of prebuilt connectors, change data capture (CDC) capabilities, and YAML-configurable pipelines.'}{' '}
              <Link href={docsLinks.connect.home} rel="noopener noreferrer" target="_blank">
                Learn more
              </Link>
            </div>
            <RedpandaConnectIntro />
          </div>
        ),
      },
      {
        key: ConnectView.KafkaConnect,
        title: <div className="min-w-[180px]">Kafka Connect</div>,
        content: (
          <div className="flex flex-col gap-4">
            <div className="text-body">
              Kafka Connect runs connectors on your own Kafka Connect clusters. These provide a way to integrate your
              Redpanda data with different data systems.{' '}
              <Link href={docsLinks.selfManaged.kafkaConnect} rel="noopener noreferrer" target="_blank">
                Learn more.
              </Link>
            </div>
            <TabKafkaConnect />
          </div>
        ),
      },
    ] as Tab[];

    if (isServerless() || !this.props.isKafkaConnectEnabled) {
      tabs.removeAll((x) => x.key === ConnectView.KafkaConnect);
    }

    return (
      <PageContent>
        {Boolean(this.props.isKafkaConnectEnabled) && (
          <div className="text-body">
            There are two ways to integrate your Redpanda data with data from external systems: Redpanda Connect and
            Kafka Connect.
          </div>
        )}
        {(() => {
          if (tabs.length !== 1) {
            return <Tabs defaultSelectedTabKey={getDefaultView(this.props.defaultView).initialTab} tabs={tabs} />;
          }

          const tabContent = tabs[0].content;
          return typeof tabContent === 'function' ? tabContent() : tabContent;
        })()}
      </PageContent>
    );
  }
}

export default WrapKafkaConnectOverview;

class TabClusters extends Component {
  render() {
    const clusters = api.connectConnectors?.clusters;
    if (clusters === null || clusters === undefined) {
      return null;
    }

    return (
      <DataTable<ClusterConnectors>
        columns={[
          {
            header: 'Cluster',
            accessorKey: 'clusterName',
            cell: ({ row: { original: r } }) => {
              if (r.error) {
                return (
                  <Tooltip delayDuration={150}>
                    <TooltipTrigger
                      render={
                        <span>
                          <span style={mr05}>{errIcon}</span>
                          {r.clusterName}
                        </span>
                      }
                    />
                    <TooltipContent side="top">{r.error}</TooltipContent>
                  </Tooltip>
                );
              }

              return (
                <span
                  className="hoverLink"
                  onClick={() => appGlobal.historyPush(`/connect-clusters/${encodeURIComponent(r.clusterName)}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      appGlobal.historyPush(`/connect-clusters/${encodeURIComponent(r.clusterName)}`);
                    }
                  }}
                  role="button"
                  style={{ display: 'inline-block', width: '100%' }}
                  tabIndex={0}
                >
                  {r.clusterName}
                </span>
              );
            },
          },
          {
            accessorKey: 'clusterAddress',
            header: 'Version',
            cell: ({ row: { original } }) => original.clusterInfo.version,
          },
          {
            accessorKey: 'connectors',
            header: 'Connectors',
            cell: ({ row: { original } }) => <ConnectorsColumn observable={original} />,
          },
          {
            id: 'tasks',
            accessorKey: 'connectors',
            header: 'Tasks',
            cell: ({ row: { original } }) => <TasksColumn observable={original} />,
          },
        ]}
        data={clusters}
        pagination={clusters.length > DEFAULT_TABLE_PAGE_SIZE}
        sorting={false}
        tableOptions={TABLE_OPTIONS}
      />
    );
  }
}

interface ConnectorType extends ClusterConnectorInfo {
  cluster: ClusterConnectors;
}

const TabConnectors = () => {
  const clusters = api.connectConnectors?.clusters;
  const allConnectors: ConnectorType[] = useMemo(
    () => clusters?.flatMap((cluster) => cluster.connectors.map((c) => ({ cluster, ...c }))) ?? [],
    [clusters]
  );

  const [filteredResults, setFilteredResults] = useState<ConnectorType[]>([]);
  const [searchText, setSearchText] = useState(uiSettings.clusterOverview.connectorsList.quickSearch);

  const dataSource = useCallback(() => allConnectors, [allConnectors]);

  const isFilterMatch = useCallback((filter: string, item: ConnectorType): boolean => {
    try {
      const quickSearchRegExp = new RegExp(filter, 'i');
      const nameMatch = item.name.match(quickSearchRegExp) !== null;
      const classMatch = item.class.match(quickSearchRegExp) !== null;
      if (nameMatch) {
        return true;
      }
      return classMatch;
    } catch (_e) {
      return item.name.toLowerCase().includes(filter.toLowerCase());
    }
  }, []);

  const onQueryChanged = useCallback((x: string) => {
    setSearchText(x);
    uiSettings.clusterOverview.connectorsList.quickSearch = x;
  }, []);

  return (
    <div>
      <SearchBar<ConnectorType>
        dataSource={dataSource}
        filterText={searchText}
        isFilterMatch={isFilterMatch}
        onFilteredDataChanged={setFilteredResults}
        onQueryChanged={onQueryChanged}
        placeholderText="Enter search term/regex"
      />
      <DataTable<ConnectorType>
        columns={[
          {
            header: 'Connector',
            accessorKey: 'name',
            cell: ({ row: { original } }) => (
              <Tooltip delayDuration={150}>
                <TooltipTrigger
                  render={
                    <span
                      className="hoverLink"
                      onClick={() =>
                        appGlobal.historyPush(
                          `/connect-clusters/${encodeURIComponent(original.cluster.clusterName)}/${encodeURIComponent(original.name)}`
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          appGlobal.historyPush(
                            `/connect-clusters/${encodeURIComponent(original.cluster.clusterName)}/${encodeURIComponent(original.name)}`
                          );
                        }
                      }}
                      role="button"
                      style={{ display: 'inline-block', width: '100%' }}
                      tabIndex={0}
                    >
                      {original.name}
                    </span>
                  }
                />
                <TooltipContent side="top">{original.name}</TooltipContent>
              </Tooltip>
            ),
          },
          {
            header: 'Class',
            accessorKey: 'class',
            cell: ({ row: { original } }) => <ConnectorClass observable={original} />,
          },
          {
            header: 'Type',
            accessorKey: 'type',
          },
          {
            header: 'State',
            accessorKey: 'state',
            cell: ({ row: { original } }) => <TaskState observable={original} />,
          },
          {
            header: 'Tasks',
            cell: ({ row: { original } }) => <TasksColumn observable={original} />,
          },
          {
            header: 'Cluster',
            cell: ({ row: { original } }) => (
              <InlineCode className="whitespace-nowrap">{original.cluster.clusterName}</InlineCode>
            ),
          },
        ]}
        data={filteredResults}
        pagination={filteredResults.length > DEFAULT_TABLE_PAGE_SIZE}
        sorting={false}
        tableOptions={TABLE_OPTIONS}
      />
    </div>
  );
};

interface TaskType extends ClusterConnectorTaskInfo {
  cluster: ClusterConnectors;
  connector: ConnectorType;
  connectorName: string;
}

// Module-level so the sortable headers keep their identity across the tab's re-renders.
const TASK_COLUMNS: DataTableColumnDef<TaskType>[] = [
  {
    id: 'name',
    header: ({ column }) => <DataTableColumnHeader column={column} title="Connector" />,
    accessorKey: 'connectorName',
    cell: ({ row: { original } }) => (
      // biome-ignore lint/a11y/useKeyWithClickEvents: pre-existing behavior
      // biome-ignore lint/a11y/noStaticElementInteractions: pre-existing behavior
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: pre-existing behavior
      <div
        className="hoverLink text-body wrap-break-word whitespace-break-spaces"
        onClick={() =>
          appGlobal.historyPush(
            `/connect-clusters/${encodeURIComponent(original.cluster.clusterName)}/${encodeURIComponent(original.connectorName)}`
          )
        }
      >
        {original.connectorName}
      </div>
    ),
  },
  {
    id: 'taskId',
    header: ({ column }) => <DataTableColumnHeader column={column} title="Task ID" />,
    accessorKey: 'taskId',
  },
  {
    id: 'state',
    header: ({ column }) => <DataTableColumnHeader column={column} title="State" />,
    accessorKey: 'state',
    cell: ({ row: { original } }) => <TaskState observable={original} />,
  },
  {
    id: 'workerId',
    header: ({ column }) => <DataTableColumnHeader column={column} title="Worker" />,
    accessorKey: 'workerId',
  },
  {
    id: 'cluster',
    // Read off the joined cluster, so there is no accessor to sort on.
    enableSorting: false,
    header: 'Cluster',
    cell: ({ row: { original } }) => (
      <InlineCode className="whitespace-nowrap">{original.cluster.clusterName}</InlineCode>
    ),
  },
];

class TabTasks extends Component {
  render() {
    const clusters = api.connectConnectors?.clusters;
    const allConnectors: ConnectorType[] =
      clusters?.flatMap((cluster) => cluster.connectors.map((c) => ({ cluster, ...c }))) ?? [];
    const allTasks: TaskType[] = allConnectors.flatMap((con) =>
      con.tasks.map((task) => ({
        ...task,
        connector: con,
        cluster: con.cluster,

        connectorName: con.name,
      }))
    );

    return (
      <DataTable<TaskType>
        columns={TASK_COLUMNS}
        data={allTasks}
        pagination={allTasks.length > DEFAULT_TABLE_PAGE_SIZE}
        sorting
        tableOptions={TABLE_OPTIONS}
      />
    );
  }
}

// biome-ignore lint/complexity/noBannedTypes: empty object represents pages with no route params
export const TabKafkaConnect = (_p: {}) => {
  const settings = uiSettings.kafkaConnect;

  if (api.connectConnectorsError) {
    return <ErrorResult error={api.connectConnectorsError} />;
  }
  if (!api.connectConnectors) {
    return DefaultSkeleton;
  }
  if (api.connectConnectors.isConfigured === false) {
    return <NotConfigured />;
  }

  return (
    <div className="flex flex-col gap-3">
      <OverviewStatisticsCard />

      <Section>
        <Tabs onChange={() => settings.selectedTab} selectedTabKey={settings.selectedTab} tabs={connectTabs} />
      </Section>
    </div>
  );
};

const connectTabs: Tab[] = [
  { key: 'clusters', title: 'Clusters', content: <TabClusters /> },
  { key: 'connectors', title: 'Connectors', content: <TabConnectors /> },
  { key: 'tasks', title: 'Tasks', content: <TabTasks /> },
];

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

import { AlertIcon, HourglassIcon, PauseCircleIcon } from 'components/icons';
import { TonedIcon } from 'components/pages/shared/toned-icon';
import { Alert, AlertDescription, AlertTitle } from 'components/redpanda-ui/components/alert';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from 'components/redpanda-ui/components/alert-dialog';
import { Button } from 'components/redpanda-ui/components/button';
import { buttonVariants } from 'components/redpanda-ui/components/button/variants';
import { SimpleCodeBlock } from 'components/redpanda-ui/components/code-block';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from 'components/redpanda-ui/components/dialog';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from 'components/redpanda-ui/components/empty';
import { Popover, PopoverContent, PopoverTrigger } from 'components/redpanda-ui/components/popover';
import { Stat } from 'components/redpanda-ui/components/stat';
import { cn } from 'components/redpanda-ui/lib/utils';
import { type JSX, useState } from 'react';
import { docsLinks } from 'utils/docs-links';
import { showToast } from 'utils/toast.utils';

import { findConnectorMetadata, removeNamespace } from './connector-metadata';
import { errIcon, mr05, okIcon, warnIcon } from './status-styles';
import { isEmbedded } from '../../../config';
import { api } from '../../../state/backend-api';
import {
  type ApiError,
  type ClusterConnectorInfo,
  type ClusterConnectors,
  type ClusterConnectorTaskInfo,
  ConnectorState,
} from '../../../state/rest-interfaces';
import { ZeroSizeWrapper } from '../../../utils/tsx-utils';
import PageContent from '../../misc/page-content';
import Section from '../../misc/section';

export const ConnectorClass = (props: { observable: { class: string } }) => {
  const c = props.observable.class;
  const meta = findConnectorMetadata(c);
  const displayName = meta?.friendlyName ?? removeNamespace(c);

  return (
    <div style={{ height: '1px', overflow: 'visible', display: 'flex', alignItems: 'center' }}>
      {meta?.logo ? (
        <span style={{ verticalAlign: 'inherit', marginRight: '5px' }}>
          <ZeroSizeWrapper transform="translateY(-1px)" width="22px">
            <div className="logo-plate" style={{ width: '22px', height: '22px' }}>
              {meta.logo}
            </div>
          </ZeroSizeWrapper>
        </span>
      ) : null}

      <Popover>
        {/* Hover-to-open; Base UI defaults to click. */}
        <PopoverTrigger
          openOnHover
          render={
            <button className="cursor-help" type="button">
              {displayName}
            </button>
          }
        />
        {/* PopoverContent is a fixed `w-72`, so the width is set here to fit the content. */}
        <PopoverContent className="w-auto max-w-[500px]" side="right">
          <div className="whitespace-pre-wrap">{c}</div>
        </PopoverContent>
      </Popover>
    </div>
  );
};

export const OverviewStatisticsCard = () => {
  const totalClusters = api.connectConnectors?.clusters?.length ?? '...';
  const totalConnectors = api.connectConnectors?.clusters?.sum((c) => c.totalConnectors) ?? '...';

  return (
    <Section padding="compact">
      <div className="flex gap-8">
        <Stat label="Connect Clusters" size="lg" value={totalClusters} />
        <Stat label="Total Connectors" size="lg" value={totalConnectors} />
      </div>
    </Section>
  );
};

export const ClusterStatisticsCard = (p: { clusterName: string }) => {
  if (isEmbedded()) {
    return null;
  }

  const cluster = api.connectConnectors?.clusters?.first((x) => x.clusterName === p.clusterName);

  const runningConnectors = cluster?.runningConnectors ?? '...';
  const totalConnectors = cluster?.totalConnectors ?? '...';

  const addr = cluster?.clusterAddress ?? '...';
  const version = cluster?.clusterInfo.version ?? '...';

  return (
    <Section padding="compact">
      <div className="flex gap-8">
        <Stat label="Cluster" size="lg" value={cluster?.clusterName} />

        <Stat label="Connectors" size="lg" value={`${runningConnectors} / ${totalConnectors}`} />
        <Stat label="Address" size="lg" value={addr} />
        <Stat label="Version" size="lg" value={version} />
      </div>
    </Section>
  );
};

export const ConnectorStatisticsCard = (p: { clusterName: string; connectorName: string }) => {
  const cluster = api.connectConnectors?.clusters?.first((x) => x.clusterName === p.clusterName);
  const connector = cluster?.connectors.first((x) => x.name === p.connectorName);

  return (
    <Section padding="compact">
      <div className="flex gap-8">
        <Stat label="Cluster" size="lg" value={cluster?.clusterName} />
        <Stat label="Connector" size="lg" value={connector?.name} />

        <Stat
          label="Tasks"
          size="lg"
          value={connector ? `${connector.runningTasks} / ${connector.totalTasks}` : undefined}
        />
      </div>
    </Section>
  );
};

export function NotConfigured() {
  return (
    <PageContent key="b">
      <Section>
        {/* Same shape as the already-migrated SchemaNotConfiguredPage. */}
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Not configured</EmptyTitle>
            <EmptyDescription>
              Kafka Connect is not configured in Redpanda Console. Set up the connection details to your Kafka Connect
              cluster in your Redpanda Console config, to view and control all your connectors and tasks.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <a
              className={cn(buttonVariants({ variant: 'primary' }), 'rounded-md')}
              href={docsLinks.selfManaged.console}
              rel="noopener noreferrer"
              target="_blank"
            >
              Redpanda Console Config Documentation
            </a>
          </EmptyContent>
        </Empty>
      </Section>
    </PageContent>
  );
}

type ConfirmModalProps<T> = {
  target: () => T | null; // when set, dialog is shown
  clearTarget: () => void; // called when the dialog is done

  content: (target: T) => JSX.Element; // "are you sure you want to ..."
  successMessage: (target: T) => JSX.Element; // "x done successfully"

  onOk: (target: T) => Promise<void>;
  onSuccess?: (target: T) => void; // called after the success toast; use for navigation
};

function parseApiError(text: string): ApiError | undefined {
  try {
    const apiErr = JSON.parse(text) as ApiError;
    return apiErr?.message && apiErr.statusCode ? apiErr : undefined;
  } catch {}
}

function describeConfirmError(error: string | Error): { title: string; content: string } {
  const txt = typeof error === 'string' ? error : error.message;

  // try parsing as json
  const apiErr = parseApiError(txt);

  // return text only
  if (!apiErr) {
    return {
      title: 'Error',
      content: txt,
    };
  }

  // render error object
  return {
    title: `${apiErr.statusCode}`,
    content: apiErr.message,
  };
}

export const ConfirmModal = <T,>(props: ConfirmModalProps<T>) => {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | Error | null>(null);

  const cancel = () => {
    setIsPending(false);
    setError(null);
    props.clearTarget();
  };

  const success = (successTarget: T) => {
    const messageContent = props.successMessage(successTarget);
    showToast({
      status: 'success',
      description: messageContent,
    });

    cancel();
    props.onSuccess?.(successTarget);
  };

  const onOk = async () => {
    setIsPending(true);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by isOpen check
    const target = props.target()!;
    try {
      await props.onOk(target);
      success(target);
    } catch (err) {
      setError(err as Error);
    } finally {
      setIsPending(false);
    }
  };

  const target = props.target();
  const err = error ? describeConfirmError(error) : undefined;

  const content = target && props.content(target);

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          cancel();
        }
      }}
      open={target !== null}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm</AlertDialogTitle>
        </AlertDialogHeader>
        {/* min-h-0 + overflow-y-auto: AlertDialogContent is `overflow-hidden max-h-[85vh]`, so a
            long API error would otherwise be clipped with no way to scroll to the footer. */}
        <AlertDialogDescription className="min-h-0 overflow-y-auto">
          <div className="text-foreground">
            {content}
            {err ? (
              <div className="mt-4">
                <Alert icon={<AlertIcon />} variant="destructive">
                  <AlertTitle>{err.title}</AlertTitle>
                  <AlertDescription>{err.content}</AlertDescription>
                </Alert>
              </div>
            ) : null}
          </div>
        </AlertDialogDescription>
        <AlertDialogFooter>
          {/* Cancel first: Base UI focuses the first tabbable. */}
          <Button onClick={cancel} variant="outline">
            No
          </Button>
          <Button aria-label={error ? 'Retry' : 'Yes'} isLoading={isPending} onClick={onOk}>
            {error ? 'Retry' : 'Yes'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

type RunningCount = { running: number; total: number };

const RunningOfTotal = ({ running, total }: RunningCount) => (
  <>
    {running < total ? <span style={mr05}>{warnIcon}</span> : null}
    <span>
      {running} / {total}
    </span>
  </>
);

function countTasks(obs: ClusterConnectors | ClusterConnectorInfo): RunningCount | null {
  if ('error' in obs && obs.error !== null) {
    return null;
  }

  if ('clusterName' in obs) {
    // ClusterConnectors
    if (obs.error) {
      return null;
    }
    return { running: obs.connectors.sum((x) => x.runningTasks), total: obs.connectors.sum((x) => x.totalTasks) };
  }

  if ('name' in obs) {
    // ClusterConnectorInfo
    return { running: obs.runningTasks, total: obs.totalTasks };
  }

  return { running: 0, total: 0 };
}

// Takes an observable object that is either a single connector (runningTasks and totalTasks properties)
// or an array of connectors (in which case it will show the sum)

export const TasksColumn = (props: { observable: ClusterConnectors | ClusterConnectorInfo }) => {
  const tasks = countTasks(props.observable);
  if (!tasks) {
    return null;
  }

  return <RunningOfTotal running={tasks.running} total={tasks.total} />;
};

type ConnectorInfo = { runningConnectors: number; totalConnectors: number; error?: string };

function countConnectors(observable: ConnectorInfo | ConnectorInfo[]): (RunningCount & { error?: string }) | null {
  if ('runningConnectors' in observable) {
    return { running: observable.runningConnectors, total: observable.totalConnectors, error: observable.error };
  }

  if (observable.length === 0) {
    return null;
  }

  return {
    running: observable.sum((x) => x.runningConnectors),
    total: observable.sum((x) => x.totalConnectors),
    error: observable[0].error,
  };
}

export const ConnectorsColumn = (props: { observable: ConnectorInfo | ConnectorInfo[] }) => {
  const connectors = countConnectors(props.observable);
  if (!connectors || connectors.error) {
    return null;
  }

  return <RunningOfTotal running={connectors.running} total={connectors.total} />;
};

type TaskStateValue = ClusterConnectorTaskInfo['state'];

function taskStateIcon(state: TaskStateValue): JSX.Element | null {
  switch (state) {
    case ConnectorState.Running:
      return okIcon;
    case ConnectorState.Failed:
      return errIcon;
    case ConnectorState.Paused:
      return pauseIcon;
    case ConnectorState.Unassigned:
      return waitIcon;
    default:
      return null;
  }
}

const TaskStateLabel = ({ state }: { state: TaskStateValue }) => {
  const icon = taskStateIcon(state);

  return (
    <span className="capitalize" style={{ display: 'flex', alignItems: 'center', gap: '4px', height: 'auto' }}>
      {icon ? <span style={{ fontSize: '18px' }}>{icon}</span> : null}
      {String(state).toLowerCase()}
    </span>
  );
};

const TaskErrorTrace = ({ label, trace, taskId }: { label: JSX.Element; trace: string; taskId?: number }) => {
  const [err, showErr] = useState<string>();
  const close = () => showErr(undefined);

  return (
    <div>
      <Button
        onClick={() => showErr(trace)}
        style={{
          padding: '0px 12px',
          display: 'inline-flex',
          alignItems: 'center',
          height: '30px',
          gap: '5px',
        }}
        variant="destructive-outline"
      >
        {label}
        <span>(Show Error)</span>
      </Button>
      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
        open={err !== undefined}
      >
        <DialogContent size="full">
          <DialogHeader>
            <DialogTitle>{taskId === undefined ? 'Error in Connector' : `Error trace of task ${taskId}`}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <SimpleCodeBlock code={err ?? ''} language="text" maxHeight="none" width="full" />
          </DialogBody>
          <DialogFooter>
            <Button onClick={close}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export const TaskState = (p: { observable: { state: TaskStateValue; trace?: string; taskId?: number } }) => {
  const task = p.observable;
  const label = <TaskStateLabel state={task.state} />;

  if (!task.trace) {
    return <div>{label}</div>;
  }

  return <TaskErrorTrace label={label} taskId={task.taskId} trace={task.trace} />;
};

const waitIcon = <TonedIcon icon={HourglassIcon} tone="muted" />;
const pauseIcon = <TonedIcon icon={PauseCircleIcon} tone="muted" />;

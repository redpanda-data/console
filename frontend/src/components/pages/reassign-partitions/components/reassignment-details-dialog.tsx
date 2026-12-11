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

import { Button } from 'components/redpanda-ui/components/button';
import { Checkbox } from 'components/redpanda-ui/components/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from 'components/redpanda-ui/components/dialog';
import { Label } from 'components/redpanda-ui/components/label';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from 'components/redpanda-ui/components/popover';
import { SkeletonText } from 'components/redpanda-ui/components/skeleton';
import { type FC, useEffect, useState } from 'react';
import { logError } from 'utils/log-error';
import { showToast, updateToast } from 'utils/toast.utils';

import { api, useApiStoreHook } from '../../../../state/backend-api';
import type { TopicDescription } from '../../../../state/rest-interfaces';
import { quickTable } from '../../../../utils/tsx-utils';
import type { ReassignmentState } from '../logic/reassignment-tracker';

const CancelReassignmentButton: FC<{ onConfirm: () => void }> = ({ onConfirm }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger render={<Button variant="destructive-outline">Cancel Reassignment</Button>} />
      <PopoverContent>
        <div className="flex flex-col gap-3">
          <PopoverTitle>Confirmation</PopoverTitle>
          <div>Are you sure you want to stop the reassignment?</div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setIsOpen(false)} size="sm" variant="ghost">
              Keep running
            </Button>
            <Button onClick={onConfirm} size="sm" variant="primary">
              Stop reassignment
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

type ReassignmentDetailsDialogProps = { state: ReassignmentState | null; onClose: () => void };

export function ReassignmentDetailsDialog({ state, onClose }: ReassignmentDetailsDialogProps) {
  return state && <OpenReassignmentDialog key={state.topicName} onClose={onClose} state={state} />;
}

function OpenReassignmentDialog({ state, onClose }: { state: ReassignmentState; onClose: () => void }) {
  const { topicName } = state;
  const [isRefreshed, setIsRefreshed] = useState(false);
  const [throttleChoice, setThrottleChoice] = useState<boolean>();
  const topicConfig = useApiStoreHook(({ topicConfig: configs }) => configs.get(topicName));
  const isReady = isRefreshed && Boolean(topicConfig);
  const shouldThrottle = throttleChoice ?? isThrottled(topicConfig, state);

  useEffect(() => {
    let isOpen = true;
    api
      .refreshTopicConfig(topicName, true)
      .then(() => {
        if (isOpen) {
          setIsRefreshed(true);
        }
      })
      .catch(logError);
    return () => {
      isOpen = false;
    };
  }, [topicName]);

  const cancelReassignment = async () => {
    if (await cancelReassignmentWithToast(state)) {
      onClose();
    }
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Reassignment: {topicName}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {isReady ? (
            <div className="flex flex-col gap-12">
              <ReplicaSummary partitions={state.partitions} />
              <ThrottleOption checked={shouldThrottle} onChange={setThrottleChoice} />
              <CancelReassignmentButton onConfirm={cancelReassignment} />
            </div>
          ) : (
            <div className="mt-5">
              <SkeletonText lines={5} width="full" />
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose} variant="ghost">
            Close
          </Button>
          <Button
            disabled={!isReady}
            onClick={() => {
              applyBandwidthThrottle(state, shouldThrottle).catch(logError);
              onClose();
            }}
            variant="primary"
          >
            Apply &amp; Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReplicaSummary({ partitions }: Pick<ReassignmentState, 'partitions'>) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        {quickTable([
          ['Replicas', partitions.flatMap((p) => p.replicas).distinct()],
          ['Adding', partitions.flatMap((p) => p.addingReplicas).distinct()],
          ['Removing', partitions.flatMap((p) => p.removingReplicas).distinct()],
        ])}
      </div>
    </div>
  );
}

function ThrottleOption({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex gap-4">
      <Checkbox checked={checked} id="throttle-reassignment" onCheckedChange={(next) => onChange(next === true)} />
      <Label className="cursor-pointer" htmlFor="throttle-reassignment">
        <span>
          <span>Throttle Reassignment</span>
          <br />
          <span className="ml-8 text-body-sm opacity-60">Using global throttle limit for all replication traffic</span>
        </span>
      </Label>
    </div>
  );
}

// WARNING: Leader entries cover source replicas and follower entries cover new ones, so match each against its own list.
function isThrottled(config: TopicDescription | null | undefined, { partitions }: ReassignmentState) {
  const throttledReplicas = (name: string) =>
    parseThrottledReplicas(config?.configEntries.first((e) => e.name === name)?.value);

  return (
    anyPartitionThrottled(throttledReplicas('leader.replication.throttled.replicas'), partitions, (p) => p.replicas) ||
    anyPartitionThrottled(
      throttledReplicas('follower.replication.throttled.replicas'),
      partitions,
      (p) => p.addingReplicas
    )
  );
}

function applyBandwidthThrottle(state: ReassignmentState, shouldThrottle: boolean) {
  return shouldThrottle
    ? api.setThrottledReplicas([{ topicName: state.topicName, ...throttledReplicasOf(state) }])
    : api.resetThrottledReplicas([state.topicName]);
}

type ThrottledReplica = { partitionId: number; brokerId: number };

function parseThrottledReplicas(value: string | null | undefined) {
  const replicas: ThrottledReplica[] | undefined = value
    ?.split(',')
    .map((e) => {
      const ar = e.split(':');
      if (ar.length !== 2) {
        return null;
      }
      return { partitionId: Number(ar[0]), brokerId: Number(ar[1]) };
    })
    .filterNull();
  return replicas;
}

function anyPartitionThrottled(
  entries: ThrottledReplica[] | undefined,
  partitions: ReassignmentState['partitions'],
  brokersOf: (p: ReassignmentState['partitions'][number]) => number[]
) {
  if (!entries) {
    return false;
  }
  return partitions.some((p) => {
    const brokers = new Set(brokersOf(p));
    return entries.any((e) => e.partitionId === p.partitionId && brokers.has(e.brokerId));
  });
}

function throttledReplicasOf(state: ReassignmentState) {
  const leaderReplicas: ThrottledReplica[] = [];
  const followerReplicas: ThrottledReplica[] = [];
  for (const { partitionId, replicas: brokersOld, addingReplicas: brokersNew } of state.partitions) {
    if (brokersOld === null || brokersNew === null) {
      // biome-ignore lint/suspicious/noConsole: intentional console usage
      console.warn(
        "active reassignments, traffic limit: skipping partition because old or new brokers can't be found",
        { state }
      );
      continue;
    }

    leaderReplicas.push(...brokersOld.map((sourceBroker) => ({ partitionId, brokerId: sourceBroker })));

    followerReplicas.push(
      ...brokersNew.except(brokersOld).map((targetBroker) => ({ partitionId, brokerId: targetBroker }))
    );
  }
  return { leaderReplicas, followerReplicas };
}

async function cancelReassignmentWithToast(state: ReassignmentState) {
  const toastRef = showToast({
    status: 'loading',
    description: `Cancelling reassignment of '${state.topicName}'...`,
  });

  try {
    const cancelRequest = {
      topics: [
        {
          topicName: state.topicName,
          partitions: state.partitions.map((p) => ({
            partitionId: p.partitionId,
            replicas: null,
          })),
        },
      ],
    };
    const response = await api.startPartitionReassignment(cancelRequest);

    // biome-ignore lint/suspicious/noConsole: intentional console usage
    console.log('cancel reassignment result', { request: cancelRequest, response });

    updateToast(toastRef, {
      status: 'success',
      description: `Cancelling reassignment of '${state.topicName}': Done`,
      duration: 1000,
    });
    return true;
  } catch (err) {
    // biome-ignore lint/suspicious/noConsole: intentional console usage
    console.error(`cancel reassignment: ${String(err)}`);
    updateToast(toastRef, {
      status: 'error',
      description: `Cancelling reassignment of '${state.topicName}': Error`,
      duration: 1000,
    });
    return false;
  }
}

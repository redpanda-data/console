import { CheckIcon, CloseIcon } from 'components/icons';

import { PartitionTransformStatus_PartitionStatus } from '../../../protogen/redpanda/api/dataplane/v1/transform_pb';
import { TonedIcon } from '../shared/toned-icon';

export const PartitionStatus = (p: { status: PartitionTransformStatus_PartitionStatus }) => {
  switch (p.status) {
    case PartitionTransformStatus_PartitionStatus.UNSPECIFIED:
      return (
        <div className="flex items-center gap-2">
          <TonedIcon className="size-3.5" icon={CloseIcon} tone="warning" /> Unspecified
        </div>
      );
    case PartitionTransformStatus_PartitionStatus.RUNNING:
      return (
        <div className="flex items-center gap-2">
          <TonedIcon className="size-3.5" icon={CheckIcon} tone="success" /> Running
        </div>
      );
    case PartitionTransformStatus_PartitionStatus.INACTIVE:
      return (
        <div className="flex items-center gap-2">
          <TonedIcon className="size-3.5" icon={CloseIcon} tone="destructive" /> Inactive
        </div>
      );
    case PartitionTransformStatus_PartitionStatus.ERRORED:
      return (
        <div className="flex items-center gap-2">
          <TonedIcon className="size-3.5" icon={CloseIcon} tone="destructive" /> Errored
        </div>
      );
    case PartitionTransformStatus_PartitionStatus.UNKNOWN:
    default:
      return 'Unknown';
  }
};

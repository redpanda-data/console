import { cva, type VariantProps } from 'class-variance-authority';
import { CheckIcon, CloseIcon, HelpIcon, RotateCwIcon, StopCircleIcon } from 'components/icons';
import type { ReactNode } from 'react';

import { Pipeline_State } from '../../../protogen/redpanda/api/dataplane/v1/pipeline_pb';

const STATUS_ICON_SIZE = 24;

const statusIconToneVariants = cva('contents', {
  variants: {
    tone: {
      subtle: 'text-subtle',
      success: 'text-success',
      destructive: 'text-destructive',
    },
  },
});

/** Colours a status icon. `contents` draws no box, so the icon itself stays the flex item. */
const StatusIconTone = ({
  tone,
  children,
}: Required<VariantProps<typeof statusIconToneVariants>> & { children: ReactNode }) => (
  <span className={statusIconToneVariants({ tone })}>{children}</span>
);

export const PipelineStatus = (p: { status: Pipeline_State }) => {
  switch (p.status) {
    case Pipeline_State.UNSPECIFIED:
      return (
        <div className="flex items-center gap-2">
          <CloseIcon color="orange" size={STATUS_ICON_SIZE} /> Unspecified
        </div>
      );
    case Pipeline_State.STARTING:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="subtle">
            <RotateCwIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Starting
        </div>
      );
    case Pipeline_State.RUNNING:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="success">
            <CheckIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Running
        </div>
      );
    case Pipeline_State.COMPLETED:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="success">
            <CheckIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Completed
        </div>
      );
    case Pipeline_State.STOPPING:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="subtle">
            <RotateCwIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Stopping
        </div>
      );
    case Pipeline_State.STOPPED:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="subtle">
            <StopCircleIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Stopped
        </div>
      );
    case Pipeline_State.ERROR:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="destructive">
            <CloseIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Error
        </div>
      );
    case Pipeline_State.DRAFT:
    default:
      return (
        <div className="flex items-center gap-2">
          <StatusIconTone tone="destructive">
            <HelpIcon size={STATUS_ICON_SIZE} />
          </StatusIconTone>{' '}
          Unknown
        </div>
      );
  }
};

import { AlertIcon, CheckCircleIcon, WarningIcon } from 'components/icons';
import { TonedIcon } from 'components/pages/shared/toned-icon';
import type { CSSProperties } from 'react';

import type { ConnectorStatus } from '../../../state/rest-interfaces';

export const okIcon = <TonedIcon icon={CheckCircleIcon} tone="success" />;
export const warnIcon = <TonedIcon icon={WarningIcon} tone="warning" />;
export const errIcon = <TonedIcon icon={AlertIcon} tone="destructive" />;

export const mr05: CSSProperties = { marginRight: '.5em' };

/** Health status to a background utility; the backend also reports STOPPED. */
export const statusColors = {
  HEALTHY: 'bg-success-strong',
  UNHEALTHY: 'bg-destructive-strong',
  DEGRADED: 'bg-warning-strong',
  PAUSED: 'bg-disabled',
  STOPPED: 'bg-disabled',
  RESTARTING: 'bg-informative-strong',
  UNASSIGNED: 'bg-disabled',
  DESTROYED: 'bg-destructive-strong',
  UNKNOWN: 'bg-disabled',
} as Record<ConnectorStatus, string>;

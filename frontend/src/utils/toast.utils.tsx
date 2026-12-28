import type { ConnectError } from '@connectrpc/connect';
import { hasFenceActivity } from 'components/cluster-fence/cluster-fence-model';
import { toast } from 'components/redpanda-ui/components/toast/manager';
import {
  BadRequestSchema,
  ErrorInfoSchema,
  LocalizedMessageSchema,
  PreconditionFailureSchema,
  QuotaFailureSchema,
  ResourceInfoSchema,
} from 'protogen/google/rpc/error_details_pb';
import type { ReactNode } from 'react';
import { useClusterFenceStore } from 'stores/cluster-fence-store';

export type ErrorHttpPayload = {
  internalCode: number;
  userMessage: string;
  reason: string;
  description?: string;
};

export type ToastStatus = 'success' | 'error' | 'warning' | 'info' | 'loading';

export type ShowToastOptions = {
  /** Showing a toast whose id is already on screen updates it in place. */
  id?: string;
  /** Suffixed onto `id`, so one id can be live once per resource. */
  resourceName?: string;
  status?: ToastStatus;
  title?: ReactNode;
  description?: ReactNode;
  /** Milliseconds until auto-dismiss; `null` keeps the toast until closed. Errors default to `null`. */
  duration?: number | null;
  /** Fires when the user closes the toast or it times out. */
  onClose?: () => void;
  /** A button in the toast, such as Undo. */
  action?: { label: ReactNode; onClick: () => void };
};

export type UpdateToastOptions = Omit<ShowToastOptions, 'id' | 'resourceName' | 'action'>;

/** For a mutation hook that toasts its errors. */
export type ErrorToastOptions = {
  /** Off when the caller shows the failure itself, so it is reported once. */
  toastErrors?: boolean;
};

const DEFAULT_TOAST_DURATION = 5000;

type GetToastIdProps = {
  initialId?: string;
  resourceName?: string;
};

const getToastId = ({ initialId, resourceName }: GetToastIdProps) => {
  if (!resourceName) {
    return initialId;
  }

  return initialId ? `${initialId}_${resourceName}` : resourceName;
};

// Base UI: timeout 0 means sticky, and a `loading` toast never times out.
const toTimeout = (status: ToastStatus | undefined, duration: number | null | undefined): number => {
  if (duration === null) {
    return 0;
  }
  if (duration !== undefined) {
    return duration;
  }
  return status === 'error' ? 0 : DEFAULT_TOAST_DURATION;
};

/** Returns the toast id, for `updateToast` / `closeToast`. */
export const showToast = ({
  id,
  resourceName,
  status,
  title,
  description,
  duration,
  onClose,
  action,
}: ShowToastOptions): string =>
  toast.add({
    id: getToastId({ initialId: id, resourceName }),
    type: status,
    title,
    description,
    timeout: toTimeout(status, duration),
    onClose,
    ...(action && { actionProps: { children: action.label, onClick: action.onClick } }),
  });

/** Only the fields given change. A new status re-applies its dismiss default unless `duration` is given. */
export const updateToast = (id: string, { status, title, description, duration }: UpdateToastOptions) => {
  const timeout = status !== undefined || duration !== undefined ? toTimeout(status, duration) : undefined;
  toast.update(id, {
    ...(status !== undefined && { type: status }),
    ...(timeout !== undefined && { timeout }),
    ...(title !== undefined && { title }),
    ...(description !== undefined && { description }),
  });
};

/**
 * Title and description for one toast that reports a batch of failures. Error toasts stay until closed,
 * so a toast per failure would each need closing; a single failure keeps its message as the title.
 */
export const failureSummary = (
  messages: readonly string[],
  batchTitle: string
): Pick<ShowToastOptions, 'title' | 'description'> => {
  const unique = [...new Set(messages)];
  return messages.length === 1 ? { title: unique[0] } : { title: batchTitle, description: unique.join('; ') };
};

// Base UI closes every toast when the id is missing.
export const closeToast = (id: string) => {
  if (id) {
    toast.close(id);
  }
};

type FormatToastMessageProps = {
  error: Omit<ErrorHttpPayload, 'userMessage'>;
  action: string; // verb (fetch, upgrade, delete, edit, get)
  entity: string; // noun (cluster, token, namespace, organization)
  customReason?: string;
  customCode?: number;
};

interface FormatToastMessageGRPCProps extends Omit<FormatToastMessageProps, 'error' | 'customCode'> {
  error: ConnectError;
}

export const formatToastErrorMessage = ({
  error,
  action,
  entity,
  customReason,
  customCode,
}: FormatToastMessageProps) => {
  if (error.internalCode === 0 || customCode === 0) {
    return `Failed to ${action} ${entity}`;
  }

  if (customCode) {
    return `Failed to ${action} ${entity} due to: ${customReason || error.reason} (http code: ${customCode})`;
  }

  return `Failed to ${action} ${entity} due to: ${customReason || error.reason} (code: ${error.internalCode})`;
};

function collectBadRequestDetails(error: ConnectError): string[] {
  return error
    .findDetails(BadRequestSchema)
    .flatMap((br) => br.fieldViolations.map((v) => (v.field ? `${v.field}: ${v.description}` : v.description)));
}

function collectViolationDescriptions(error: ConnectError): string[] {
  const preconditions = error.findDetails(PreconditionFailureSchema).flatMap((pf) => pf.violations);
  const quotas = error.findDetails(QuotaFailureSchema).flatMap((qf) => qf.violations);
  return [...preconditions, ...quotas].map((v) => v.description).filter(Boolean);
}

function collectResourceInfoDetails(error: ConnectError): string[] {
  return error.findDetails(ResourceInfoSchema).flatMap((ri) => {
    if (!ri.resourceName) {
      return [];
    }
    const prefix = ri.resourceType ? `${ri.resourceType} "${ri.resourceName}"` : `"${ri.resourceName}"`;
    return [ri.description ? `${prefix}: ${ri.description}` : prefix];
  });
}

/**
 * Extracts human-readable detail strings from well-known gRPC error detail types.
 */
function collectErrorDetails(error: ConnectError): string[] {
  return [
    ...collectBadRequestDetails(error),
    ...collectViolationDescriptions(error),
    ...collectResourceInfoDetails(error),
  ];
}

/**
 * The Kafka error name Redpanda answers with when a fence rejects a request. Produce is rejected with a
 * timeout instead, but produce errors don't come through these toasts, and a timeout is too common
 * a failure to blame on the fence.
 */
const FENCE_REJECTION_REASONS = new Set(['POLICY_VIOLATION']);
/**
 * Redpanda's own text when the fence refuses a request outside Kafka: a role change (FAILED_PRECONDITION
 * from Admin API v2, 409 from v1) or a new shadow link. The fence's own errors, such as a stale revision,
 * say "Cluster fence" and must not match.
 */
const FENCE_REFUSAL = /operation blocked by the cluster fence|the cluster is fenced/i;
const TRAILING_PERIOD = /\.$/;

/**
 * A fence rejection reads as a policy violation, which looks like an outage. Only when
 * the cluster is known to be fenced, and the error is one a fence produces, is the fence named as the
 * likely cause, after the broker's own message.
 */
const clusterFenceHint = (error: ConnectError): string | undefined => {
  const { phase } = useClusterFenceStore.getState();
  if (!(phase && hasFenceActivity(phase))) {
    return;
  }
  const rejected =
    error.findDetails(ErrorInfoSchema).some((info) => FENCE_REJECTION_REASONS.has(info.reason)) ||
    FENCE_REFUSAL.test(error.rawMessage);
  if (!rejected) {
    return;
  }
  return phase === 'unfencing'
    ? 'This cluster is being unfenced, and brokers that haven’t picked up Unfence yet still reject writes.'
    : 'This cluster is fenced, which rejects writes and most changes a shadow link copies until it’s unfenced.';
};

export function formatToastErrorMessageGRPC({ error, action, entity }: FormatToastMessageGRPCProps): string {
  const message = formatGRPCErrorMessage({ error, action, entity });
  const hint = clusterFenceHint(error);
  return hint ? `${message.replace(TRAILING_PERIOD, '')}. ${hint}` : message;
}

function formatGRPCErrorMessage({ error, action, entity }: FormatToastMessageGRPCProps): string {
  const localizedText = error.findDetails(LocalizedMessageSchema).find((m) => m.message)?.message;

  const baseMessage = localizedText || error.rawMessage;
  if (!baseMessage) {
    return `Failed to ${action} ${entity}`;
  }

  let result = `Failed to ${action} ${entity}: ${baseMessage}`;

  result += formatErrorReasons(error);

  const details = collectErrorDetails(error);
  if (details.length > 0) {
    result += ` \u2014 ${details.join(', ')}`;
  }

  return result;
}

function formatErrorReasons(error: ConnectError): string {
  return error
    .findDetails(ErrorInfoSchema)
    .filter((info) => info.reason)
    .map((info) => ` (reason: ${info.reason})`)
    .join('');
}

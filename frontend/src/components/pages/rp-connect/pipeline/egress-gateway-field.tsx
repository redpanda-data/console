/**
 * Copyright 2026 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import type { ConnectError } from '@connectrpc/connect';
import { FormDescription, FormField, FormItem, FormLabel, FormMessage } from 'components/redpanda-ui/components/form';
import {
  MultiSelect,
  MultiSelectContent,
  MultiSelectControl,
  MultiSelectEmpty,
  MultiSelectItem,
  MultiSelectList,
  MultiSelectTrigger,
  MultiSelectValue,
} from 'components/redpanda-ui/components/multi-select';
import { isServerless } from 'config';
import { useEffect, useMemo, useReducer } from 'react';
import { useFormContext } from 'react-hook-form';
import { useControlplaneListEgressConnectionsQuery } from 'react-query/api/controlplane/egress-connection';
import { useControlplaneListServerlessEgressGatewaysQuery } from 'react-query/api/controlplane/serverless-egress-gateway';

import type { EgressGatewayNames } from './changes-summary';
import {
  type EgressTarget,
  egressGatewayOptions,
  egressTargetFromConnection,
  egressTargetFromGateway,
  egressTargetsLabel,
  isEgressGatewayPickerEnabled,
} from './egress-gateways';

/**
 * What this cluster's pipelines can list in their egress: Serverless egress gateways, or on BYOC the
 * egress connections on the cluster's network. Only the cluster's own kind is fetched. `shown` is false
 * for a cluster without egress connections, or until it loads.
 */
function useEgressTargets(enabled: boolean): {
  targets: EgressTarget[] | undefined;
  isLoading: boolean;
  error: ConnectError | null;
  shown: boolean;
} {
  const serverless = isServerless();
  const gateways = useControlplaneListServerlessEgressGatewaysQuery({ enabled: enabled && serverless });
  const connections = useControlplaneListEgressConnectionsQuery({ enabled: enabled && !serverless });
  const targets = useMemo(
    () =>
      serverless
        ? gateways.gateways?.map(egressTargetFromGateway)
        : connections.connections?.map(egressTargetFromConnection),
    [serverless, gateways.gateways, connections.connections]
  );
  const { isLoading, error } = serverless ? gateways : connections;
  return { targets, isLoading, error, shown: serverless || connections.shown };
}

/** Names of the gateways this cluster's pipelines can use, by ID; empty unless the picker is enabled. */
export function useEgressGatewayNames(): EgressGatewayNames {
  const { targets } = useEgressTargets(isEgressGatewayPickerEnabled());
  return useMemo(() => new Map((targets ?? []).map((target) => [target.id, target.displayName])), [targets]);
}

/** A failed list must not read as an empty one; the selection stays, labelled by ID. */
function LoadError({ error }: { error: ConnectError | null }) {
  return error ? (
    <p className="text-sm text-destructive">
      Couldn't load {egressTargetsLabel().toLowerCase()}: {error.rawMessage || error.message}
    </p>
  ) : null;
}

/**
 * The settings form's egress gateways field. Renders nothing unless the picker is enabled and, outside
 * Serverless, the cluster has egress connections.
 */
export function EgressGatewayField({ readonly }: { readonly?: boolean }) {
  const { control, watch } = useFormContext();
  const isEnabled = isEgressGatewayPickerEnabled();
  const { targets, isLoading, error, shown } = useEgressTargets(isEnabled);

  // The select's chips read labels its items cache in their effects, after the render that showed the
  // chips; render once more when the gateways arrive so the chips show names rather than IDs.
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (targets) {
      rerender();
    }
  }, [targets]);

  if (!(isEnabled && shown)) {
    return null;
  }

  const selectedIds = (watch('egressGatewayIds') ?? []) as string[];
  const options = egressGatewayOptions(targets, selectedIds);

  return (
    <FormField
      control={control}
      name="egressGatewayIds"
      render={({ field }) => {
        const { label, noun, description } = fieldCopy();
        if (readonly) {
          const selected = options.filter((option) => selectedIds.includes(option.id));
          return (
            <FormItem>
              <FormLabel>{label}</FormLabel>
              <p className="text-body text-muted-foreground">
                {selected.length > 0 ? selected.map((option) => option.label).join(', ') : 'None'}
              </p>
              <LoadError error={error} />
            </FormItem>
          );
        }

        return (
          <FormItem>
            <FormLabel>{label}</FormLabel>
            <MultiSelect onValueChange={field.onChange} value={field.value ?? []}>
              <MultiSelectControl className="w-full">
                <MultiSelectValue />
                <MultiSelectTrigger
                  aria-label={label}
                  placeholder={isLoading ? `Loading ${noun}...` : `Select ${noun}...`}
                />
              </MultiSelectControl>
              <MultiSelectContent>
                <MultiSelectList>
                  {options.map((option) => (
                    <MultiSelectItem key={option.id} label={option.label} value={option.id}>
                      <span>{option.label}</span>
                      {option.label === option.id ? null : (
                        <span className="ml-2 text-xs text-muted-foreground">{option.id}</span>
                      )}
                    </MultiSelectItem>
                  ))}
                  <MultiSelectEmpty>No available {noun}</MultiSelectEmpty>
                </MultiSelectList>
              </MultiSelectContent>
            </MultiSelect>
            <LoadError error={error} />
            <FormDescription>{description}</FormDescription>
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}

function fieldCopy() {
  const label = egressTargetsLabel();
  const noun = label.toLowerCase();
  const description = isServerless()
    ? 'Gateways the pipeline reaches private endpoints through. Only available gateways can be added.'
    : 'Connections the pipeline reaches private endpoints through. Only available connections can be added.';
  return { label, noun, description };
}

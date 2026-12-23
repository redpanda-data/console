import { afterEach, describe, expect, it } from '@rstest/core';
import { act, renderHook } from '@testing-library/react';
import { createGroupedSidebarItems } from 'utils/route-utils';

import type { EndpointCompatibility } from '../../state/rest-interfaces';
import { Feature, useSupportedFeaturesStore } from '../../state/supported-features';

describe('the SidebarNavigation re-renders on endpointCompatibility change (UX-972)', () => {
  afterEach(() => {
    // Reset store to initial state between tests
    useSupportedFeaturesStore.setState({
      endpointCompatibility: null,
      sqlApi: false,
    });
  });

  it('the SQLService defaults to unsupported when endpointCompatibility is null', () => {
    const state = useSupportedFeaturesStore.getState();
    expect(state.endpointCompatibility).toBeNull();
    expect(state.sqlApi).toBe(false);
  });

  it('the SQL item is hidden when SQLService is not supported', () => {
    const groups = createGroupedSidebarItems();
    const allItems = groups.flatMap((g) => g.items);
    const sql = allItems.find((item) => item.to === '/sql');
    expect(sql).toBeUndefined();
  });

  it('the SQL item appears after endpointCompatibility loads with SQLService supported', () => {
    const compatibility: EndpointCompatibility = {
      kafkaVersion: '3.6.0',
      endpoints: [
        {
          endpoint: Feature.SQLService.endpoint,
          method: Feature.SQLService.method,
          isSupported: true,
        },
      ],
    };

    act(() => {
      useSupportedFeaturesStore.getState().setEndpointCompatibility(compatibility);
    });

    const groups = createGroupedSidebarItems();
    const allItems = groups.flatMap((g) => g.items);
    const sql = allItems.find((item) => item.to === '/sql');
    expect(sql).toBeDefined();
    expect(sql?.title).toBe('SQL');
  });

  it('the Shadow Links item is disabled when ShadowLinkService is not supported', () => {
    act(() => {
      useSupportedFeaturesStore.getState().setEndpointCompatibility({
        kafkaVersion: '4.1.0',
        endpoints: [
          {
            endpoint: Feature.ShadowLinkService.endpoint,
            method: Feature.ShadowLinkService.method,
            isSupported: false,
          },
        ],
      });
    });

    const shadowLinks = createGroupedSidebarItems()
      .flatMap((g) => g.items)
      .find((item) => item.to === '/shadowlinks');
    expect(shadowLinks?.isDisabled).toBe(true);
    expect(shadowLinks?.disabledText).toBe('The Kafka cluster does not support this feature.');
  });

  it('the Shadow Links item is enabled when ShadowLinkService is supported', () => {
    act(() => {
      useSupportedFeaturesStore.getState().setEndpointCompatibility({
        kafkaVersion: '4.1.0',
        endpoints: [
          {
            endpoint: Feature.ShadowLinkService.endpoint,
            method: Feature.ShadowLinkService.method,
            isSupported: true,
          },
        ],
      });
    });

    const shadowLinks = createGroupedSidebarItems()
      .flatMap((g) => g.items)
      .find((item) => item.to === '/shadowlinks');
    expect(shadowLinks?.isDisabled).toBe(false);
  });

  it('store selector triggers re-render when endpointCompatibility changes', async () => {
    const selector = (s: { endpointCompatibility: EndpointCompatibility | null }) => s.endpointCompatibility;
    const { result, unmount } = renderHook(() => useSupportedFeaturesStore(selector));

    expect(result.current).toBeNull();

    const compatibility: EndpointCompatibility = {
      kafkaVersion: '3.6.0',
      endpoints: [
        {
          endpoint: Feature.SQLService.endpoint,
          method: Feature.SQLService.method,
          isSupported: true,
        },
      ],
    };

    // Zustand's useSyncExternalStore subscriber schedules the re-render
    // synchronously, but renderHook's TestComponent runs a trailing useEffect
    // to sync `result.current`. Await act() around the store mutation so
    // the boundary awaits the microtask + effect flush before the assertion.
    await act(() => {
      useSupportedFeaturesStore.getState().setEndpointCompatibility(compatibility);
    });

    expect(result.current).toBe(compatibility);

    // Unmount before the afterEach's store reset fires, otherwise the
    // reset triggers an update on the still-mounted TestComponent outside
    // any act boundary and emits the "not wrapped in act(...)" warning.
    unmount();
  });
});

describe('the Secrets Store item standalone', () => {
  afterEach(() => {
    useSupportedFeaturesStore.setState({ endpointCompatibility: null });
  });

  const secretsItem = (secretService: boolean) => {
    act(() => {
      useSupportedFeaturesStore.getState().setEndpointCompatibility({
        kafkaVersion: '4.1.0',
        endpoints: [
          { endpoint: Feature.PipelineService.endpoint, method: Feature.PipelineService.method, isSupported: true },
          {
            endpoint: Feature.SecretService.endpoint,
            method: Feature.SecretService.method,
            isSupported: secretService,
          },
        ],
      });
    });
    return createGroupedSidebarItems()
      .flatMap((g) => g.items)
      .find((item) => item.to === '/secrets');
  };

  it('is hidden when the backend serves no secret store', () => {
    expect(secretsItem(false)).toBeUndefined();
  });

  it('is shown when the backend serves one', () => {
    expect(secretsItem(true)?.title).toBe('Secrets Store');
  });
});

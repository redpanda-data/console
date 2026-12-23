/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { create } from '@bufbuild/protobuf';
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { CreateTopicResponseSchema } from 'protogen/redpanda/api/dataplane/v1/topic_pb';
import { createTopic } from 'protogen/redpanda/api/dataplane/v1/topic-TopicService_connectquery';
import type { ComponentProps } from 'react';
import { useRef } from 'react';
import { aToast, spyOnToasts } from 'test-toasts';
import { render, screen, waitFor } from 'test-utils';

import type { AddTopicFormData, BaseStepRef } from '../types/wizard';

// ── Mocks ──────────────────────────────────────────────────────────────

// 1. Mock config module with a controllable fetch
const mockFetch = rs.fn();
rs.mock('config', () => {
  const actual = rs.requireActual<typeof import('config')>('config');
  return {
    ...actual,
    config: {
      ...actual.config,
      jwt: 'test-jwt',
      restBasePath: '/api',
      fetch: (...args: unknown[]): unknown => mockFetch(...args),
    },
  };
});

// 2. Mock backend-api (used by useCreateTopicMutation onSuccess + useTopicConfigQuery)
rs.mock('state/backend-api', () => ({
  api: {
    refreshTopics: rs.fn(() => Promise.resolve()),
    refreshTopicConfig: rs.fn(() => Promise.resolve()),
    topicConfig: new Map(),
  },
}));

// 3. Mock AdvancedTopicSettings sub-component (not under test)
function MockAdvancedTopicSettings() {
  return <div data-testid="advanced-topic-settings" />;
}

rs.mock('./advanced-topic-settings', () => ({
  AdvancedTopicSettings: MockAdvancedTopicSettings,
}));

// 4. Polyfill scrollIntoView (not available in Happy DOM, used by the registry Command)
Element.prototype.scrollIntoView = rs.fn();

// Import component after mocks
import { AddTopicStep } from './add-topic-step';

// ── Helpers ────────────────────────────────────────────────────────────

/** REST response for useLegacyListTopicsQuery */
function createTopicsResponse(topicNames: string[]) {
  return {
    topics: topicNames.map((name) => ({
      topicName: name,
      isInternal: false,
      partitionCount: 1,
      replicationFactor: 3,
      cleanupPolicy: 'delete',
      documentation: 'UNKNOWN' as const,
      logDirSummary: { totalSizeBytes: 0, partitionCount: 0, replicaErrors: [] },
      allowedActions: undefined,
    })),
  };
}

function createTransport(overrides?: { createTopicMock?: ReturnType<typeof rs.fn> }) {
  return createRouterTransport(({ rpc }) => {
    rpc(
      createTopic,
      overrides?.createTopicMock ??
        rs.fn().mockReturnValue(
          create(CreateTopicResponseSchema, {
            topicName: 'new-topic',
            partitionCount: 1,
            replicationFactor: 3,
          })
        )
    );
  });
}

type HarnessProps = {
  onResult: (r: unknown) => void;
} & Partial<ComponentProps<typeof AddTopicStep>>;

function TestHarness({ onResult, ...props }: HarnessProps) {
  const ref = useRef<BaseStepRef<AddTopicFormData>>(null);
  return (
    <>
      <AddTopicStep hideTitle ref={ref} selectionMode="new" {...props} />
      <button data-testid="submit" onClick={async () => onResult(await ref.current!.triggerSubmit())} type="button">
        Submit
      </button>
    </>
  );
}

/** Opens the combobox, filters it to `optionName`, and clicks the matching option. */
async function selectComboboxOption(user: ReturnType<typeof userEvent.setup>, placeholder: string, optionName: string) {
  const comboboxInput = await screen.findByPlaceholderText(placeholder);
  await user.click(comboboxInput);
  await user.type(comboboxInput, optionName);

  const option = await screen.findByRole('option', { name: optionName });
  await user.click(option);
}

// Submits a valid new topic and exposes the step's latest result.
async function submitNewTopicAgainst(createTopicMock: ReturnType<typeof rs.fn>) {
  const user = userEvent.setup();
  const result: { current: unknown } = { current: undefined };
  render(
    <TestHarness
      onResult={(r) => {
        result.current = r;
      }}
      selectionMode="new"
    />,
    { transport: createTransport({ createTopicMock }) }
  );
  await user.type(screen.getByPlaceholderText('Enter a topic name'), 'valid-topic');
  await user.click(screen.getByTestId('submit'));
  return result;
}

// ── Tests ──────────────────────────────────────────────────────────────

describe('the AddTopicStep', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    // Default: return empty topic list
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(createTopicsResponse([])),
    });
  });

  describe('submitting the step', () => {
    it('existing topic returns name via triggerSubmit', async () => {
      const user = userEvent.setup();
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createTopicsResponse(['my-topic', 'other-topic'])),
      });

      let result: unknown;
      const transport = createTransport();

      render(
        <TestHarness
          onResult={(r) => {
            result = r;
          }}
          selectionMode="both"
        />,
        { transport }
      );

      // Wait for topics to load so the combobox has options
      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalled();
      });

      // The component starts in "Existing" mode when topics exist.
      // Open the combobox, type to filter, then click the matching option.
      // (Pressing Enter races Command's highlighted-value bookkeeping in CI under
      // load — clicking the rendered option is deterministic.)
      await selectComboboxOption(user, 'Select a topic', 'my-topic');

      // Submit
      const submitBtn = screen.getByTestId('submit');
      await user.click(submitBtn);

      await waitFor(() => {
        expect(result).toEqual(
          expect.objectContaining({
            success: true,
            data: expect.objectContaining({ topicName: 'my-topic' }),
          })
        );
      });
    });

    it('new topic calls createTopic RPC', async () => {
      const user = userEvent.setup();
      const createTopicMock = rs.fn().mockReturnValue(
        create(CreateTopicResponseSchema, {
          topicName: 'new-topic',
          partitionCount: 1,
          replicationFactor: 3,
        })
      );
      const transport = createTransport({ createTopicMock });

      render(<TestHarness onResult={() => {}} selectionMode="new" />, { transport });

      const input = screen.getByPlaceholderText('Enter a topic name');
      await user.type(input, 'new-topic');

      const submitBtn = screen.getByTestId('submit');
      await user.click(submitBtn);

      await waitFor(() => {
        expect(createTopicMock).toHaveBeenCalled();
      });
    });

    it('new topic returns success result', async () => {
      const user = userEvent.setup();
      const transport = createTransport();

      let result: unknown;
      render(
        <TestHarness
          onResult={(r) => {
            result = r;
          }}
          selectionMode="new"
        />,
        { transport }
      );

      const input = screen.getByPlaceholderText('Enter a topic name');
      await user.type(input, 'new-topic');

      const submitBtn = screen.getByTestId('submit');
      await user.click(submitBtn);

      await waitFor(() => {
        expect(result).toEqual(
          expect.objectContaining({
            success: true,
            message: expect.stringMatching(/Topic ".*" created/),
          })
        );
      });
    });

    it('empty topic name rejected', async () => {
      const user = userEvent.setup();
      const transport = createTransport();

      let result: unknown;
      render(
        <TestHarness
          onResult={(r) => {
            result = r;
          }}
          selectionMode="new"
        />,
        { transport }
      );

      // Do not type anything — leave topic name empty
      const submitBtn = screen.getByTestId('submit');
      await user.click(submitBtn);

      await waitFor(() => {
        expect(result).toEqual(expect.objectContaining({ success: false }));
      });
    });

    it('invalid characters rejected', async () => {
      const user = userEvent.setup();
      const transport = createTransport();

      let result: unknown;
      render(
        <TestHarness
          onResult={(r) => {
            result = r;
          }}
          selectionMode="new"
        />,
        { transport }
      );

      const input = screen.getByPlaceholderText('Enter a topic name');
      await user.type(input, 'bad topic name');

      const submitBtn = screen.getByTestId('submit');
      await user.click(submitBtn);

      await waitFor(() => {
        expect(result).toEqual(expect.objectContaining({ success: false }));
      });
    });

    it('a createTopic error is reported once, by the mutation', async () => {
      const toasts = spyOnToasts();
      const result = await submitNewTopicAgainst(
        rs.fn().mockRejectedValue(new ConnectError('topic creation failed', Code.Internal))
      );

      // No error in the result, so the dialogs that host this step don't toast it again.
      await waitFor(() => {
        expect(result.current).toEqual({ success: false });
      });
      expect(toasts).toHaveBeenCalledTimes(1);
      expect(toasts).toHaveBeenCalledWith(aToast('error', 'Failed to create topic: topic creation failed'));
      toasts.mockRestore();
    });
  });

  describe('topic selection modes', () => {
    it('selectionMode=new hides existing/new toggle', () => {
      const transport = createTransport();

      render(<TestHarness onResult={() => {}} selectionMode="new" />, { transport });

      expect(screen.queryByRole('button', { name: 'Existing' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'New' })).not.toBeInTheDocument();
    });

    it('selectionMode=existing shows combobox', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createTopicsResponse(['topic-a'])),
      });
      const transport = createTransport();

      render(<TestHarness onResult={() => {}} selectionMode="existing" />, { transport });

      const combobox = await screen.findByPlaceholderText('Select a topic');
      expect(combobox).toBeInTheDocument();
    });

    it('existing topic alert shown in create mode when name matches', async () => {
      const user = userEvent.setup();
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createTopicsResponse(['existing-topic'])),
      });
      const transport = createTransport();

      render(<TestHarness onResult={() => {}} selectionMode="both" />, { transport });

      // Wait for topics to load
      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalled();
      });

      // Switch to "New" tab (single-select ToggleGroupItem renders as a Base UI toggle button (aria-pressed))
      const newButton = await screen.findByRole('button', { name: 'New' });
      await user.click(newButton);

      // Type a name matching an existing topic
      const input = screen.getByPlaceholderText('Enter a topic name');
      await user.type(input, 'existing-topic');

      // Assert alert about existing topic appears
      await waitFor(() => {
        expect(screen.getByText(/already exists/)).toBeInTheDocument();
      });
    });

    it('selectionMode=both renders toggle group', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createTopicsResponse(['t1'])),
      });
      const transport = createTransport();

      render(<TestHarness onResult={() => {}} selectionMode="both" />, { transport });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Existing' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
      });
    });
  });
});

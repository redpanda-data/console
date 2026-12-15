import { PayloadEncoding } from 'protogen/redpanda/api/console/v1alpha1/common_pb';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createMessageSearch, type MessageSearch, type MessageSearchRequest } from 'state/backend-api';
import type { TopicMessage } from 'state/rest-interfaces';
import { PartitionOffsetOrigin } from 'types/topic-settings';
import { deferEffectUpdate } from 'utils/defer-effect-update';
import { reportActionError } from 'utils/toast.utils';
import { encodeBase64 } from 'utils/utils';

type LogState = { messages: TopicMessage[]; isComplete: boolean };
type StartSearch = (search: MessageSearch, request: MessageSearchRequest) => Promise<TopicMessage[]>;
const EMPTY_LOGS: LogState = { messages: [], isComplete: false };

function logRequest(topicName: string, key: string): MessageSearchRequest {
  const startTime = new Date();
  startTime.setHours(startTime.getHours() - 5);
  return {
    topicName,
    partitionId: -1,
    startOffset: PartitionOffsetOrigin.Timestamp,
    startTimestamp: startTime.getTime(),
    maxResults: 1000,
    filterInterpreterCode: encodeBase64(`return key == ${JSON.stringify(key)};`),
    includeRawPayload: false,
    keyDeserializer: PayloadEncoding.UNSPECIFIED,
    valueDeserializer: PayloadEncoding.UNSPECIFIED,
  };
}

function loadPayload(topicName: string, partitionId: number, offset: number, signal: AbortSignal) {
  return createMessageSearch().startSearch(
    {
      topicName,
      partitionId,
      startOffset: offset,
      startTimestamp: 0,
      maxResults: 1,
      filterInterpreterCode: '',
      includeRawPayload: true,
      ignoreSizeLimit: true,
      keyDeserializer: PayloadEncoding.UNSPECIFIED,
      valueDeserializer: PayloadEncoding.UNSPECIFIED,
    },
    signal
  );
}

function streamLogs(request: MessageSearchRequest, start: StartSearch, publish: (state: LogState) => void) {
  const search = createMessageSearch();
  const controller = new AbortController();
  // Keep expanded rows through the next batch, without retaining rows evicted by the stream.
  const expanded = new WeakMap<TopicMessage, TopicMessage>();
  let isComplete = false;
  let last: TopicMessage | undefined;

  const publishMessages = () => {
    if (!controller.signal.aborted) {
      publish({ messages: search.messages.map((message) => expanded.get(message) ?? message), isComplete });
    }
  };

  // A sliding window may advance without changing length. No new tail means no table update.
  const interval = setInterval(() => {
    const tail = search.messages.at(-1);
    if (last !== tail) {
      last = tail;
      publishMessages();
    }
  }, 200);

  start(search, request)
    .finally(() => {
      clearInterval(interval);
      isComplete = true;
      publishMessages();
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) {
        reportActionError(error);
      }
    });

  return {
    async loadLargeMessage(partitionID: number, offset: number) {
      const row = search.messages.find((message) => message.partitionID === partitionID && message.offset === offset);
      if (!row) {
        return;
      }
      const loaded = await loadPayload(request.topicName, partitionID, offset, controller.signal).catch(
        (error: unknown) => {
          if (controller.signal.aborted) {
            return [];
          }
          throw error;
        }
      );
      if (controller.signal.aborted) {
        return;
      }
      if (loaded.length !== 1 || loaded[0].partitionID !== partitionID || loaded[0].offset !== offset) {
        throw new Error("LoadLargeMessage: Couldn't load the requested message");
      }
      expanded.set(row, loaded[0]);
      publishMessages();
    },
    stop() {
      clearInterval(interval);
      controller.abort();
      search.stopSearch();
    },
  };
}

/** One stream owns the table and any payload requests until refresh, navigation or unmount. */
export function useLogMessages(topicName: string, key: string, start: StartSearch) {
  const [state, setState] = useState(EMPTY_LOGS);
  const current = useRef<ReturnType<typeof streamLogs> | null>(null);

  const restart = useCallback(() => {
    current.current?.stop();
    current.current = streamLogs(logRequest(topicName, key), start, setState);
  }, [topicName, key, start]);

  useEffect(() => {
    const cancelReset = deferEffectUpdate(() => setState(EMPTY_LOGS));
    restart();
    return () => {
      cancelReset();
      current.current?.stop();
      current.current = null;
    };
  }, [restart]);

  const loadLargeMessage = useCallback(async (partitionID: number, offset: number) => {
    await current.current?.loadLargeMessage(partitionID, offset);
  }, []);

  const refresh = () => {
    setState(EMPTY_LOGS);
    restart();
  };

  return { ...state, loadLargeMessage, refresh };
}

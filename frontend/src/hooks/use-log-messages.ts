import { ConnectError } from '@connectrpc/connect';
import { useCallback, useEffect, useRef, useState } from 'react';

import { PayloadEncoding } from '../protogen/redpanda/api/console/v1alpha1/common_pb';
import { createMessageSearch, type MessageSearchRequest } from '../state/backend-api';
import type { TopicMessage } from '../state/rest-interfaces';
import { PartitionOffsetOrigin } from '../state/ui';
import { encodeBase64 } from '../utils/utils';

/** The log pages tell users which window they see, so change their text with this. */
const LOG_WINDOW_HOURS = 5;
const PUBLISH_INTERVAL_MS = 200;

type LogState = { messages: TopicMessage[]; isComplete: boolean; error?: string };

const EMPTY_LOGS: LogState = { messages: [], isComplete: false };

function logRequest(topicName: string, key: string): MessageSearchRequest {
  const startTime = new Date();
  startTime.setHours(startTime.getHours() - LOG_WINDOW_HOURS);
  return {
    topicName,
    partitionId: -1,
    startOffset: PartitionOffsetOrigin.Timestamp,
    startTimestamp: startTime.getTime(),
    maxResults: 1000,
    // The key is a user-chosen name, so it is quoted rather than pasted into the code.
    filterInterpreterCode: encodeBase64(`return key == ${JSON.stringify(key)};`),
    includeRawPayload: false,
    keyDeserializer: PayloadEncoding.UNSPECIFIED,
    valueDeserializer: PayloadEncoding.UNSPECIFIED,
  };
}

function fullMessageRequest(topicName: string, partitionId: number, offset: number): MessageSearchRequest {
  return {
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
  };
}

/** The logs topic is created by the first record written to it, so until then an empty table is right. */
function describeFailure(cause: unknown) {
  const { rawMessage } = ConnectError.from(cause);
  return rawMessage.includes('UNKNOWN_TOPIC_OR_PARTITION') ? undefined : rawMessage;
}

/** Runs one search and publishes its messages. Once stopped, it publishes nothing more. */
function streamLogs(topicName: string, key: string, publish: (state: LogState) => void) {
  const search = createMessageSearch();
  const controller = new AbortController();
  // The search keeps the truncated records, so the full ones are swapped in on every publish.
  const loaded = new WeakMap<TopicMessage, TopicMessage>();
  let outcome: Omit<LogState, 'messages'> = { isComplete: false };
  let publishedCount = 0;

  const publishMessages = () => {
    if (!controller.signal.aborted) {
      publishedCount = search.messages.length;
      publish({ messages: search.messages.map((message) => loaded.get(message) ?? message), ...outcome });
    }
  };

  const interval = setInterval(() => {
    if (search.messages.length !== publishedCount) {
      publishMessages();
    }
  }, PUBLISH_INTERVAL_MS);

  const finish = (error?: string) => {
    clearInterval(interval);
    outcome = { isComplete: true, error };
    publishMessages();
  };

  search.startSearch(logRequest(topicName, key)).then(
    () => finish(),
    (cause: unknown) => finish(describeFailure(cause))
  );

  return {
    async loadLargeMessage(partitionID: number, offset: number) {
      const [full] = await createMessageSearch().startSearch(
        fullMessageRequest(topicName, partitionID, offset),
        controller.signal
      );
      if (controller.signal.aborted) {
        return;
      }
      // The next offset answers for a record that retention has deleted.
      if (full?.partitionID !== partitionID || full.offset !== offset) {
        throw new Error("Couldn't load the full message. It may no longer be in the logs topic.");
      }
      const truncated = search.messages.find((x) => x.partitionID === partitionID && x.offset === offset);
      if (truncated) {
        loaded.set(truncated, full);
        publishMessages();
      }
    },
    stop() {
      clearInterval(interval);
      controller.abort();
      search.stopSearch();
    },
  };
}

/** Streams the last hours of the messages keyed `key`, and loads a truncated message in full on demand. */
export function useLogMessages(topicName: string, key: string) {
  const [logState, setLogState] = useState(EMPTY_LOGS);
  const stream = useRef<ReturnType<typeof streamLogs> | null>(null);

  const restart = useCallback(() => {
    stream.current?.stop();
    setLogState(EMPTY_LOGS);
    stream.current = streamLogs(topicName, key, setLogState);
  }, [topicName, key]);

  useEffect(() => {
    restart();
    return () => stream.current?.stop();
  }, [restart]);

  const loadLargeMessage = useCallback(async (partitionID: number, offset: number) => {
    await stream.current?.loadLargeMessage(partitionID, offset);
  }, []);

  return { ...logState, loadLargeMessage, refresh: restart };
}

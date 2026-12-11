// Copyright 2026 Redpanda Data, Inc.

/** Rejection handler for work nobody awaits. Use it when the callee or its store already shows the failure to the user. */
export function logError(error: unknown) {
  // biome-ignore lint/suspicious/noConsole: a detached failure must stay visible to whoever is debugging it
  console.error(error);
}

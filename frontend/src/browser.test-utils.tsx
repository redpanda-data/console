// Copyright 2026 Redpanda Data, Inc.

import type { Transport } from '@connectrpc/connect';
import { TransportProvider } from '@connectrpc/connect-query';
import { onTestFinished } from '@rstest/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { editor } from 'monaco-editor';
import type { ReactElement } from 'react';

export function renderWithTransport(ui: ReactElement, transport: Transport) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </TransportProvider>
  );
}

export function openMonaco(value: string) {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.height = '160px';
  // WARNING: Keep occurrence highlighting off; Monaco leaves its cancelled timer unhandled when an editor closes.
  const instance = editor.create(host, { value, occurrencesHighlight: 'off' });
  instance.setPosition({ lineNumber: 1, column: value.length + 1 });
  onTestFinished(() => {
    instance.getModel()?.dispose();
    instance.dispose();
    host.remove();
  });
  return instance;
}

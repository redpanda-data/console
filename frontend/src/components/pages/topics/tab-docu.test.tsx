// Copyright 2026 Redpanda Data, Inc.

import { act, render, waitFor } from '@testing-library/react';
import * as highlighter from 'components/redpanda-ui/lib/highlighter';
import { api } from 'state/backend-api';
import type { Topic } from 'state/rest-interfaces';

import { TopicDocumentation } from './tab-docu';

const topic: Topic = {
  topicName: 'documentation-highlighting',
  isInternal: false,
  partitionCount: 1,
  replicationFactor: 1,
  cleanupPolicy: 'delete',
  documentation: 'AVAILABLE',
  logDirSummary: { totalSizeBytes: 0, replicaErrors: [], hint: null },
  allowedActions: ['all'],
};

function renderDocumentation(text: string) {
  api.topicDocumentation.set(topic.topicName, { isEnabled: true, markdown: null, text });
  return render(<TopicDocumentation topic={topic} />);
}

afterEach(() => {
  api.topicDocumentation.delete(topic.topicName);
  rs.restoreAllMocks();
});

function deferHighlighter() {
  const ready = Promise.withResolvers<void>();
  const originalLoad = highlighter.loadHighlighter;
  rs.spyOn(highlighter, 'loadHighlighter').mockImplementation(async (language) => {
    await ready.promise;
    return originalLoad(language);
  });
  return ready;
}

describe('topic documentation code', () => {
  it('keeps indentation, blank lines and line boundaries while loading and after highlighting', async () => {
    const ready = deferHighlighter();
    const { container } = renderDocumentation('```json\n{\n  "hello": "world",\n\n  "count": 2\n}\n```');
    const lines = () => container.querySelector('code')?.textContent;
    const expected = '{\n  "hello": "world",\n\n  "count": 2\n}';
    expect(lines()).toEqual(expected);
    expect(container.querySelector('[data-highlight-pending]')).not.toBeNull();
    await act(() => {
      ready.resolve();
    });
    await waitFor(() => {
      expect(container.querySelector('[data-highlight-pending]')).toBeNull();
    });
    expect(lines()).toEqual(expected);
    expect(container.querySelector('[data-slot="code-block-token"]')).not.toBeNull();
  });

  it('colors code when options follow the language in the label', async () => {
    const { container } = renderDocumentation('```json{1,3}\n{"hello": "world"}\n```');
    await waitFor(() => {
      expect(container.querySelector('[data-slot="code-block-token"]')).not.toBeNull();
    });
    expect(container.querySelector('code')?.textContent).toBe('{"hello": "world"}');
  });

  it.each([
    ['unknown language', '```not-a-language\nfirst\n  second\n```', 'first\n  second'],
    [
      'label that starts with a known language',
      '```ansi-log\n\u001b[31mfirst\u001b[0m\n```',
      '\u001b[31mfirst\u001b[0m',
    ],
    [
      'file name that starts with a known language',
      '```ansi.log\n\u001b[31mfirst\u001b[0m\n```',
      '\u001b[31mfirst\u001b[0m',
    ],
    [
      'attribute label that contains a language class',
      '```{#language-ansi .text}\n\u001b[31mfirst\u001b[0m\n```',
      '\u001b[31mfirst\u001b[0m\n',
    ],
    ['unlabelled fence', '```\nfirst\n  second\n```', 'first\n  second\n'],
    ['inline code', 'An inline `value <tag>` example.', 'value <tag>'],
  ])('renders %s as readable text', (_name, markdown, expected) => {
    const { container } = renderDocumentation(markdown);
    expect(container.querySelector('code')?.textContent).toBe(expected);
    expect(container.querySelector('[data-highlight-pending]')).toBeNull();
  });

  it('renders HTML code as text rather than executable markup', async () => {
    const code = '<img src="x" onerror="alert(1)">\n<script>alert(1)</script>';
    // Compile the real HTML grammar before starting the DOM completion assertion.
    const html = await highlighter.loadHighlighter('html');
    expect(html).not.toBeNull();
    html?.highlight(code);
    const { container } = renderDocumentation(`\`\`\`html\n${code}\n\`\`\``);
    await waitFor(
      () => {
        expect(container.querySelector('[data-highlight-pending]')).toBeNull();
      },
      { timeout: 5000 }
    );
    expect(container.querySelector('code')?.textContent).toBe(code);
    expect(container.querySelector('img, script')).toBeNull();
  });
});

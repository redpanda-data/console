// Copyright 2026 Redpanda Data, Inc.

import { expect, rs, test } from '@rstest/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy, useDeferredValue, useState } from 'react';

import { LoadingBoundary } from './loading-boundary';

function Draft() {
  const [value, setValue] = useState('');
  const saved = useDeferredValue(value);
  return (
    <>
      <input aria-label="Draft" onChange={(event) => setValue(event.target.value)} value={value} />
      <output>{saved}</output>
    </>
  );
}

test('fades the fallback once, then leaves deferred updates to its content alone', async () => {
  const user = userEvent.setup();
  const startViewTransition = rs.spyOn(document, 'startViewTransition');
  const loaded = Promise.withResolvers<{ default: typeof Draft }>();
  const LazyDraft = lazy(() => loaded.promise);
  render(
    <LoadingBoundary fallback={<p role="status">Loading editor</p>}>
      <LazyDraft />
    </LoadingBoundary>
  );
  expect(screen.getByRole('status')).toBeVisible();

  loaded.resolve({ default: Draft });
  const draft = await screen.findByRole('textbox', { name: 'Draft' });
  await startViewTransition.mock.results.at(0)?.value.finished;
  expect(startViewTransition).toHaveBeenCalledTimes(1);

  await user.type(draft, 'abc');
  await expect.poll(() => screen.getByText('abc').tagName).toBe('OUTPUT');
  expect(startViewTransition).toHaveBeenCalledTimes(1);
});

---
title: No UI Rendering Tests
impact: MEDIUM
impactDescription: UI component rendering is tested in the UI registry, not in feature code
tags: ui, rendering, registry
---

## No UI Rendering Tests

**Impact:** MEDIUM - UI component rendering is tested in the UI registry, not in feature code

UI components in `src/components/redpanda-ui/` have their own tests. Don't duplicate these tests in feature code. Focus integration tests on business logic and API calls.

**Incorrect:**
```tsx
// UserCard.test.tsx - WRONG: testing visual rendering
import { render, screen } from 'test-utils';
import { UserCard } from './UserCard';

test('displays user avatar', () => {
  render(<UserCard user={mockUser} />);
  expect(screen.getByRole('img')).toHaveAttribute('src', mockUser.avatar);
});

test('applies correct styling for admin role', () => {
  render(<UserCard user={{ ...mockUser, role: 'admin' }} />);
  expect(screen.getByTestId('badge')).toHaveClass('bg-surface-destructive');
});
```

**Correct:**
```tsx
// UserCard.test.tsx - CORRECT: testing business logic only
import { fireEvent, render, screen, waitFor } from 'test-utils';
import { createRouterTransport } from '@connectrpc/connect';
import { UserCard } from './UserCard';

test('deletes the user after confirmation', async () => {
  const deleted: string[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(deleteUser, ({ name }) => {
      deleted.push(name);
      return {};
    });
  });
  render(<UserCard user={{ name: 'bob' }} />, { transport });

  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));

  await waitFor(() => expect(deleted).toEqual(['bob']));
});
```

## What to Test vs What Not to Test

| Test | Don't Test |
|------|------------|
| API calls triggered by interactions | CSS classes, colors, sizes |
| Form validation on submit | Component layout |
| Error states from API failures | Icon rendering |
| Loading states during fetch | Typography styles |
| Business logic decisions | Animation effects |

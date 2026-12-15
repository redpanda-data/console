import { deferEffectUpdate } from './defer-effect-update';
import { expect, test } from 'bun:test';

test('only runs the current effect update after cleanup and restart', async () => {
  const updates: string[] = [];
  const cancel = deferEffectUpdate(() => {
    updates.push('obsolete');
  });
  cancel();
  deferEffectUpdate(() => {
    updates.push('current');
  });

  expect(updates).toStrictEqual([]);
  await Promise.resolve();
  expect(updates).toStrictEqual(['current']);
});

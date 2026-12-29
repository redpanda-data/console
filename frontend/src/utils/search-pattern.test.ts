import { compileSearchPattern } from './search-pattern';
import { describe, expect, test } from 'bun:test';

describe('compileSearchPattern', () => {
  test.each([
    ['^ord.*s$', 'Orders'],
    [String.raw`my\-topic`, 'my-topic'],
    [String.raw`my\_topic`, 'my_topic'],
    ['foo]', 'foo]'],
    ['a{', 'a{b}'],
    ['a{,3}', 'a{,3}'],
    [String.raw`[a-c]{2}\-\d]`, 'ab-1]'],
    [String.raw`\[x\]}`, '[x]}'],
    [String.raw`a[\_\-]b`, 'a-b'],
  ])('%s finds %s', (pattern, name) => {
    expect(name).toMatch(compileSearchPattern(pattern));
  });

  test.each([
    [String.raw`my\-topic`, 'my_topic'],
    [String.raw`a{2}\-`, 'a-'],
    ['a{', 'aa'],
  ])('%s skips %s', (pattern, name) => {
    expect(name).not.toMatch(compileSearchPattern(pattern));
  });

  test.each(['[invalid(', '(', '*', '\\'])('%s is not a pattern', (pattern) => {
    expect(() => compileSearchPattern(pattern)).toThrow(SyntaxError);
  });
});

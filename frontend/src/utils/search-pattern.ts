const LONE_SYNTAX = /\\.|\[(?:\\.|[^\]\\])*\]|\{\d+(?:,\d*)?\}|[\]{}]/gsu;
const ESCAPE = /\\./gsu;
const UNICODE_MODE_ESCAPE = /^\\[a-z\d^$\\.*+?()[\]{}|/]/iu;

const dropNeedlessEscape = (sequence: string) => (UNICODE_MODE_ESCAPE.test(sequence) ? sequence : sequence.slice(1));

const toUnicodeMode = (token: string) => {
  if (token.startsWith('\\')) {
    return dropNeedlessEscape(token);
  }
  if (token.length === 1) {
    return `\\${token}`;
  }
  return token.replace(ESCAPE, (sequence) => (sequence === '\\-' ? sequence : dropNeedlessEscape(sequence)));
};

/**
 * Compiles a pattern typed into a list filter, ignoring case. Unicode mode rejects patterns people do type,
 * such as `foo]`, `a{` or `my\-topic`, so those are rewritten to mean what they mean without it.
 *
 * @throws SyntaxError when the pattern is invalid in either mode.
 */
export function compileSearchPattern(pattern: string) {
  try {
    return new RegExp(pattern, 'iu'); // nosemgrep: detect-non-literal-regexp -- client-side UI filter, user only affects their own session
  } catch {
    return new RegExp(pattern.replace(LONE_SYNTAX, toUnicodeMode), 'iu'); // nosemgrep: detect-non-literal-regexp -- client-side UI filter, user only affects their own session
  }
}

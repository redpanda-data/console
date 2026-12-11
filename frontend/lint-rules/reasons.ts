const JIRA_KEY = /\b[A-Z][A-Z0-9]{1,9}-[1-9]\d*\b/u;
const GITHUB_ISSUE =
  /(?:^|[\s(])(?:[\w.-]+\/[\w.-]+)?#[1-9]\d*\b|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/\d+/u;
const URL = /https?:\/\/\S+/gu;
const REFERENCES = new RegExp(`${JIRA_KEY.source}|${GITHUB_ISSUE.source}`, 'gu');
const PLACEHOLDER = /<[^>]*>/gu;
const WORD = /\p{L}[\p{L}\p{N}'’-]*/gu;
const FILLER = new Set([
  'a',
  'above',
  'an',
  'and',
  'as',
  'at',
  'be',
  'because',
  'below',
  'biome',
  'by',
  'disable',
  'disabled',
  'eslint',
  'explanation',
  'fine',
  'fixme',
  'for',
  'hack',
  'here',
  'ignore',
  'ignored',
  'in',
  'intended',
  'intentional',
  'intentionally',
  'is',
  'it',
  'its',
  'later',
  'lint',
  'necessary',
  'needed',
  'of',
  'ok',
  'okay',
  'on',
  'or',
  'oxlint',
  'reason',
  'required',
  'rule',
  'see',
  'skip',
  'skipped',
  'suppress',
  'suppressed',
  'tbd',
  'temp',
  'temporary',
  'that',
  'the',
  'this',
  'to',
  'todo',
  'we',
  'wip',
  'workaround',
  'xxx',
]);
const MINIMUM_WORDS = 2;

/** True when the text names a Jira key (UX-1234) or a GitHub issue (#12, owner/repo#12, issue URL). */
export function hasTrackingIssue(text: string) {
  return JIRA_KEY.test(text) || GITHUB_ISSUE.test(text);
}

/**
 * True when, past references and filler, at least two words remain to say why.
 *
 * Rejects blank explanations, placeholders and filler. This is a lexical check, not a judgment that an explanation is correct.
 */
export function hasSubstantiveReason(text: string) {
  const prose = text.replace(URL, ' ').replace(REFERENCES, ' ').replace(PLACEHOLDER, ' ');
  const words = (prose.match(WORD) ?? []).filter((word) => !FILLER.has(word.toLowerCase()));
  return words.length >= MINIMUM_WORDS;
}

// WARNING: Match directives only at the start of a real comment; text in strings, JSX or mid-sentence prose is not a suppression.
const TS_DIRECTIVE = /^\s*\*?\s*@ts-(?<directive>expect-error|ignore|nocheck)(?![\w-])(?<rest>[\s\S]*)$/u;
const LINT_DIRECTIVE =
  /^\s*\*?\s*oxlint-(?<directive>disable|disable-line|disable-next-line|enable)(?![\w-])(?<rest>[\s\S]*)$/u;
const BIOME_DIRECTIVE = /^\s*\*?\s*biome-ignore(?<directive>-all|-start|-end)?(?![\w-])(?<rest>[\s\S]*)$/u;
const LINT_JUSTIFICATION = /\s-{2,}\s(?<reason>[\s\S]*)$/u;
const LEADING_PUNCTUATION = /^[\s:-]+/u;

export type Suppression = { tool: 'biome' | 'lint' | 'ts'; directive: string; reason: string };

function biomeExplanation(rest: string) {
  let depth = 0;
  for (let index = 0; index < rest.length; index += 1) {
    const character = rest[index];
    depth += Number(character === '(') - Number(character === ')');
    if (character === ':' && depth === 0) {
      return rest.slice(index + 1);
    }
  }
  return '';
}

/**
 * A comment's suppression directive and the explanation written on it, if it is one.
 *
 * Read actual comments only. A rule's parenthesized category can contain a colon, so Biome reasons begin after that category.
 */
export function parseSuppression(comment: string) {
  const ts = TS_DIRECTIVE.exec(comment)?.groups;
  if (ts) {
    return {
      tool: 'ts',
      directive: ts.directive ?? '',
      reason: (ts.rest ?? '').replace(LEADING_PUNCTUATION, ''),
    } satisfies Suppression;
  }
  const lint = LINT_DIRECTIVE.exec(comment)?.groups;
  if (lint) {
    return {
      tool: 'lint',
      directive: lint.directive ?? '',
      reason: LINT_JUSTIFICATION.exec(lint.rest ?? '')?.groups?.reason ?? '',
    } satisfies Suppression;
  }
  const biome = BIOME_DIRECTIVE.exec(comment)?.groups;
  if (biome) {
    return {
      tool: 'biome',
      directive: biome.directive ?? '',
      reason: biomeExplanation(biome.rest ?? ''),
    } satisfies Suppression;
  }
}

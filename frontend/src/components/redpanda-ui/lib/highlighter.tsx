import type { CSSProperties, ReactNode } from 'react';
import type { GrammarState, HighlighterCore } from 'shiki/core';
import type {} from './hast-jsx';
import { omitUndefined } from './utils/omit-undefined';

const languages = {
  bash: () => import('shiki/langs/shellscript.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  log: () => import('shiki/langs/log.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  protobuf: () => import('shiki/langs/proto.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
};

type Language = keyof typeof languages;

const LANGUAGE_CLASS_PREFIX = /^language-/;

const aliases: Record<string, Language> = {
  golang: 'go',
  js: 'javascript',
  md: 'markdown',
  proto: 'protobuf',
  ps1: 'powershell',
  py: 'python',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  ts: 'typescript',
  yml: 'yaml',
  zsh: 'bash',
};

const THEMES = { light: 'github-light-high-contrast', dark: 'github-dark-default' } as const;

let highlighter: Promise<HighlighterCore> | undefined;

function getHighlighter() {
  highlighter ??= Promise.all([import('shiki/core'), import('shiki/engine/javascript')])
    .then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }]) =>
      createHighlighterCore({
        themes: [import('shiki/themes/github-light-high-contrast.mjs'), import('shiki/themes/github-dark-default.mjs')],
        langs: [],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      })
    )
    .catch((error: unknown) => {
      highlighter = undefined;
      throw error;
    });

  return highlighter;
}

const SGR_START = '\u001b[';
const SGR_PARAMS = /^[0-9;]*$/;

const ANSI_CSI = /^\[[0-?]*[ -/]*[@-~]/;
const ANSI_CHARSET = /^[()][0-9A-Z]/i;
const ANSI_SGR = /^\[[0-9;:]*m$/;

/** Remove complete CSI/charset controls for readable logs, not terminal screen emulation. */
export function stripAnsiControls(code: string, preserveSgr = false) {
  const [first, ...escaped] = code.split('\u001b');
  return [
    first,
    ...escaped.map((part) => {
      const control = ANSI_CSI.exec(part)?.[0] ?? ANSI_CHARSET.exec(part)?.[0];
      return control === undefined || (preserveSgr && ANSI_SGR.test(control))
        ? `\u001b${part}`
        : part.slice(control.length);
    }),
  ].join('');
}

/**
 * Where ANSI output left off: the SGR sequences still in force at the end of the last chunk.
 * Prefixed to the next chunk, they colour it the way one piece would have been.
 */
interface AnsiState {
  kind: 'ansi';
  open: string;
}

/** Grammar state for a language, or the open SGR sequences for ANSI output. */
export type HighlightState = GrammarState | AnsiState;

const isAnsiState = (state: HighlightState | undefined): state is AnsiState => state !== undefined && 'kind' in state;

function openSequences(text: string, before: string) {
  let open = before;
  for (let at = text.indexOf(SGR_START); at !== -1; at = text.indexOf(SGR_START, at + SGR_START.length)) {
    const end = text.indexOf('m', at + SGR_START.length);
    const params = end === -1 ? null : text.slice(at + SGR_START.length, end);
    if (params === null || !SGR_PARAMS.test(params)) {
      continue;
    }
    const sequence = text.slice(at, end + 1);
    if (params === '' || params === '0') {
      open = '';
    } else if (params.startsWith('0;')) {
      open = sequence;
    } else {
      open += sequence;
    }
  }
  return open;
}

function isLanguage(value: string): value is Language {
  return Object.hasOwn(languages, value);
}

export function resolveLanguage(language: string) {
  const name = language.toLowerCase().replace(LANGUAGE_CLASS_PREFIX, '');

  if (name === 'ansi') {
    return name;
  }

  if (isLanguage(name)) {
    return name;
  }

  return aliases[name] ?? null;
}

export interface CodeHighlighter {
  /**
   * One React node per line, and the state after the last line. Pass that state back to continue
   * where the code left off.
   */
  highlight: (code: string, state?: HighlightState) => { lines: ReactNode[]; state: HighlightState | undefined };
}

/** Loads a language and returns a highlighter for it, or null for a language that is not listed. */
export async function loadHighlighter(language: string) {
  const lang = resolveLanguage(language);

  if (lang === null) {
    return null;
  }

  const shiki = await getHighlighter();

  if (lang !== 'ansi' && !shiki.getLoadedLanguages().includes(lang)) {
    await shiki.loadLanguage(languages[lang]);
  }

  return {
    highlight(code, state?: HighlightState) {
      const ansiOpen = isAnsiState(state) ? state.open : '';
      const grammarState = isAnsiState(state) ? undefined : state;
      const source = lang === 'ansi' ? stripAnsiControls(code, true) : code;
      const tokens = shiki.codeToTokens(
        lang === 'ansi' ? ansiOpen + source : source,
        omitUndefined({
          lang,
          themes: THEMES,
          defaultColor: false,
          grammarState,
        })
      ).tokens;

      return {
        lines: tokens.map((line) =>
          line.map((token, index) => {
            const style: CSSProperties & Record<'--shiki-light' | '--shiki-dark', string | undefined> = {
              '--shiki-light': token.htmlStyle?.['--shiki-light'],
              '--shiki-dark': token.htmlStyle?.['--shiki-dark'],
            };
            return (
              <span className="code-token" data-slot="code-block-token" key={index} style={style}>
                {token.content}
              </span>
            );
          })
        ),
        state:
          lang === 'ansi' ? { kind: 'ansi', open: openSequences(source, ansiOpen) } : shiki.getLastGrammarState(tokens),
      };
    },
  } satisfies CodeHighlighter | null;
}

/**
 * One React node per line, or null for a language that is not listed. Async, so a Server Component
 * can highlight and keep Shiki out of the client bundle.
 */
export async function highlightCode(code: string, language: string) {
  const codeHighlighter = await loadHighlighter(language);

  return (codeHighlighter === null ? null : codeHighlighter.highlight(code).lines) satisfies ReactNode[] | null;
}

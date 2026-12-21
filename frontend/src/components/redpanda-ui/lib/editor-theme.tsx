import { requireDefined } from './utils/require-defined';

const EDITOR_TOKENS = {
  background: '--color-background',
  foreground: '--color-foreground',
  comment: '--color-subtle',
  gutter: '--color-surface-subtle',
  gutterForeground: '--color-subtle',
  lineHighlight: '--color-accent',
  selection: '--color-selected-wash',
  cursor: '--color-foreground',
  border: '--color-border',
  literal: '--color-syntax-literal',
  keyword: '--color-syntax-keyword',
  string: '--color-syntax-string',
  operator: '--color-syntax-operator',
  invalid: '--color-destructive',
} as const;

export type EditorTokenName = keyof typeof EDITOR_TOKENS;

const hexChannel = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
const RGB_PARTS = /-?[\d.]+/g;

const toHex = (painted: string) => {
  const parts = (painted.match(RGB_PARTS) ?? []).map(Number);
  if (parts.length < 3) {
    return '#000000';
  }
  const alpha =
    parts.length > 3 && requireDefined(parts[3], 'index.tsx: expected parts[3]') < 1
      ? hexChannel(requireDefined(parts[3], 'index.tsx: expected parts[3]') * 255)
      : '';
  return `#${hexChannel(requireDefined(parts[0], 'index.tsx: expected parts[0]'))}${hexChannel(requireDefined(parts[1], 'index.tsx: expected parts[1]'))}${hexChannel(requireDefined(parts[2], 'index.tsx: expected parts[2]'))}${alpha}`;
};

/** One probe for every token, appended to `container` so it inherits the theme. */
export function resolveEditorTokens(container: HTMLElement = document.body) {
  const probe = document.createElement('span');
  probe.style.display = 'none';
  container.append(probe);

  const readToken = (token: string) => {
    probe.style.color = `var(${token})`;
    return toHex(getComputedStyle(probe).color);
  };
  try {
    return {
      background: readToken(EDITOR_TOKENS.background),
      foreground: readToken(EDITOR_TOKENS.foreground),
      comment: readToken(EDITOR_TOKENS.comment),
      gutter: readToken(EDITOR_TOKENS.gutter),
      gutterForeground: readToken(EDITOR_TOKENS.gutterForeground),
      lineHighlight: readToken(EDITOR_TOKENS.lineHighlight),
      selection: readToken(EDITOR_TOKENS.selection),
      cursor: readToken(EDITOR_TOKENS.cursor),
      border: readToken(EDITOR_TOKENS.border),
      literal: readToken(EDITOR_TOKENS.literal),
      keyword: readToken(EDITOR_TOKENS.keyword),
      string: readToken(EDITOR_TOKENS.string),
      operator: readToken(EDITOR_TOKENS.operator),
      invalid: readToken(EDITOR_TOKENS.invalid),
    } satisfies Record<EditorTokenName, string>;
  } finally {
    probe.remove();
  }
}

export interface EditorThemeOptions {
  /** Where to read the tokens from, when the editor is not inside `document.body`. */
  container?: HTMLElement;
  /**
   * Leave the background unpainted so the editor sits on whatever ground it is placed on. The
   * gutter follows, since a painted gutter on a transparent editor reads as a seam.
   */
  transparentBackground?: boolean;
}

/** Monaco's `defineTheme` shape, described structurally so this carries no Monaco import. */
export interface EditorTheme {
  base: 'vs' | 'vs-dark';
  colors: Record<string, string>;
  inherit: boolean;
  rules: { token: string; foreground?: string; fontStyle?: string }[];
}

/**
 * `base` follows the resolved background rather than a prop, so a caller cannot pair a light base
 * with a dark ground. `inherit: false` keeps Monaco's defaults out entirely.
 */
export function editorTheme({ transparentBackground = false, container }: EditorThemeOptions = {}) {
  const token = resolveEditorTokens(container);
  const isDark = isDarkGround(token.background);

  return {
    base: isDark ? 'vs-dark' : 'vs',
    inherit: false,
    colors: {
      'editor.background': transparentBackground ? '#00000000' : token.background,
      'editor.foreground': token.foreground,
      'editorGutter.background': transparentBackground ? '#00000000' : token.gutter,
      'editorLineNumber.foreground': token.gutterForeground,
      'editorLineNumber.activeForeground': token.foreground,
      'editor.lineHighlightBackground': token.lineHighlight,
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': token.selection,
      'editorCursor.foreground': token.cursor,
      'editorIndentGuide.background1': token.border,
      'editorWhitespace.foreground': token.border,
    },
    rules: [
      { token: '', foreground: bare(token.foreground) },
      { token: 'comment', foreground: bare(token.comment), fontStyle: 'italic' },
      { token: 'keyword', foreground: bare(token.keyword) },
      { token: 'type', foreground: bare(token.keyword) },
      { token: 'string', foreground: bare(token.string) },
      { token: 'string.yaml', foreground: bare(token.string) },
      { token: 'number', foreground: bare(token.literal) },
      { token: 'constant', foreground: bare(token.literal) },
      { token: 'type.yaml', foreground: bare(token.literal) },
      { token: 'delimiter', foreground: bare(token.operator) },
      { token: 'operator', foreground: bare(token.operator) },
      { token: 'tag', foreground: bare(token.keyword) },
      { token: 'invalid', foreground: bare(token.invalid) },
    ],
  } satisfies EditorTheme;
}

const bare = (hex: string) => hex.replace('#', '').slice(0, 6);

function isDarkGround(hex: string) {
  const parts = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16);
    return Number.isNaN(value) ? 0 : value;
  });
  const channel = (value: number) => {
    const scaled = value / 255;
    return scaled <= 0.040_45 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(requireDefined(parts[0], 'index.tsx: expected parts[0]')) +
      0.7152 * channel(requireDefined(parts[1], 'index.tsx: expected parts[1]')) +
      0.0722 * channel(requireDefined(parts[2], 'index.tsx: expected parts[2]')) <
    0.4
  );
}

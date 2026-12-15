/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { describeHole, findOverrideHoles } from './rule.mts';

const DECL = /^\s*(--color-[a-z0-9-]+)\s*:\s*([^;]+);/i;
const DARK_SELECTOR = /(\[data-theme=['"]?dark['"]?\]|\.dark\b)[^{]*\{/;
const COLOR_PREFIX = /^--color-/;
const VAR_REF = /^var\((--[a-z0-9-]+)\)$/i;
const STATIC_GROUND = /^--color-static-(?:dark|light)$/;

type Block = 'light' | 'dark';

interface Declaration {
  block: Block;
  line: number;
  name: string;
  value: string;
}

export interface AuditOptions {
  /** How the sheet's path is printed in messages. Defaults to `overridesPath`. */
  label?: string;
  overridesPath: string;
  /** Scale prefixes the sheet owns outright (`ink`, `ember`): its palette, not overrides of ours. */
  palettePrefixes?: string[];
  themePath: string;
}

export interface AuditResult {
  failures: string[];
  /** Roles the sheet deliberately leaves to the registry. */
  inheritedCount: number;
  registryCount: number;
  roleCount: number;
  /** Overrides naming a registry role — everything but the sheet's own scales. */
  semanticCount: number;
}

const count = (text: string, char: string) => text.split(char).length - 1;

const parse = (file: string) => {
  const declarations: Declaration[] = [];
  let depth = 0;
  let darkDepth: number | null = null;

  const lines = readFileSync(file, 'utf8').split('\n');
  for (const [index, line] of lines.entries()) {
    const match = DECL.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      declarations.push({
        name: match[1],
        value: match[2].trim(),
        line: index + 1,
        block: darkDepth === null ? 'light' : 'dark',
      });
    }
    const opens = count(line, '{');
    if (opens > 0 && darkDepth === null && DARK_SELECTOR.test(line)) {
      darkDepth = depth;
    }
    depth += opens - count(line, '}');
    if (darkDepth !== null && depth <= darkDepth) {
      darkDepth = null;
    }
  }
  return declarations;
};

const bareName = (name: string) => name.replace(COLOR_PREFIX, '');

interface Sheet {
  isPalette: (name: string) => boolean;
  overrides: Declaration[];
  registryNames: ReadonlySet<string>;
  rel: string;
}

const findDead = ({ rel, registryNames, overrides, isPalette }: Sheet) =>
  overrides.flatMap((declaration) =>
    isPalette(declaration.name) || registryNames.has(declaration.name)
      ? []
      : [`${rel}:${declaration.line}  dead override — theme.css does not declare ${declaration.name}`]
  ) satisfies string[];

const findDuplicates = ({ rel, overrides }: Sheet) => {
  const failures: string[] = [];
  for (const block of ['light', 'dark'] as const) {
    const seen = new Map<string, number>();
    for (const declaration of overrides) {
      if (declaration.block !== block) {
        continue;
      }
      const first = seen.get(declaration.name);
      if (first === undefined) {
        seen.set(declaration.name, declaration.line);
      } else {
        failures.push(
          `${rel}:${declaration.line}  duplicate — ${declaration.name} also declared at line ${first}, so that one is dead`
        );
      }
    }
  }
  return failures;
};

const findUnresolved = ({ rel, registryNames, overrides }: Sheet) => {
  const lightNames = new Set(
    overrides.flatMap((declaration) => (declaration.block === 'light' ? [declaration.name] : []))
  );
  const inScope = (declaration: Declaration, reference: string) =>
    lightNames.has(reference) ||
    registryNames.has(reference) ||
    overrides.some((other) => other.block === declaration.block && other.name === reference);

  return overrides.flatMap((declaration) => {
    const match = VAR_REF.exec(declaration.value);
    if (match?.[1] === undefined || inScope(declaration, match[1])) {
      return [];
    }
    return [
      `${rel}:${declaration.line}  unresolved — ${declaration.name} points at ${match[1]}, which nothing declares`,
    ];
  }) satisfies string[];
};

const findFlippedStatics = ({ rel, overrides }: Sheet) =>
  overrides.flatMap((declaration) =>
    declaration.block === 'dark' && declaration.name.startsWith('--color-static-')
      ? [
          `${rel}:${declaration.line}  flipped — ${declaration.name} is declared in the dark block, but the static-* family is the one family with no dark value by definition. Its paired -foreground does not flip either, so moving the ground here is what puts light ink on a light fill (or dark on dark) in exactly one theme.`,
        ]
      : []
  ) satisfies string[];

const findIncompleteStatics = ({ rel, registryNames, overrides }: Sheet) =>
  overrides.flatMap((ground) => {
    if (ground.block !== 'light' || !STATIC_GROUND.test(ground.name)) {
      return [];
    }
    const ink = `${ground.name}-foreground`;
    return registryNames.has(ink) && overrides.every((declaration) => declaration.name !== ink)
      ? [
          `${rel}:${ground.line}  incomplete — ${ground.name} is overridden but ${ground.name}-foreground is not, so the ink on this ground stays the registry's while the ground is yours`,
        ]
      : [];
  }) satisfies string[];

const findHoles = ({ rel, registryNames }: Sheet, semantic: Declaration[]) => {
  const failures: string[] = [];
  const declared = new Set([...registryNames].map(bareName));

  for (const block of ['light', 'dark'] as const) {
    const overridden = new Set(
      semantic.flatMap((declaration) =>
        declaration.block === block || (block === 'dark' && declaration.block === 'light')
          ? [bareName(declaration.name)]
          : []
      )
    );
    const declaredHere = new Set(
      semantic.flatMap((declaration) => (declaration.block === block ? [bareName(declaration.name)] : []))
    );
    for (const hole of findOverrideHoles(declared, overridden)) {
      if (block === 'dark' && !declaredHere.has(hole.because)) {
        continue;
      }
      const at = semantic.find(
        (declaration) => declaration.block === block && declaration.name === `--color-${hole.because}`
      );
      failures.push(`${rel}:${at?.line ?? 0}  ${hole.kind} hole (${block}) — ${describeHole(hole)}`);
    }
  }
  return failures;
};

export const auditThemeOverrides = ({ themePath, overridesPath, palettePrefixes = [], label }: AuditOptions) => {
  const sheet: Sheet = {
    isPalette: (name) => {
      const bare = bareName(name);
      return palettePrefixes.some((prefix) => bare === prefix || bare.startsWith(`${prefix}-`));
    },
    overrides: parse(overridesPath),
    registryNames: new Set(parse(themePath).map((declaration) => declaration.name)),
    rel: label ?? overridesPath,
  };
  const semantic = sheet.overrides.filter((declaration) => !sheet.isPalette(declaration.name));
  const covered = new Set(semantic.map((declaration) => declaration.name));

  return {
    failures: [
      ...findDead(sheet),
      ...findDuplicates(sheet),
      ...findUnresolved(sheet),
      ...findFlippedStatics(sheet),
      ...findIncompleteStatics(sheet),
      ...findHoles(sheet, semantic),
    ],
    inheritedCount: [...sheet.registryNames].filter((name) => !covered.has(name)).length,
    registryCount: sheet.registryNames.size,
    roleCount: covered.size,
    semanticCount: semantic.length,
  } satisfies AuditResult;
};

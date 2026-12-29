import landmines from '@interfere/landmines';

import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

type Rule = NonNullable<(typeof landmines.rules)[string]>;
type Create = NonNullable<Rule['create']>;
type Context = Parameters<Create>[0];
type Diagnostic = Parameters<Context['report']>[0];

const consoleTests = fileURLToPath(new URL('../tests/', import.meta.url));
const registryContracts = fileURLToPath(new URL('../src/components/registry-contracts/', import.meta.url));
const registry = fileURLToPath(new URL('../src/components/redpanda-ui/', import.meta.url));
const BIOME_DIRECTIVE = /^\s*biome-ignore(?:-all|-start|-end)?\s/u;
const COPYRIGHT_NOTICE = /^\s*\*?\s*Copyright 20\d{2} Redpanda Data, Inc\.\s*$/mu;
const LICENSE_TEXT = 'Use of this software is governed by the Business Source License';

function adapt(name: string, accepts: (context: Context) => (diagnostic: Diagnostic) => boolean) {
  const rule = landmines.rules[name];
  const create = rule?.create;
  if (!(rule && create)) {
    throw new Error(`Expected Landmines to provide ${name} with a create visitor`);
  }
  return {
    ...rule,
    create(context: Context) {
      const accepted = accepts(context);
      const report = (diagnostic: Diagnostic) => {
        if (!accepted(diagnostic)) {
          context.report(diagnostic);
        }
      };
      return create(Object.create(context, { report: { value: report } }));
    },
  };
}

function isInside(parent: string, directory: string) {
  const path = relative(parent, directory);
  return !isAbsolute(path) && path.split(sep)[0] !== '..';
}

const isBelowTestDirectory = (filename: string) =>
  relative(consoleTests, dirname(filename))
    .split(sep)
    .some((part) => part === 'tests' || part === '__tests__');

const startOf = ({ loc }: Diagnostic) => loc && ('start' in loc ? loc.start : loc);

export default {
  ...landmines,
  rules: {
    ...landmines.rules,
    'colocated-tests': adapt('colocated-tests', (context) => (diagnostic) => {
      const owner = diagnostic.data?.owner;
      return (
        diagnostic.messageId === 'detached' &&
        isInside(registryContracts, dirname(context.physicalFilename)) &&
        typeof owner === 'string' &&
        isInside(registry, resolve(context.cwd, owner))
      );
    }),
    'no-comments': adapt('no-comments', (context) => {
      const kept = new Set<string>();
      for (const { loc, type, value } of context.sourceCode.getAllComments()) {
        const isLicence =
          loc.start.line === 1 && COPYRIGHT_NOTICE.test(value) && (type === 'Line' || value.includes(LICENSE_TEXT));
        if (isLicence || BIOME_DIRECTIVE.test(value)) {
          kept.add(`${loc.start.line}:${loc.start.column}`);
        }
      }
      return (diagnostic) => {
        const start = startOf(diagnostic);
        return diagnostic.messageId === 'forbidden' && start !== undefined && kept.has(`${start.line}:${start.column}`);
      };
    }),
    'test-file-names': adapt('test-file-names', ({ physicalFilename }) => {
      const isHarness = isInside(consoleTests, dirname(physicalFilename)) && !isBelowTestDirectory(physicalFilename);
      return ({ messageId }) => isHarness && messageId === 'directory';
    }),
  },
};

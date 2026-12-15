/** A rung the sheet has to set because of one it already set. */
export interface OverrideHole {
  /** The token that obliges it. */
  because: string;
  kind: 'state' | 'sibling';
  /** The token the sheet is missing. */
  token: string;
}

const STATES = ['-hover', '-pressed'] as const;
const WASH = '-wash';
const FOREGROUND = '-foreground';

const SIBLING_FAMILY: Record<string, string> = {
  'surface-recess': 'surface-subtle',
};

const familyOf = (token: string, declared: ReadonlySet<string>) => {
  const explicit = SIBLING_FAMILY[token];
  if (explicit !== undefined && explicit !== '') {
    return declared.has(explicit) ? explicit : null;
  }
  if (!token.endsWith(WASH)) {
    return null;
  }
  const bare = token.slice(0, -WASH.length);
  return declared.has(bare) ? bare : null;
};

const recolours = (family: string, overridden: ReadonlySet<string>) => {
  for (const token of overridden) {
    if (token === family || (token.startsWith(`${family}-`) && token !== `${family}${FOREGROUND}`)) {
      return true;
    }
  }
  return false;
};

/**
 * Every rung `overridden` obliges and does not contain. `declared` is the registry's token surface —
 * the authority on which rungs exist, so a sheet is never asked for one the registry does not have.
 */
export const findOverrideHoles = (declared: ReadonlySet<string>, overridden: ReadonlySet<string>) => {
  const holes: OverrideHole[] = [];

  for (const token of overridden) {
    for (const state of STATES) {
      if (declared.has(token + state) && !overridden.has(token + state)) {
        holes.push({ token: token + state, because: token, kind: 'state' });
      }
    }
  }

  for (const token of declared) {
    const family = familyOf(token, declared);
    if (family !== null && family !== '' && recolours(family, overridden) && !overridden.has(token)) {
      holes.push({ token, because: family, kind: 'sibling' });
    }
  }

  return holes.sort((a, b) => a.token.localeCompare(b.token));
};

export const describeHole = ({ token, because, kind }: OverrideHole) =>
  kind === 'state'
    ? `${because} is overridden but ${token} is not, so the control takes your colour at rest and the registry's under the pointer`
    : `${because} is recoloured but ${token} is not, so that rung stays the registry's hue`;

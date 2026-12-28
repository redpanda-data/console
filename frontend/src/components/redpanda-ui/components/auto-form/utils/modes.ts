import type { AutoFormMode } from '../types';

export function normalizeModes(modes: AutoFormMode[] | undefined) {
  const resolved = (modes !== undefined && modes.length > 0 ? modes : ['advanced']).filter(
    (mode): mode is AutoFormMode => mode === 'simple' || mode === 'advanced' || mode === 'json'
  );
  return (resolved.length > 0 ? Array.from(new Set(resolved)) : ['advanced']) satisfies AutoFormMode[];
}

export function resolveInitialMode(availableModes: AutoFormMode[], defaultMode?: AutoFormMode) {
  if (defaultMode !== undefined && availableModes.includes(defaultMode)) {
    return defaultMode;
  }

  if (availableModes.includes('advanced')) {
    return 'advanced';
  }

  return availableModes[0] ?? 'advanced';
}

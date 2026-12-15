/** Return this cleanup from the effect so an obsolete run cannot publish its queued update. */
export function deferEffectUpdate(update: () => void): () => void {
  let active = true;
  queueMicrotask(() => {
    if (active) {
      update();
    }
  });
  return () => {
    active = false;
  };
}

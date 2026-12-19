export type DisplayState = 'loading' | 'empty' | 'data';

export const deriveDisplayState = (filteredRowCount: number, isLoading: boolean) => {
  if (isLoading && filteredRowCount === 0) {
    return 'loading';
  }
  if (filteredRowCount === 0) {
    return 'empty';
  }
  return 'data';
};

export const resolvePageDisplayState = (displayState: DisplayState, pageRowCount: number, clampPending: boolean) => {
  if (displayState !== 'data' || pageRowCount > 0) {
    return displayState;
  }
  return (clampPending ? 'loading' : 'empty') satisfies DisplayState;
};

const INTERACTIVE_TARGET_SELECTOR =
  'a,button,input,select,textarea,label,[role="button"],[role="checkbox"],[role="switch"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="combobox"]';

export const isInteractiveTarget = (target: EventTarget | null, boundary?: Element | null) => {
  if (!(target instanceof Element)) {
    return false;
  }
  const interactive = target.closest(INTERACTIVE_TARGET_SELECTOR);
  return interactive !== null && (boundary !== undefined && boundary !== null ? boundary.contains(interactive) : true);
};

export const isRowActivationClick = (target: EventTarget | null, row: Element) =>
  target instanceof Element && row.contains(target) && !isInteractiveTarget(target, row);

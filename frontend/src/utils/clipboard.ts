import { showToast } from './toast.utils';

export const navigatorClipboardErrorHandler = (e: DOMException) => {
  showToast({
    status: 'error',
    duration: 5000,
    description: 'Unable to copy settings to clipboard. See console for more information.',
  });
  // biome-ignore lint/suspicious/noConsole: error logging for debugging clipboard failures
  console.error('unable to copy settings to clipboard', { error: e });
};

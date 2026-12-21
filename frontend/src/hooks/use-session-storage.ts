import { useCallback, useState } from 'react';
import { parseJson } from 'utils/json-utils';

/**
 * Custom hook for managing session storage state
 */

export const useSessionStorage = <T>(key: string, initialValue?: T) => {
  // Without a stored value or `initialValue`, the state starts undefined.
  const [storedValue, setStoredValue] = useState<T | undefined>(() => {
    try {
      const item = sessionStorage.getItem(key);
      return item ? parseJson<T>(item) : initialValue;
    } catch (error) {
      // biome-ignore lint/suspicious/noConsole: intentional console usage
      console.warn(`Error reading from sessionStorage key "${key}":`, error);
      return initialValue;
    }
  });

  const setValue = useCallback(
    (value: T | ((val: T | undefined) => T)) => {
      try {
        const valueToStore = value instanceof Function ? value(storedValue) : value;
        setStoredValue(valueToStore);
        sessionStorage.setItem(key, JSON.stringify(valueToStore));
      } catch (error) {
        // biome-ignore lint/suspicious/noConsole: intentional console usage
        console.warn(`Error setting sessionStorage key "${key}":`, error);
      }
    },
    [key, storedValue]
  );

  return [storedValue, setValue] as const;
};

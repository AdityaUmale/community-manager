'use client';

import { useEffect, useState } from 'react';

/**
 * Text being typed into a form, kept in this tab's session storage, so going Back, reloading or
 * a crash doesn't lose it. Cleared by setting it to ''. Storage can be missing or full (a private
 * window); the field then works as plain state.
 */
export function useDraft(key: string): [string, (value: string) => void] {
  const [value, setValue] = useState('');
  useEffect(() => {
    try {
      setValue(sessionStorage.getItem(key) ?? '');
    } catch {
      // No storage: start empty.
    }
  }, [key]);

  function set(next: string) {
    setValue(next);
    try {
      if (next) sessionStorage.setItem(key, next);
      else sessionStorage.removeItem(key);
    } catch {
      // No storage: the draft lives only in this page.
    }
  }

  return [value, set];
}

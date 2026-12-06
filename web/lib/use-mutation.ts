'use client';

import { useRef, useState } from 'react';
import { errorMessage } from './api';

/** Runs one mutation at a time and keeps its error, or its success message for a few seconds, for display. */
export function useMutation() {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // How many runs succeeded and failed, so a button can show each result once (Button's `mutation`).
  const [succeeded, setSucceeded] = useState(0);
  const [failed, setFailed] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function run<T>(fn: () => Promise<T>, success: string | ((result: T) => string)): Promise<T | undefined> {
    if (timer.current) clearTimeout(timer.current);
    setPending(true);
    setMessage(null);
    setError(null);
    try {
      const result = await fn();
      setMessage(typeof success === 'function' ? success(result) : success);
      setSucceeded((n) => n + 1);
      // Old confirmations shouldn't pile up next to later ones.
      timer.current = setTimeout(() => setMessage(null), 6_000);
      return result;
    } catch (err) {
      setError(errorMessage(err));
      setFailed((n) => n + 1);
      return undefined;
    } finally {
      setPending(false);
    }
  }

  /** Shows a problem found before anything was sent, such as a missing choice. */
  function fail(problem: string) {
    setMessage(null);
    setError(problem);
    setFailed((n) => n + 1);
  }

  return { run, fail, pending, message, error, succeeded, failed };
}

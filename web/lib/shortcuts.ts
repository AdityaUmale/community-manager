'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

const KEY = 'shortcuts';
const listeners = new Set<() => void>();

/** Single-key shortcuts can be turned off (WCAG 2.1.4). ⌘K and ⌘Enter always work. */
export function shortcutsEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setShortcutsEnabled(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch {
    // Storage can be blocked; the toggle just won't persist.
  }
  listeners.forEach((l) => l());
}

export function useShortcutsEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    shortcutsEnabled,
    () => true,
  );
}

/** True while the person is typing, or a dialog or menu has focus: single keys must not fire then. */
export function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.closest('input, textarea, select, [role="dialog"], [role="menu"], [cmdk-root]')) return true;
  return false;
}

export type KeyMap = Record<string, (e: KeyboardEvent) => void>;

/**
 * Binds keys while the component is mounted. Keys look like "j", "shift+?", "mod+enter", or a
 * "g o" chord. Single keys are skipped while typing and when shortcuts are turned off.
 */
export function useKeys(map: KeyMap, active = true) {
  const ref = useRef(map);
  ref.current = map;

  useEffect(() => {
    if (!active) return;
    let chord: string | null = null;
    let chordTimer: ReturnType<typeof setTimeout> | null = null;

    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const name = mod ? `mod+${key}` : e.altKey ? null : key;
      if (!name) return;

      if (mod) {
        const fn = ref.current[name];
        if (fn) {
          e.preventDefault();
          fn(e);
        }
        return;
      }
      if (isTyping(e) || !shortcutsEnabled()) return;

      if (chord) {
        const fn = ref.current[`${chord} ${name}`];
        chord = null;
        if (chordTimer) clearTimeout(chordTimer);
        if (fn) {
          e.preventDefault();
          fn(e);
          return;
        }
      }
      if (Object.keys(ref.current).some((k) => k.startsWith(`${name} `))) {
        chord = name;
        chordTimer = setTimeout(() => (chord = null), 1_200);
        return;
      }
      const fn = ref.current[name];
      if (fn) {
        e.preventDefault();
        fn(e);
      }
    }

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (chordTimer) clearTimeout(chordTimer);
    };
  }, [active]);
}

/** ⌘ on Apple keyboards, Ctrl elsewhere; decided after hydration. */
export function useModKey(): string {
  return useSyncExternalStore(
    () => () => {},
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '),
    () => '⌘',
  );
}

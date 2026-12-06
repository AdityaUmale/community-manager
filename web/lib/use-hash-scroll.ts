'use client';

import { useEffect } from 'react';

/**
 * Scrolls to the address's #section once the page has drawn it. The browser jumps to a hash only
 * on load, before a page that waits for its data has the section, so links like /memories#docs
 * would otherwise land at the top.
 */
export function useHashScroll(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [ready]);
}

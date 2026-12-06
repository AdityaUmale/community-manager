'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { pageview } from '@/lib/analytics';

/** Sends one page view per route (lib/analytics.ts). Renders nothing. */
export function Analytics() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname) pageview(pathname);
  }, [pathname]);
  return null;
}

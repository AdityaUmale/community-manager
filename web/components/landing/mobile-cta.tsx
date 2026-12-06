'use client';

import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * On phones the nav has no room for the call to action, so it sits in the thumb zone instead:
 * after the hero's buttons scroll away, and until the footer shows.
 */
export function MobileCta() {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const hero = document.getElementById('hero-actions');
    const end = document.querySelector('footer');
    if (!hero || !end) return;
    let pastHero = false;
    let atEnd = false;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === hero) pastHero = !entry.isIntersecting && entry.boundingClientRect.top < 0;
        if (entry.target === end) atEnd = entry.isIntersecting;
      }
      setShown(pastHero && !atEnd);
    });
    observer.observe(hero);
    observer.observe(end);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={cn(
        'fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 transition-[opacity,translate] duration-300 ease-out sm:hidden',
        shown ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0',
      )}
    >
      <a
        href="/sign-in?intent=signup"
        tabIndex={shown ? undefined : -1}
        aria-hidden={shown ? undefined : true}
        className="nav-glass flex h-14 items-center justify-between rounded-full py-1.5 pr-1.5 pl-5 text-sm font-medium tracking-wide text-fg"
      >
        Start free trial
        <span className="flex size-11 items-center justify-center rounded-full bg-accent text-on-accent">
          <ArrowRight className="size-4" strokeWidth={2} aria-hidden="true" />
        </span>
      </a>
    </div>
  );
}

import { useId } from 'react';
import { cn } from '@/lib/utils';

const CROWN = 'M32.5 36 L29.5 21 Q29 16 34.5 15 Q50 12 65.5 15 Q71 16 70.5 21 L67.5 36 Q50 30.5 32.5 36 Z';

/**
 * The Folktender mascot: a chat bubble in a concierge cap. Colors follow the theme
 * (accent body, on-accent details, success button), so dark mode gets the light-blue
 * version. `ringing` adds the sparkles; leave it off below about 40px, where they blur.
 * The same drawing is in public/brand/*.svg and app/icon.svg.
 */
export function BrandMark({ className = 'size-10', ringing = false }: { className?: string; ringing?: boolean }) {
  const clip = useId();
  return (
    <svg
      viewBox={ringing ? '10 6 88 88' : '8 11 82 82'}
      aria-hidden="true"
      className={cn('shrink-0 text-accent', className)}
    >
      <circle cx="50" cy="60" r="28" fill="currentColor" />
      <path d="M27 72 21.5 89.5 37.4 84.6Z" fill="currentColor" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" />
      <g transform="rotate(-8 50 33) translate(0 3)">
        <clipPath id={clip}>
          <path d={CROWN} />
        </clipPath>
        <path d={CROWN} fill="currentColor" stroke="var(--on-accent)" strokeWidth="3.2" strokeLinejoin="round" paintOrder="stroke" />
        <path d="M26 30.5Q50 24.5 74 30.5" fill="none" stroke="var(--on-accent)" strokeWidth="3" clipPath={`url(#${clip})`} />
        <circle cx="50" cy="27.4" r="3.6" fill="var(--success)" stroke="var(--on-accent)" strokeWidth="2.2" />
      </g>
      <circle cx="40" cy="60" r="3.6" fill="var(--on-accent)" />
      <circle cx="60" cy="60" r="3.6" fill="var(--on-accent)" />
      <path d="M45.5 66.5Q50 71 54.5 66.5" fill="none" stroke="var(--on-accent)" strokeWidth="3.2" strokeLinecap="round" />
      {ringing && (
        <g stroke="var(--success)" strokeWidth="3.6" strokeLinecap="round">
          <path d="M79 23 76.5 29" />
          <path d="M86.5 31.5 81 35" />
          <path d="M89 42 83 42" />
        </g>
      )}
    </svg>
  );
}

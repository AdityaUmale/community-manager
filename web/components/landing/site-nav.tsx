'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { brand } from '@/lib/brand';
import { cn } from '@/lib/utils';
import { BrandMark } from './brand-mark';

const links = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'faq', label: 'FAQ' },
];

/** The same pressable key as the hero's "Start your 7-day free trial" (`tactile` in globals.css). */
const ctaClass = 'tactile items-center justify-center text-sm font-medium tracking-wide whitespace-nowrap';

/** GitHub's mark (Octicons), which lucide-react doesn't ship. */
function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

/** Discord's mark (Simple Icons), which lucide-react doesn't ship. */
function DiscordMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M20.317 4.3698a19.7913 19.7913 0 0 0-4.8851-1.5152.0741.0741 0 0 0-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 0 0-.0785-.037 19.7363 19.7363 0 0 0-4.8852 1.515.0699.0699 0 0 0-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 0 0 .0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 0 0 .0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 0 0-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 0 1-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 0 1 .0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 0 1 .0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 0 1-.0066.1276 12.2986 12.2986 0 0 1-1.873.8914.0766.0766 0 0 0-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 0 0 .0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 0 0 .0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 0 0-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
    </svg>
  );
}

/** A round icon button to another site: the community's Discord or the repository on GitHub. */
function IconLink({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border text-fg-3 transition-colors duration-150 hover:text-fg"
    >
      {children}
    </a>
  );
}

function useScrolled(threshold = 10) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const update = () => setScrolled(window.scrollY > threshold);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [threshold]);

  return scrolled;
}

/** The section under the nav, or null above the first one (the hero). */
function useActiveSection() {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      let current: string | null = null;
      for (const { id } of links) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 140) current = id;
      }
      setActive(current);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return active;
}

/**
 * The landing nav, after Recall's: plain and wide at the top of the page; once you scroll it
 * narrows into a bordered, blurred bar. A pill slides under the section you're reading. On phones
 * the menu opens as a sheet from the bottom.
 */
export function SiteNav() {
  const scrolled = useScrolled();
  const active = useActiveSection();
  const [menuOpen, setMenuOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  // Measure the active link so the pill can slide to it; the nav's width changes as it narrows.
  useLayoutEffect(() => {
    const measure = () => {
      const item = active ? listRef.current?.querySelector<HTMLElement>(`[data-section="${active}"]`) : null;
      setPill(item ? { left: item.offsetLeft, width: item.offsetWidth } : null);
    };
    measure();
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active]);

  // Esc closes the sheet and hands focus back to the menu button.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <header className={cn('fixed inset-x-0 z-50 flex justify-center px-3 transition-[top] duration-300 ease-out', scrolled ? 'top-4 sm:top-6' : 'top-3 sm:top-4')}>
      <div className={cn('w-full transition-[max-width] duration-300 ease-(--ease-out)', scrolled ? 'max-w-[58rem]' : 'max-w-[70rem]')}>
        <nav
          aria-label="Main"
          className={cn(
            'flex h-14 items-center justify-between gap-4 rounded-2xl border px-3 transition-[background-color,border-color,padding] duration-300 sm:px-4',
            scrolled ? 'border-border bg-bg/75 backdrop-blur-lg' : 'border-transparent bg-transparent md:px-7',
          )}
        >
          <Link href="/" className="flex shrink-0 items-center gap-2.5 rounded-full text-fg">
            <BrandMark className="size-8" />
            <span className="text-lg font-semibold">{brand.productName}</span>
          </Link>

          <ul ref={listRef} className="relative hidden h-11 items-center px-2 lg:flex">
            {links.map((link) => (
              <li key={link.id} data-section={link.id} className="relative z-10 flex h-full items-center">
                <a
                  href={`#${link.id}`}
                  aria-current={active === link.id ? 'true' : undefined}
                  className={cn(
                    'flex h-full items-center px-4 text-sm font-medium transition-colors duration-200',
                    active === link.id ? 'text-fg' : 'text-fg-3 hover:text-fg',
                  )}
                >
                  {link.label}
                </a>
              </li>
            ))}
            <li
              aria-hidden="true"
              className={cn(
                'absolute inset-y-0 my-1.5 rounded-full border border-border bg-surface shadow-[0_1px_2px_rgb(29_28_26/0.05)] transition-[left,width,opacity] duration-300 ease-(--ease-out)',
                pill ? 'opacity-100' : 'opacity-0',
              )}
              style={pill ?? { left: 0, width: 0 }}
            />
          </ul>

          <div className="flex shrink-0 items-center gap-2 md:gap-3">
            <IconLink href={brand.communityUrl} label={`${brand.productName} on Discord`}>
              <DiscordMark className="size-4" />
            </IconLink>
            <IconLink href={brand.sourceUrl} label={`${brand.productName} on GitHub`}>
              <GitHubMark className="size-[15px]" />
            </IconLink>
            <a href="/sign-in" className="hidden h-8 items-center px-2 text-sm font-medium text-fg-3 transition-colors duration-150 hover:text-fg lg:inline-flex">
              Sign in
            </a>
            <a href="/sign-in?intent=signup" className={cn(ctaClass, 'hidden h-8 px-4 sm:inline-flex')}>
              Start free trial
            </a>
            <button
              ref={buttonRef}
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              onClick={() => setMenuOpen((open) => !open)}
              className="flex size-9 items-center justify-center rounded-md border border-border text-fg lg:hidden"
            >
              {menuOpen ? <X className="size-5" strokeWidth={1.75} aria-hidden="true" /> : <Menu className="size-5" strokeWidth={1.75} aria-hidden="true" />}
              <span className="sr-only">{menuOpen ? 'Close menu' : 'Open menu'}</span>
            </button>
          </div>
        </nav>
      </div>

      {menuOpen ? (
        <>
          <div aria-hidden="true" onClick={() => setMenuOpen(false)} className="fixed inset-0 bg-black/50 backdrop-blur-sm [animation:fade-in_200ms_var(--ease-out)] lg:hidden" />
          <div
            id="mobile-menu"
            role="dialog"
            aria-label="Menu"
            className="fixed inset-x-0 bottom-3 mx-auto w-[95%] rounded-xl border border-border bg-bg p-4 shadow-lg [animation:sheet-up_300ms_var(--ease-drawer,var(--ease-out))] lg:hidden"
          >
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <Link href="/" onClick={() => setMenuOpen(false)} className="flex items-center gap-2.5 text-fg">
                  <BrandMark className="size-8" />
                  <span className="text-lg font-semibold">{brand.productName}</span>
                </Link>
                <button type="button" onClick={() => setMenuOpen(false)} className="flex size-9 items-center justify-center rounded-md border border-border text-fg">
                  <X className="size-5" strokeWidth={1.75} aria-hidden="true" />
                  <span className="sr-only">Close menu</span>
                </button>
              </div>

              <ul className="flex flex-col rounded-md border border-border text-sm">
                {links.map((link) => (
                  <li key={link.id} className="border-b border-border last:border-b-0">
                    <a
                      href={`#${link.id}`}
                      onClick={() => setMenuOpen(false)}
                      className={cn('flex h-11 items-center px-3 transition-colors', active === link.id ? 'font-medium text-fg' : 'text-fg-3 hover:text-fg')}
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>

              <div className="flex flex-col gap-2">
                <a href="/sign-in?intent=signup" onClick={() => setMenuOpen(false)} className={cn(ctaClass, 'flex h-11 w-full px-4')}>
                  Start free trial
                </a>
                <a href="/sign-in" onClick={() => setMenuOpen(false)} className="flex h-11 items-center justify-center rounded-full border border-border text-sm font-medium text-fg">
                  Sign in
                </a>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </header>
  );
}

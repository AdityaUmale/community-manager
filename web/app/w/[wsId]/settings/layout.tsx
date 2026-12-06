'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { PageHeader } from '@/components/page-header';
import { SETTINGS_PAGES } from '@/components/shell/nav';
import { SettingsSkeleton } from '@/components/states';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

/**
 * Every Settings page: its title, and on a phone a row of the other pages (on a wide screen the
 * sidebar lists them). Settings used to be one page with #sections; an old #anchor opens the
 * page that now holds it, so links in emails, bookmarks and the OAuth callbacks keep working.
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const base = `/w/${ws.wsId}`;
  const isAdmin = ws.data?.role === 'admin';
  const page = SETTINGS_PAGES.find((p) => pathname === `${base}/${p.href}`) ?? SETTINGS_PAGES[0];
  const pages = SETTINGS_PAGES.filter((p) => isAdmin || !p.adminOnly);
  const ready = Boolean(ws.data);

  useEffect(() => {
    if (!ready) return;
    function openAnchor() {
      const anchor = decodeURIComponent(window.location.hash.slice(1));
      if (!anchor) return;
      const target = SETTINGS_PAGES.find((p) => p.anchors.includes(anchor));
      if (target && `${base}/${target.href}` !== window.location.pathname) router.replace(`${base}/${target.href}#${anchor}`);
      else requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }));
    }
    openAnchor();
    window.addEventListener('hashchange', openAnchor);
    return () => window.removeEventListener('hashchange', openAnchor);
  }, [ready, base, router, pathname]);

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      <PageHeader title="Settings" description={isAdmin || !ws.data ? 'Switches save when flipped; fields have their own Save.' : 'Only admins of this workspace can change its settings. Ask one of them.'} />
      {/* Wide screens: a rail of the pages beside the content. Phones: a row of them that scrolls, kept in view. */}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-8">
        <nav
          aria-label="Settings"
          className="flex shrink-0 gap-1 [scrollbar-width:none] max-md:sticky max-md:top-[62px] max-md:z-10 max-md:-mx-4 max-md:overflow-x-auto max-md:border-b max-md:border-border max-md:bg-bg/95 max-md:px-4 max-md:py-2 max-md:backdrop-blur md:sticky md:top-[78px] md:w-[200px] md:flex-col md:gap-0.5"
        >
          {pages.map((p) => {
            const current = p.href === page.href;
            return (
              <Link
                key={p.href}
                href={`${base}/${p.href}`}
                aria-current={current ? 'page' : undefined}
                onClick={(e) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
                className={cn(
                  'press flex h-8 shrink-0 items-center gap-2 rounded-lg px-2 text-sm font-medium whitespace-nowrap max-md:h-10 max-md:px-3',
                  current ? 'bg-surface-3 text-fg [&_[data-icon]]:text-fg-2' : 'text-fg-3 hover:bg-surface-2 hover:text-fg',
                )}
              >
                <Icon name={p.glyph} />
                {p.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-8">
          {!ws.data && !ws.error && <SettingsSkeleton />}
          {ws.data && (page.adminOnly && !isAdmin ? <p className="text-sm text-fg-2">Only admins of this workspace can see this page.</p> : children)}
        </div>
      </div>
    </div>
  );
}

'use client';

import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Search, X } from 'lucide-react';
import { ErrorMessage } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Icon } from '@/components/ui/icon';
import { Tooltip } from '@/components/ui/tooltip';
import { signOut } from '@/lib/auth-client';
import { brand, platformName } from '@/lib/brand';
import { setupState } from '@/lib/setup';
import { useKeys, useModKey } from '@/lib/shortcuts';
import { applyTheme, readTheme, type Theme } from '@/lib/theme';
import type { Me, WorkspaceSummary } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { ALL_WORKSPACES, rememberWorkspace } from '@/lib/paths';
import { cn, initialOf } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';
import { DemoDataToggle } from '@/components/dev/demo-data-toggle';
import { CommandPalette } from './command-palette';
import { NAV, NAV_GROUPS, SETTINGS_PAGES } from './nav';
import { ShortcutsDialog } from './shortcuts-dialog';
import { PausedBanner } from '@/components/billing';

export function AppShell({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const me = useApi<Me>('/me');
  const router = useRouter();
  const pathname = usePathname();
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const rail = useRail();
  const workspaces = me.data?.workspaces ?? [];
  const base = `/w/${ws.wsId}`;

  // A page change closes the mobile drawer.
  useEffect(() => setDrawer(false), [pathname]);

  const go = (href: string) => router.push(`${base}${href ? `/${href}` : ''}`);
  useKeys({
    'mod+k': () => setPalette((open) => !open),
    'mod+b': () => rail.toggle(true),
    '?': () => setShortcuts(true),
    ...Object.fromEntries(NAV.map((item) => [item.chord, () => go(item.href)])),
  });

  const settingsPage = SETTINGS_PAGES.find((p) => pathname === `${base}/${p.href}`);
  const current = (settingsPage && settingsPage.href !== 'settings' ? { label: `Settings / ${settingsPage.label}` } : null) ?? NAV.find((item) => (item.href ? pathname.startsWith(`${base}/${item.href}`) : pathname === base)) ?? (pathname.startsWith(`${base}/onboarding`) ? { label: 'Setup' } : null);

  // Signed out: sign in, then come back here.
  const signedOut = ws.status === 401 && !ws.data;
  useEffect(() => {
    if (signedOut) router.replace(`/sign-in?next=${encodeURIComponent(pathname)}`);
  }, [signedOut, router, pathname]);
  // A workspace made at sign-up has nothing to show until its first community is connected: onboarding first.
  // `/` opens this workspace next time.
  const opened = ws.data ? ws.wsId : null;
  useEffect(() => {
    if (opened) rememberWorkspace(opened);
  }, [opened]);
  const unconnected = ws.data?.role === 'admin' && ws.data.communities.length === 0;
  useEffect(() => {
    if (unconnected) router.replace(`/setup/${ws.wsId}`);
  }, [unconnected, router, ws.wsId]);
  if (signedOut) return null;
  // Not on its team, or no such workspace: nothing here can load, so say so once instead of on every panel.
  if (!ws.data && (ws.status === 403 || ws.status === 404)) return <NoAccess message={ws.error ?? ''} />;

  const sidebarProps = { workspaces, userName: me.data?.user.name ?? 'Account', userEmail: me.data?.user.email ?? null, userImage: me.data?.user.image ?? null, onSearch: () => setPalette(true), onShortcuts: () => setShortcuts(true) };

  return (
    // Wide screens: the sidebar sits on gray and each page in a white rounded panel beside it.
    <div className="flex min-h-dvh bg-bg lg:bg-sidebar">
      {/* ⌘B or the toggle folds it to a 62px rail of icons; the width animates unless the keyboard did it. */}
      <aside
        data-collapsed={rail.collapsed || undefined}
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 overflow-hidden bg-sidebar transition-[width] duration-[250ms] ease-[var(--ease-out)] lg:flex',
          rail.collapsed ? 'w-[62px]' : 'w-[260px]',
          rail.instant && 'transition-none',
        )}
      >
        <Sidebar {...sidebarProps} collapsed={rail.collapsed} onToggle={() => rail.toggle(false)} />
      </aside>

      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay lg:hidden" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] bg-sidebar shadow-pop data-[state=open]:animate-[fade-in_150ms] lg:hidden">
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex h-[62px] shrink-0 items-center justify-end px-4 shadow-[inset_0_-1px_0_var(--border)]">
                <Dialog.Close className="press grid size-10 place-items-center rounded-lg text-fg-3 hover:bg-tint-hover hover:text-fg" aria-label="Close navigation">
                  <X className="size-4" />
                </Dialog.Close>
              </div>
              <div className="flex min-h-0 flex-1">
                <Sidebar {...sidebarProps} collapsed={false} />
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Wide screens: the page sits in a white panel 8px in from the edges, with no bar over it; the page's
          own heading names it and search lives in the sidebar. Below 1024px a slim bar keeps the menu button. */}
      <div className="flex min-w-0 flex-1 flex-col bg-bg lg:my-2 lg:mr-2 lg:rounded-xl lg:bg-surface lg:shadow-card">
        <header className="sticky top-0 z-30 flex h-[62px] shrink-0 items-center gap-2.5 bg-bg/90 px-4 shadow-[inset_0_-1px_0_var(--border)] backdrop-blur md:px-6 lg:hidden">
          <button className="press -ml-1 grid size-[30px] place-items-center rounded-lg text-fg-3 shadow-control hover:bg-surface-2 hover:text-fg pointer-coarse:size-10" aria-label="Open navigation" onClick={() => setDrawer(true)}>
            <Icon name="grid" />
          </button>
          {current && <span className="min-w-0 truncate text-base font-semibold text-fg">{current.label}</span>}
          <SearchButton onClick={() => setPalette(true)} />
        </header>
        {ws.data && <PausedBanner data={ws.data} wsId={ws.wsId} />}
        {ws.error && (
          <div className="px-4 pt-4 md:px-6">
            <ErrorMessage onRetry={() => void ws.reload()}>{ws.error}</ErrorMessage>
          </div>
        )}
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col gap-4 p-4 outline-none md:p-6">
          {children}
        </main>
      </div>

      <CommandPalette open={palette} onOpenChange={setPalette} wsId={ws.wsId} workspaces={workspaces} onShowShortcuts={() => setShortcuts(true)} />
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
      <DemoDataToggle workspaces={workspaces} wsId={ws.wsId} />
    </div>
  );
}

function NoAccess({ message }: { message: string }) {
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-4 py-16 sm:px-6">
      <h1 className="text-lg font-semibold text-fg">This workspace can&apos;t be opened</h1>
      <p className="text-sm text-fg-2">{message}</p>
      <div className="flex flex-wrap gap-2">
        <Link href="/" className="press inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
          Go to your workspaces
        </Link>
      </div>
    </main>
  );
}

const RAIL_KEY = 'cm:sidebar-rail';

/** Whether the sidebar is folded to its icon rail, remembered on this device. */
function useRail() {
  const [collapsed, setCollapsed] = useState(false);
  // A keyboard toggle is instant (statsnap: keyboard actions never animate).
  const [instant, setInstant] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(RAIL_KEY) === '1');
    } catch {
      // Storage can be off; the sidebar then starts open.
    }
  }, []);
  function toggle(fromKeyboard: boolean) {
    if (!window.matchMedia('(min-width: 1024px)').matches) return;
    setInstant(fromKeyboard);
    setCollapsed((was) => {
      try {
        localStorage.setItem(RAIL_KEY, was ? '0' : '1');
      } catch {
        // Not remembered, which is fine.
      }
      return !was;
    });
  }
  return { collapsed, instant, toggle };
}

function SearchButton({ onClick }: { onClick: () => void }) {
  const mod = useModKey();
  return (
    <button onClick={onClick} className="press ml-auto flex h-[30px] shrink-0 items-center gap-1.5 rounded-lg bg-surface pr-1 pl-2 text-sm font-medium text-fg-3 shadow-control hover:bg-surface-2 hover:text-fg-2 active:shadow-control-pressed pointer-coarse:h-10 pointer-coarse:px-3 sm:w-60">
      <Icon name="search" />
      <span className="hidden flex-1 text-left sm:inline">Search or jump to…</span>
      <span className="sr-only sm:hidden">Search</span>
      <span className="hidden sm:contents">
        <Kbd>{mod}K</Kbd>
      </span>
    </button>
  );
}

function Sidebar({
  workspaces,
  userName,
  userEmail,
  userImage,
  onSearch,
  onShortcuts,
  collapsed,
  onToggle,
}: {
  workspaces: WorkspaceSummary[];
  userName: string;
  userEmail: string | null;
  userImage: string | null;
  onSearch: () => void;
  onShortcuts: () => void;
  collapsed: boolean;
  /** Folds the sidebar to its rail; absent in the phone drawer. */
  onToggle?: () => void;
}) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.wsId}`;
  // Setup changes how the bot is wired, which is an admin's job.
  const setup = ws.data?.role === 'admin' ? setupState(ws.data) : null;
  const name = ws.data?.workspace.guildName ?? (ws.error ? 'Community' : 'Loading…');
  const platforms = [...new Set(ws.data?.communities.filter((c) => c.status !== 'removed').map((c) => platformName(c.platform)) ?? [])];
  const href = (item: { href: string }) => `${base}${item.href ? `/${item.href}` : ''}`;
  const isActive = (item: { href: string }) => (item.href ? pathname === href(item) || pathname.startsWith(`${href(item)}/`) : pathname === base);
  const link = (item: (typeof NAV)[number]) => {
    const count = item.href === 'inbox' ? ws.data?.counts.openCards : undefined;
    return (
      <NavLink
        key={item.href}
        href={href(item)}
        active={isActive(item)}
        icon={<Icon name={item.glyph} />}
        label={item.label}
        collapsed={collapsed}
        count={count || undefined}
        countLabel={count ? `${count} waiting` : undefined}
      />
    );
  };
  const setupLink = setup && (
    <NavLink
      href={`${base}/onboarding`}
      active={pathname.startsWith(`${base}/onboarding`)}
      icon={<Icon name={setup.toDo > 0 ? 'setup' : 'check'} />}
      label="Setup"
      collapsed={collapsed}
      extra={setup.toDo > 0 ? <span className="text-xs font-medium text-warning">{setup.toDo} to do</span> : undefined}
      countLabel={setup.toDo > 0 ? `${setup.toDo} to do` : undefined}
    />
  );
  const toggle = onToggle && (
    <Tooltip label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} shortcut="⌘B" side="right">
      <Button variant="raised" size="icon" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} onClick={onToggle} className="shrink-0">
        <Icon name="sidebar" className={cn(collapsed && '-scale-x-100')} />
      </Button>
    </Tooltip>
  );

  return (
    <div className={cn('flex min-w-0 flex-col', collapsed ? 'w-[62px]' : 'w-full lg:w-[260px]')}>
      <div className={cn('flex h-[62px] shrink-0 items-center gap-2 shadow-[inset_0_-1px_0_var(--border)]', collapsed ? 'justify-center' : 'px-3')}>
        <Menu.Root>
          <Menu.Trigger className={cn('press flex min-w-0 items-center gap-2.5 rounded-lg p-1 text-left hover:bg-tint-hover data-[state=open]:bg-tint-hover', !collapsed && 'flex-1')} aria-label={collapsed ? `${name}: switch workspace` : undefined}>
            <WorkspaceMark name={name} iconUrl={ws.data?.workspace.iconUrl} />
            {!collapsed && (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold text-fg" data-testid="guild-name">
                    {name}
                  </span>
                  <span className="truncate text-xs font-medium text-fg-3">{platforms.join(' · ') || brand.productName}</span>
                </span>
                <Icon name="switcher" />
              </>
            )}
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="start" sideOffset={6} className="z-50 w-64 rounded-xl bg-surface p-1 shadow-pop menu-pop">
              <Menu.Label className="px-2.5 pt-2 pb-1.5 text-xs font-medium text-fg-3">Workspaces</Menu.Label>
              {workspaces.map((w) => (
                <Menu.Item key={w.id} asChild>
                  <Link href={`/w/${w.id}`} className={menuItem}>
                    <WorkspaceMark name={w.name} iconUrl={w.iconUrl} small />
                    <span className="flex-1 truncate">{w.name}</span>
                    {w.id === ws.wsId && <Check className="text-accent" />}
                  </Link>
                </Menu.Item>
              ))}
              <Menu.Separator className="-mx-1 my-1 h-px bg-border" />
              <Menu.Item asChild>
                <Link href={ALL_WORKSPACES} className={menuItem}>
                  <Icon name="grid" />
                  All workspaces
                </Link>
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
        {!collapsed && toggle}
      </div>

      <nav aria-label="Workspace" className="flex min-h-0 flex-1 flex-col gap-4 p-4">
        <div className="-mx-4 flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-4 [scrollbar-width:none]">
          {collapsed && toggle}
          {NAV_GROUPS.map((group, gi) => (
              <div key={gi} className="flex flex-col gap-4">
                {gi > 0 && <Divider />}
                <ul className="flex flex-col gap-0.5">
                  {gi === 0 && setup && setup.toDo > 0 && <li>{setupLink}</li>}
                  {NAV.filter((item) => group.includes(item.href)).map((item) => (
                    <li key={item.href}>{link(item)}</li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
        {/* Pinned at the bottom, like statsnap's preferences: Setup once it's done, and Settings. */}
        <ul className="flex shrink-0 flex-col gap-0.5">
          {setup && setup.toDo === 0 && <li>{setupLink}</li>}
          {NAV.filter((item) => item.href === 'settings').map((item) => (
            <li key={item.href}>{link(item)}</li>
          ))}
        </ul>
      </nav>

      <div className={cn('flex h-[68px] shrink-0 items-center shadow-[inset_0_1px_0_var(--border)]', collapsed ? 'justify-center' : 'px-3')}>
        <AccountMenu name={userName} email={userEmail} image={userImage} onSearch={onSearch} onShortcuts={onShortcuts} collapsed={collapsed} />
      </div>
    </div>
  );
}

/** A full-width rule between groups of the sidebar. */
function Divider() {
  return <div aria-hidden className="-mx-4 h-px shrink-0 bg-border" />;
}

const menuItem = 'flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-fg-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-fg [&_svg]:size-3.5';

function NavLink({ href, active, icon, label, extra, count, countLabel, collapsed = false }: { href: string; active: boolean; icon: ReactNode; label: string; extra?: ReactNode; count?: number; countLabel?: string; collapsed?: boolean }) {
  const row = (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? `${label}${countLabel ? ` (${countLabel})` : ''}` : undefined}
      className={cn(
        'press relative flex h-[30px] items-center gap-2 rounded-md text-sm font-medium pointer-coarse:h-11',
        collapsed ? 'w-[30px] justify-center' : 'px-2',
        active ? 'bg-nav-active text-accent [&_[data-icon]]:text-accent' : 'text-fg-3 hover:bg-tint-hover hover:text-fg hover:[&_[data-icon]]:text-fg-3',
      )}
    >
      {icon}
      {collapsed ? (
        (count || extra) && <span aria-hidden className={cn('absolute top-1 right-1 size-1.5 rounded-full', count ? 'bg-accent' : 'bg-warning')} />
      ) : (
        <>
          <span className="flex-1 truncate px-0.5">{label}</span>
          {countLabel && <span className="sr-only">({countLabel})</span>}
          {count ? (
            <span aria-hidden className="min-w-5 rounded-full bg-accent px-1.5 text-center text-2xs leading-5 font-semibold text-on-accent tabular-nums">
              {count}
            </span>
          ) : (
            extra && <span aria-hidden={countLabel ? true : undefined}>{extra}</span>
          )}
        </>
      )}
    </Link>
  );
  if (!collapsed) return row;
  return (
    <Tooltip label={countLabel ? `${label} · ${countLabel}` : label} side="right">
      {row}
    </Tooltip>
  );
}

/** The Discord server's icon, or the community's initials on a tile when it has none or it won't load. */
function WorkspaceMark({ name, iconUrl, small }: { name: string; iconUrl?: string | null; small?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (iconUrl && broken !== iconUrl) {
    return <img src={iconUrl} alt="" aria-hidden onError={() => setBroken(iconUrl)} className={cn('shrink-0 rounded-md object-cover', small ? 'size-5' : 'size-9')} />;
  }
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, small ? 1 : 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '·';
  return (
    <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-md bg-accent font-semibold text-on-accent', small ? 'size-5 text-2xs' : 'size-9 text-xs')}>
      {initials}
    </span>
  );
}

/** The person's picture from their sign-in, or their initial when there is none or it won't load. */
function Avatar({ name, image }: { name: string; image: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (image && broken !== image) {
    // Google's picture links refuse requests that carry another site as the referrer.
    return <img src={image} alt="" aria-hidden referrerPolicy="no-referrer" onError={() => setBroken(image)} className="size-9 shrink-0 rounded-md object-cover shadow-control" />;
  }
  return (
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-md bg-accent-soft text-sm font-semibold text-accent shadow-control">
      {initialOf(name)}
    </span>
  );
}

function AccountMenu({ name, email, image, onSearch, onShortcuts, collapsed }: { name: string; email: string | null; image: string | null; onSearch: () => void; onShortcuts: () => void; collapsed: boolean }) {
  const [theme, setTheme] = useState<Theme>('system');
  useEffect(() => setTheme(readTheme()), []);
  const mod = useModKey();

  function pick(next: Theme) {
    applyTheme(next);
    setTheme(next);
  }

  return (
    <Menu.Root>
      <Menu.Trigger aria-label={collapsed ? `${name}: account menu` : undefined} className={cn('press flex items-center gap-3 rounded-lg p-1 text-left hover:bg-tint-hover data-[state=open]:bg-tint-hover', !collapsed && 'w-full')}>
        <Avatar name={name} image={image} />
        {!collapsed && (
          <>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm leading-none font-medium tracking-label text-fg">{name}</span>
              {email && <span className="truncate text-xs leading-none font-medium text-fg-3">{email}</span>}
            </span>
            <Icon name="switcher" />
          </>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content side="top" align="start" sideOffset={6} className="z-50 w-60 rounded-xl bg-surface p-1 shadow-pop menu-pop">
          <Menu.Label className="px-2.5 pt-2 pb-1.5 text-xs font-medium text-fg-3">Theme</Menu.Label>
          <Menu.RadioGroup value={theme} onValueChange={(v) => pick(v as Theme)}>
            {(
              [
                ['system', 'System', 'monitor'],
                ['light', 'Light', 'sun'],
                ['dark', 'Dark', 'moon'],
              ] as const
            ).map(([value, label, glyph]) => (
              <Menu.RadioItem key={value} value={value} className={menuItem}>
                <Icon name={glyph} />
                <span className="flex-1">{label}</span>
                <Menu.ItemIndicator>
                  <Check className="text-accent" />
                </Menu.ItemIndicator>
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
          <Menu.Separator className="-mx-1 my-1 h-px bg-border" />
          <Menu.Item className={menuItem} onSelect={onSearch}>
            <Icon name="command" />
            <span className="flex-1">Command menu</span>
            <Kbd>{mod}K</Kbd>
          </Menu.Item>
          <Menu.Item className={menuItem} onSelect={onShortcuts}>
            <Icon name="keyboard" />
            <span className="flex-1">Keyboard shortcuts</span>
            <Kbd>?</Kbd>
          </Menu.Item>
          <Menu.Item asChild>
            <Link href="/privacy" className={menuItem}>
              <Icon name="doc" />
              Privacy policy
            </Link>
          </Menu.Item>
          <Menu.Separator className="-mx-1 my-1 h-px bg-border" />
          <Menu.Item asChild>
            <Link href={ALL_WORKSPACES} className={menuItem}>
              <Icon name="account" />
              Account and other products
            </Link>
          </Menu.Item>
          <Menu.Item className={menuItem} onSelect={() => void signOut()}>
            <Icon name="sign-out" />
            Sign out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

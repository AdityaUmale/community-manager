'use client';

import * as Menu from '@radix-ui/react-dropdown-menu';
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Icon } from './icon';
import { Tooltip } from './tooltip';

export interface RowMenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  href?: string;
  /** Opens in a new tab (a message in Discord, an issue in Linear). */
  external?: boolean;
  danger?: boolean;
  /** Left out of the menu when true, so callers can list every action and switch some off. */
  hidden?: boolean;
}

const item = 'flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm font-medium outline-none transition-colors duration-[120ms] [&_svg]:size-3.5 [&_svg]:shrink-0';

/**
 * A row's "⋯" menu, as on Dub's link and domain cards: the row's rarer actions, in groups split
 * by a line, with the destructive ones last and in red. Groups left empty are dropped.
 */
export function RowMenu({ label, groups }: { label: string; groups: RowMenuItem[][] }) {
  const shown = groups.map((g) => g.filter((i) => !i.hidden)).filter((g) => g.length);
  if (!shown.length) return null;
  return (
    <Menu.Root>
      <Tooltip label="More">
        <Menu.Trigger asChild>
          <Button variant="ghost" size="icon" aria-label={label}>
            <Icon name="more" />
          </Button>
        </Menu.Trigger>
      </Tooltip>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} collisionPadding={16} className="z-50 w-56 rounded-xl bg-surface p-1 shadow-pop menu-pop">
          {shown.map((group, gi) => (
            <Menu.Group key={gi}>
              {gi > 0 && <Menu.Separator className="-mx-1 my-1 h-px bg-border" />}
              {group.map((i) => {
                const Icon = i.icon;
                const className = cn(item, i.danger ? 'text-danger data-[highlighted]:bg-danger-soft' : 'text-fg-2 data-[highlighted]:bg-surface-2 data-[highlighted]:text-fg', !i.danger && '[&_svg]:text-fg-4');
                const body = (
                  <>
                    {Icon && <Icon aria-hidden />}
                    {i.label}
                  </>
                );
                if (i.href)
                  return (
                    <Menu.Item key={i.label} asChild>
                      {i.external ? (
                        <a href={i.href} target="_blank" rel="noreferrer" className={className}>
                          {body}
                        </a>
                      ) : (
                        <Link href={i.href} className={className}>
                          {body}
                        </Link>
                      )}
                    </Menu.Item>
                  );
                return (
                  <Menu.Item key={i.label} className={className} onSelect={i.onSelect}>
                    {body}
                  </Menu.Item>
                );
              })}
            </Menu.Group>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

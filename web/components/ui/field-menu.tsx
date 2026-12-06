'use client';

import * as Menu from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Icon, type IconName } from './icon';

/**
 * A raised field that opens a short list of choices, like statsnap's date-range presets: the
 * icon, the current choice and a chevron; the picked row is tinted with the accent. Used for the
 * Insights period and the community and kind filters.
 */
export function FieldMenu<T extends string>({
  label,
  icon,
  value,
  options,
  onChange,
  className,
  align = 'start',
}: {
  /** What is being picked, for screen readers and as the list's heading ("Period", "Community"). */
  label: string;
  icon?: IconName;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
  className?: string;
  align?: 'start' | 'end';
}) {
  const current = options.find((o) => o.id === value) ?? options[0];
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button variant="raised" aria-label={`${label}: ${current?.label ?? ''}`} className={cn('max-w-full justify-start', className)}>
          {icon && <Icon name={icon} />}
          <span className="min-w-0 truncate">{current?.label}</span>
          <Icon name="switcher" className="ml-auto" />
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align={align}
          sideOffset={6}
          collisionPadding={16}
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[max(var(--radix-dropdown-menu-trigger-width),11rem)] overflow-y-auto rounded-xl bg-surface p-1 shadow-pop menu-pop"
        >
          <Menu.Label className="px-2 pt-1.5 pb-1 text-xs font-medium text-fg-4">{label}</Menu.Label>
          <Menu.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
            {options.map((o) => (
              <MenuChoice key={o.id} value={o.id} picked={o.id === value}>
                {o.label}
              </MenuChoice>
            ))}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function MenuChoice({ value, picked, children }: { value: string; picked: boolean; children: ReactNode }) {
  return (
    <Menu.RadioItem
      value={value}
      className={cn(
        'flex h-[30px] cursor-pointer items-center gap-2 rounded-md px-2 text-sm font-medium whitespace-nowrap outline-none transition-colors duration-[120ms]',
        picked ? 'bg-nav-active text-accent' : 'text-fg-3 data-[highlighted]:bg-tint-hover data-[highlighted]:text-fg',
      )}
    >
      <span className="flex-1">{children}</span>
      <Menu.ItemIndicator>
        <Check className="size-3.5" aria-hidden />
      </Menu.ItemIndicator>
    </Menu.RadioItem>
  );
}

/** A page's toolbar, as in statsnap: views and filters on the left, the page's actions on the right. */
export function Toolbar({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2', className)}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex-none">{children}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

import Link from 'next/link';
import type { FormEvent, ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icon';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/**
 * One section of Settings, after the Kargul calendar design: the title and a line on what it does
 * above a card. The card holds the section's body (padded) or, with `flush`, its rows directly,
 * divided by hairlines. `help` and `action` make the card's last row: a note on the left, the
 * button (Save, Connect…) on the right. Given `onSubmit`, the card is the form, so Enter saves.
 */
export function SettingsCard({
  id,
  title,
  logo,
  description,
  help,
  action,
  tone,
  flush = false,
  onSubmit,
  children,
}: {
  id?: string;
  title: ReactNode;
  /** A platform's logo before the title, when the section is about one (Your team in Discord). */
  logo?: ReactNode;
  description?: ReactNode;
  help?: ReactNode;
  action?: ReactNode;
  tone?: 'danger';
  /** The children are rows (SettingRow, CardList) that run edge to edge. */
  flush?: boolean;
  onSubmit?: (e: FormEvent) => void;
  children?: ReactNode;
}) {
  const danger = tone === 'danger';
  const card = (
    <>
      {children && <div className={cn('min-w-0', flush ? 'flex flex-col divide-y divide-border' : 'flex flex-col gap-4 p-4')}>{children}</div>}
      {(help || action) && (
        <div className={cn('flex min-h-14 flex-col items-start gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between', danger ? 'bg-danger-soft/50' : 'bg-surface-2/60')}>
          <div className="min-w-0 text-sm text-fg-3">{help}</div>
          {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
        </div>
      )}
    </>
  );
  const cardClass = cn('card flex flex-col divide-y overflow-hidden', danger ? 'divide-danger-line [--card-ring:var(--danger-line)]' : 'divide-border');
  return (
    <section id={id} aria-label={typeof title === 'string' ? title : undefined} className="reveal flex scroll-mt-20 flex-col gap-3">
      <div className="flex flex-col gap-1.5 px-1">
        <h2 className={cn('flex items-center gap-2 text-base font-semibold', danger ? 'text-danger' : 'text-fg')}>
          {danger && <Icon name="warning" className="text-danger" />}
          {logo && (
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-surface shadow-control [&>*]:size-3.5">
              {logo}
            </span>
          )}
          {title}
        </h2>
        {description && <div className="max-w-[72ch] text-sm text-fg-3">{description}</div>}
      </div>
      {onSubmit ? (
        <form onSubmit={onSubmit} className={cardClass}>
          {card}
        </form>
      ) : (
        <div className={cardClass}>{card}</div>
      )}
    </section>
  );
}

/**
 * A setting as one of the calendar design's rows: what it is and a line on it at the left, its
 * control at the right, at least 68px tall. `stack` puts the control under the text on a phone
 * (fields and pickers); switches stay beside it. `inset` (the default) pads it for a flush card.
 */
export function SettingRow({ id, label, help, stack = false, inset = true, children }: { id: string; label: ReactNode; help?: ReactNode; stack?: boolean; inset?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex items-center gap-4 sm:gap-6', inset && 'min-h-[68px] px-4 py-3', stack && 'max-sm:flex-col max-sm:items-stretch max-sm:gap-3', stack && inset && 'max-sm:py-3.5')}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span id={`${id}-label`} className="text-sm font-medium text-fg">
          {label}
        </span>
        {help && (
          <span id={`${id}-help`} className="max-w-[60ch] text-xs leading-[1.4] text-fg-3">
            {help}
          </span>
        )}
      </div>
      <div className={cn('flex shrink-0 items-center gap-2', stack && 'max-sm:*:flex-1')}>{children}</div>
    </div>
  );
}

/**
 * An on/off setting as BoardUI's switch card: the whole row is the switch's label, so a click
 * anywhere on it flips it, and the row tints under the pointer. The switch keeps its own name and
 * description (the label and help), not the whole row's text.
 */
export function SwitchRow({
  id,
  label,
  help,
  checked,
  onCheckedChange,
  disabled = false,
  inset = true,
}: {
  id: string;
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  inset?: boolean;
}) {
  return (
    <label className={cn('flex items-center gap-4 sm:gap-6', inset ? 'min-h-[68px] px-4 py-3' : '-mx-2 rounded-lg px-2 py-2', disabled ? 'cursor-default' : 'cursor-pointer transition-colors duration-150 hover:bg-surface-2/50')}>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span id={`${id}-label`} className="text-sm font-medium text-fg">
          {label}
        </span>
        {help && (
          <span id={`${id}-help`} className="max-w-[60ch] text-xs leading-[1.4] text-fg-3">
            {help}
          </span>
        )}
      </span>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} aria-labelledby={`${id}-label`} aria-describedby={help ? `${id}-help` : undefined} />
    </label>
  );
}

/**
 * A setting that's managed elsewhere, as a row you click anywhere: what it is and a line on it,
 * then where it goes ("Manage docs →"). Opens in a new tab when `external`.
 */
export function LinkRow({ label, help, href, action, external = false, icon }: { label: ReactNode; help?: ReactNode; href: string; action: string; external?: boolean; icon?: IconName }) {
  return (
    <Link
      href={href}
      {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
      className="group flex min-h-[68px] items-center gap-4 px-4 py-3 transition-colors duration-150 outline-none hover:bg-surface-2/50 focus-visible:bg-surface-2/50 sm:gap-6"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium text-fg">{label}</span>
        {help && <span className="max-w-[60ch] text-xs leading-[1.4] text-fg-3">{help}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-fg-2 group-hover:text-fg">
        {action}
        <Icon name={icon ?? (external ? 'external' : 'arrow-right')} className="transition-transform duration-150 group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

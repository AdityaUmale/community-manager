import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * An on/off setting that takes effect when flipped. Pair it with a visible label (`aria-labelledby` or `aria-label`).
 * The thumb moves on Astryx's UISwitch spring (settles without a wobble) and stretches while it's
 * pressed, as beUI's switch does (beui.dev, MIT), so a press feels held before it flips.
 */
export function Switch({ checked, onCheckedChange, className, disabled, ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & { checked: boolean; onCheckedChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'group relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors duration-150 disabled:opacity-50',
        checked ? 'border-accent bg-accent' : 'border-transparent bg-border-strong',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className={cn(
          'h-[18px] w-[18px] rounded-full bg-white shadow-xs transition-[translate,width] duration-[250ms,160ms] ease-[var(--spring-switch),var(--ease-out)] group-enabled:group-active:w-[22px]',
          // Stretched while pressed, it grows toward the middle: from the right edge when on.
          checked ? 'translate-x-[18px] group-enabled:group-active:translate-x-[14px]' : 'translate-x-[2px]',
        )}
      />
    </button>
  );
}

import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

type CtaLinkProps = ComponentProps<'a'> & {
  variant?: 'primary' | 'secondary';
  size?: 'sm' | 'md';
};

export function CtaLink({ variant = 'primary', size = 'md', className, ...props }: CtaLinkProps) {
  return (
    <a
      className={cn(
        'group/cta inline-flex items-center justify-center gap-2 rounded-xl font-medium whitespace-nowrap',
        size === 'md' ? 'h-11 px-5 text-[15px] tracking-wide' : 'h-8 px-4 text-sm tracking-wide',
        variant === 'primary'
          ? 'tactile [--depth:5px]'
          : 'border border-border-strong bg-surface text-fg shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-colors duration-150 ease-out hover:bg-surface-2 active:bg-surface-3',
        className,
      )}
      {...props}
    />
  );
}

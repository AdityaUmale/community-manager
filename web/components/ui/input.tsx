import type { InputHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Shared by Input, Select and Textarea: a white field with a 1px ring; focus turns the ring the
 * accent color with a 4px soft halo.
 */
export const fieldClass = cn(
  // 16px on touch screens: iPhone zooms the page into any smaller field.
  'press w-full rounded-lg bg-surface text-sm text-fg shadow-control pointer-coarse:text-base',
  'hover:bg-surface-2 focus-visible:bg-surface focus-visible:shadow-focus focus-visible:outline-none',
  'aria-invalid:shadow-focus-danger',
  'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-4',
);

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(fieldClass, 'h-[30px] px-2.5 pointer-coarse:h-10', className)} {...props} />;
}

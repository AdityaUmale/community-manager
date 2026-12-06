import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { fieldClass } from './input';

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(fieldClass, 'min-h-20 px-2.5 py-2 leading-5', className)} {...props} />;
}

/**
 * "2,840 / 3,000 characters" under a field with a limit, shown once the text gets near it, so a
 * long paste that stops at the limit doesn't lose its end without anyone noticing.
 */
export function CharCount({ id, length, max }: { id?: string; length: number; max: number }) {
  if (length < max * 0.8) return null;
  return (
    <span id={id} className={cn('text-xs tabular-nums', length >= max ? 'text-danger' : 'text-fg-3')}>
      {length >= max ? `${max.toLocaleString('en-US')} characters is the most this takes; anything longer was cut off.` : `${length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')} characters`}
    </span>
  );
}

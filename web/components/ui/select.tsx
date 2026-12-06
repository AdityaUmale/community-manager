import type { SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { fieldClass } from './input';

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(fieldClass, 'h-[30px] w-auto pr-7 pl-2.5 pointer-coarse:h-10', className)} {...props} />;
}

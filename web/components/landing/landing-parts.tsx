import { cn } from '@/lib/utils';
import { BrandMark } from './brand-mark';

export function Avatar({ src, className = 'size-8 ring-1 ring-border' }: { src: string; className?: string }) {
  return <img src={src} alt="" width={160} height={160} loading="lazy" className={cn('shrink-0 rounded-full object-cover', className)} />;
}

/** `size` is separate from `className` because `cn` joins classes without merging them. */
export function BotAvatar({ className, size = 'size-8' }: { className?: string; size?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-surface-2 ring-1 ring-border', size, className)}>
      <BrandMark className="size-[78%]" />
    </span>
  );
}

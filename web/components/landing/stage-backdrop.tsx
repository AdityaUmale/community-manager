import { cn } from '@/lib/utils';
import { type PaintingName, SceneryPicture, sceneryDark } from './scenery-picture';

const scenes = {
  sky: 'lantern-sky',
  balloons: 'pricing-balloons',
  clouds: 'paper-planes',
  board: 'community-banks',
} satisfies Record<string, PaintingName>;

export function SectionScenery({ scene, className }: { scene: keyof typeof scenes; className?: string }) {
  return <SceneryPicture name={scenes[scene]} className={cn('pointer-events-none absolute inset-x-0 -z-10 w-full object-cover select-none', sceneryDark, className)} />;
}

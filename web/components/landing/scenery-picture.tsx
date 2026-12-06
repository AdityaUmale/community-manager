const paintings = {
  'hero-village': { width: 1376, height: 768 },
  'pricing-balloons': { width: 1584, height: 672 },
  'footer-town': { width: 1584, height: 672 },
  'community-banks': { width: 1584, height: 672 },
  'lantern-sky': { width: 1376, height: 768 },
  'paper-planes': { width: 1584, height: 672 },
} as const;

export type PaintingName = keyof typeof paintings;

const smallerWidths = [640, 1024];

/** In dark mode the paintings behind text stay faint, so text over them keeps 4.5:1 (DESIGN.md, Landing). */
export const sceneryDark = 'dark:opacity-25 dark:brightness-50 dark:saturate-[0.8]';

type SceneryPictureProps = {
  name: PaintingName;
  className?: string;
  sizes?: string;
  priority?: boolean;
};

export function SceneryPicture({ name, className, sizes = '100vw', priority = false }: SceneryPictureProps) {
  const { width, height } = paintings[name];
  const widths = [...smallerWidths, width];
  const srcSet = (format: 'avif' | 'webp') => widths.map((w) => `/images/${name}-${w}.${format} ${w}w`).join(', ');

  return (
    <picture className="contents">
      <source type="image/avif" srcSet={srcSet('avif')} sizes={sizes} />
      <img
        src={`/images/${name}-${width}.webp`}
        srcSet={srcSet('webp')}
        sizes={sizes}
        alt=""
        aria-hidden="true"
        width={width}
        height={height}
        decoding="async"
        fetchPriority={priority ? 'high' : 'low'}
        className={className}
      />
    </picture>
  );
}

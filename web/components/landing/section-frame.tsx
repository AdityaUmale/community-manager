import type { ReactNode } from 'react';

/** The hatched strip along each side of the frame, after Recall's sections. */
function Rail({ side }: { side: 'left' | 'right' }) {
  return (
    <div
      aria-hidden="true"
      className={`absolute inset-y-0 w-4 bg-[size:10px_10px] text-fg/[0.07] [background-image:repeating-linear-gradient(315deg,currentColor_0_1px,#0000_0_50%)] md:w-14 ${side === 'left' ? '-left-4 md:-left-14' : '-right-4 md:-right-14'}`}
    />
  );
}

type SectionFrameProps = {
  id: string;
  title: ReactNode;
  description: ReactNode;
  /** A painting behind the section; it shows around the frame and behind the heading. */
  scenery?: ReactNode;
  /** Less room above: after the hero, which ends in open floor, or under a section this one continues. */
  tightTop?: boolean;
  /** Less room below: before the footer, which brings its own, or above a section that continues this one. */
  tightBottom?: boolean;
  children: ReactNode;
};

/**
 * A section in Recall's frame: one bordered column with hatched rails, the heading in its own
 * block with a line under it, then the content on the page color.
 */
export function SectionFrame({ id, title, description, scenery, tightTop = false, tightBottom = false, children }: SectionFrameProps) {
  const top = tightTop ? 'pt-10 sm:pt-12' : 'pt-24 sm:pt-32';
  const bottom = tightBottom ? 'pb-16 sm:pb-20' : 'pb-24 sm:pb-32';
  const spacing = `${top} ${bottom}`;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`relative isolate scroll-mt-28 overflow-hidden px-4 md:px-14 ${spacing}`}>
      {scenery}
      <div className="relative mx-auto max-w-6xl border border-border">
        <Rail side="left" />
        <Rail side="right" />

        <div className="flex flex-col items-center border-b border-border px-6 py-12 text-center md:px-14 md:py-16">
          <h2 id={`${id}-title`} className="max-w-4xl text-3xl font-medium tracking-tighter text-balance text-fg md:text-4xl">
            {title}
          </h2>
          <p className="mt-3 max-w-xl font-medium text-balance text-fg-2">{description}</p>
        </div>

        <div className="bg-bg">{children}</div>
      </div>
    </section>
  );
}

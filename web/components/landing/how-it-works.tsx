import type { ReactNode } from 'react';
import { AnswerDemo, ConnectDemo, FixDemo, TrackDemo } from './bento-visuals';
import { SectionFrame } from './section-frame';

type Step = {
  title: string;
  description: string;
  visual: ReactNode;
};

const steps: Step[] = [
  {
    title: 'You connect your docs',
    description: 'Point it at your docs site or repo, then pick the channels it should watch.',
    visual: <ConnectDemo />,
  },
  {
    title: 'It answers from your docs',
    description: 'It answers in the thread. When your docs don’t cover the question, it asks you instead of guessing.',
    visual: <AnswerDemo />,
  },
  {
    title: 'It tracks every issue',
    description: 'Every report and request becomes a card you can follow. It files the issue in your issue tracker on its own, or waits for your yes if you’d rather decide.',
    visual: <TrackDemo />,
  },
  {
    title: 'It tells everyone it’s fixed',
    description: 'When the issue closes, it drafts a reply to every reporter. Approve it, and it posts in their original threads.',
    visual: <FixDemo />,
  },
];

/**
 * How it works, as Recall's bento: the four steps in a 2×2 grid split by hairlines, inside the
 * shared frame. Each step's demo plays above its title and fades into the page.
 */
export function HowItWorks() {
  return (
    <SectionFrame
      id="how-it-works"
      tightTop
      title={
        <>
          <span className="block text-fg-3">Your team can’t be online all day.</span>
          <span className="block">Your members are.</span>
        </>
      }
      description="People who took the time to report a problem deserve to hear back. Set it up in about 10 minutes, and it answers, sorts and follows up while you’re away."
    >
      <ol className="grid grid-cols-1 gap-px bg-border md:grid-cols-2">
        {steps.map((step) => (
          <li key={step.title} className="flex min-h-[30rem] flex-col bg-bg md:min-h-[33rem]">
            <div aria-hidden="true" className="relative min-h-0 flex-1">
              {step.visual}
            </div>
            <div className="flex flex-col gap-2 px-6 pt-2 pb-8 md:px-8">
              <h3 className="text-lg font-semibold tracking-tighter text-fg">{step.title}</h3>
              <p className="max-w-[48ch] text-pretty text-fg-2">{step.description}</p>
            </div>
          </li>
        ))}
      </ol>
    </SectionFrame>
  );
}

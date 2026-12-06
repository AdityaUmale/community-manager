import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { AnswersVisual, FeedbackVisual, InboxVisual, KnowledgeVisual, TeamChatVisual } from './dashboard-visuals';
import { SectionScenery } from './stage-backdrop';

type Feature = {
  page: string;
  title: string;
  description: string;
  visual: ReactNode;
  visualLabel: string;
  /** `wide` takes half the row; `lead` is a small card that spans the row on tablets. */
  layout?: 'wide' | 'lead';
};

// Three cards on the first row and two wider ones on the second, one per dashboard page.
const features: Feature[] = [
  {
    page: 'Inbox',
    title: 'Approve or skip each card.',
    description: 'Grouped reports and the questions it wasn’t sure about wait here as cards. Turn on rules and routine ones stop asking.',
    visual: <InboxVisual />,
    visualLabel: 'The Inbox window with three cards waiting. The first is a bug with four reporters, with a Create issue button and a Skip button.',
    layout: 'lead',
  },
  {
    page: 'Answers',
    title: 'Check what it said.',
    description: 'Read every automated answer and fix the ones that missed.',
    visual: <AnswersVisual />,
    visualLabel: 'Three answered questions. Two are marked as answered, and the one about Deno support is marked as fixed by you.',
  },
  {
    page: 'Knowledge',
    title: 'Teach it once.',
    description: 'What you fix becomes a fact it uses next time. Add what the team knows but never wrote down, and see which docs it reads.',
    visual: <KnowledgeVisual />,
    visualLabel: 'A grid of what the bot reads: your website, notes, files, GitHub and your own fixes, around the Folktender bell.',
  },
  {
    page: 'Feedback',
    title: 'Follow every report to “shipped”.',
    description: 'Each report keeps its full story, from the first message in your community to the reply that told everyone it was fixed. Status follows your issue tracker on its own.',
    visual: <FeedbackVisual />,
    visualLabel: 'Three reports on the way to shipped: ENG-212 is shipped, ENG-219 is in progress and number 318 is filed.',
    layout: 'wide',
  },
  {
    page: 'Overview',
    title: 'Know what your community asks about most.',
    description: 'Ask the bot in your team chat what members asked most this week. Overview groups the same questions into topics and ranks issues by how many people reported them.',
    visual: <TeamChatVisual />,
    visualLabel: 'The approvals channel. A teammate asks the bot what people asked most this week, and it lists password resets 14 times, exporting to CSV 9 times and Deno support 6 times, noting password resets are up from 8 last week.',
    layout: 'wide',
  },
];

/** A piece of the interface on an accent glow, cropped by the card, with the words underneath. */
function FeatureCard({ feature }: { feature: Feature }) {
  // Desktops show three, then two. Tablets show the Inbox full width and the rest two to a row.
  let span = 'md:col-span-3 lg:col-span-2';
  if (feature.layout === 'wide') span = 'md:col-span-3';
  else if (feature.layout === 'lead') span = 'md:col-span-6 lg:col-span-2';
  return (
    <li className={cn('group flex flex-col overflow-hidden rounded-[28px] bg-surface ring-1 ring-fg/[0.06]', span)}>
      <div role="img" aria-label={feature.visualLabel} className="relative flex h-72 items-center justify-center overflow-hidden">
        <span className="absolute inset-0 [background-image:radial-gradient(ellipse_80%_70%_at_50%_0%,color-mix(in_srgb,var(--accent)_26%,transparent),transparent)]" />
        <span className="absolute inset-0 text-accent/40 [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:9px_9px] [mask-image:radial-gradient(ellipse_55%_50%_at_85%_10%,black,transparent)]" />
        {feature.visual}
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-b from-transparent to-surface" />
      </div>
      <div className="flex flex-col px-7 pt-2 pb-7 md:px-8">
        <h3 className="text-2xl font-medium tracking-tighter text-balance text-fg">{feature.title}</h3>
        <p className="mt-2.5 text-pretty text-fg-2">{feature.description}</p>
      </div>
    </li>
  );
}

export function DashboardFeatures() {
  return (
    <section id="dashboard" aria-labelledby="dashboard-title" className="relative isolate scroll-mt-28 overflow-hidden py-24 sm:py-32">
      <SectionScenery scene="sky" className="top-0 h-[30rem] object-top opacity-75 [mask-image:linear-gradient(to_bottom,transparent,black_22%,black_50%,transparent)] sm:h-[40rem]" />
      <SectionScenery scene="clouds" className="bottom-0 h-[24rem] object-center opacity-55 [mask-image:linear-gradient(to_bottom,transparent,black_30%,black_75%,transparent)] sm:h-[34rem]" />
      <div className="mx-auto flex max-w-6xl flex-col px-4 sm:px-6">
        <div className="flex flex-col items-center text-center">
          <h2 id="dashboard-title" className="max-w-4xl text-3xl font-medium tracking-tighter text-balance text-fg md:text-4xl">
            <span className="block text-fg-3">Know what your community is asking.</span>
            <span className="block">Just ask.</span>
          </h2>
          <p className="mt-3 max-w-xl font-medium text-balance text-fg-2">
            Ask the bot in your team chat what members asked most this week. Open the dashboard when you want the detail.
          </p>
        </div>

        <ul className="mt-12 grid grid-cols-1 gap-5 sm:mt-14 md:grid-cols-6">
          {features.map((feature) => (
            <FeatureCard key={feature.page} feature={feature} />
          ))}
        </ul>
      </div>
    </section>
  );
}

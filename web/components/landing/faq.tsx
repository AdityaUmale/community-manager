import { Plus } from 'lucide-react';
import { brand } from '@/lib/brand';
import { SectionFrame } from './section-frame';
import { SectionScenery } from './stage-backdrop';

/** `pricing` questions are repeated on /pricing. */
type Question = { question: string; answer: string; pricing?: boolean };

const questions: Question[] = [
  {
    question: 'Will my community feel like it’s run by a robot?',
    answer:
      'No. It talks like a friendly person on your team, and you give it your own name and picture. It replies only to questions and to messages addressed to it. When it isn’t sure, it asks you instead of guessing.',
  },
  {
    question: 'Do you use it yourselves?',
    answer:
      'Yes. We built it for our own community. Our Discord had 3,000 members and we couldn’t keep up, so it started answering their questions, filing their bug reports to GitHub, and replying to each person when the fix was released. That community now has 10,000 members.',
  },
  {
    question: 'Does it post anything without my OK?',
    answer:
      'It answers questions on its own, from your docs, with a link to the page it used. Once you connect an issue tracker, it files new bug reports and requests there itself, adds to the existing issue when it’s the same problem, and tells your team what it filed. Want to OK each one first? Turn off “File new bug reports and requests automatically” in Settings, and reports wait in your Inbox until you say yes. “It’s fixed” replies post only after you approve them. It never pings @everyone, @here or roles.',
  },
  {
    question: 'What happens when it doesn’t know the answer?',
    answer: 'It doesn’t guess. The question lands in your Inbox as a card, and your answer goes back to the member in their thread. Save it to Knowledge and it can answer the next one itself.',
  },
  {
    question: 'What can it learn from?',
    answer: 'Your docs site, a GitHub repo, or text you paste in. It also reads PDFs members attach to their messages, up to 20 pages, and the corrections you make in the dashboard.',
  },
  {
    question: 'Will it flood my channels?',
    answer:
      'No. It replies to questions and to messages addressed to it, and gives each report a one-line reply. It stays quiet in read-only channels, and limits how often it replies to any one member.',
  },
  {
    question: 'My community isn’t about software. Does it still work?',
    answer:
      'Yes. It’s built for gaming servers, creator memberships, courses and clubs too. Pick your community type during setup and it uses your words for reports and requests. You don’t need an issue tracker: reports stay as cards you mark done in the dashboard.',
  },
  {
    question: 'Which platforms does it work with?',
    answer:
      'Discord, Telegram and Slack for your community, and Linear, GitHub, Jira, GitLab, Asana or ClickUp for issues. One workspace can hold several communities, so a Discord server and a Telegram group can share one Inbox.',
  },
  {
    question: 'What happens to my community’s messages?',
    answer:
      'They’re used only to run the bot for your community. We don’t sell data or show ads. Remove the bot and everything for that community is erased 7 days later. Adding it back within those 7 days keeps your setup.',
  },
  {
    pricing: true,
    question: 'Is there a free plan?',
    answer:
      'No, but every plan starts with a 7-day free trial. You add a card when you start it, and you’re charged only if you keep going after day 7. Cancel before then and you pay nothing. Team is $49 a month and Growth is $99, or 2 months free when you pay yearly.',
  },
  {
    pricing: true,
    question: 'What happens when I run out of answers?',
    answer:
      'The bot pauses until your next month starts: it stops reading, answering and filing, and nothing is charged extra. You get a heads-up at 80%, and you can move to a bigger plan any time to start it again right away.',
  },
];

export const pricingQuestions = questions.filter((q) => q.pricing);

/**
 * After Recall's FAQ: a column of question pills, each opening a second pill with the answer.
 * Native `<details>` sharing one `name`, so one stays open at a time and it works without
 * JavaScript; `.faq` in globals.css animates the opening.
 */
export function Faq() {
  return (
    <SectionFrame id="faq" title="Questions founders ask first" description="What people ask before they add it. Anything else, email us and a person answers." tightTop tightBottom>
      <div className="relative isolate overflow-hidden">
        {/* A notice board people are asking about, and a mailbox for "Email us", faint along the bottom. */}
        <SectionScenery scene="board" className="bottom-0 h-auto opacity-35 [mask-composite:intersect] [mask-image:linear-gradient(to_bottom,transparent,black_45%,black_80%,transparent),linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]" />
        <div className="mx-auto flex max-w-3xl flex-col gap-2 px-4 pt-12 pb-40 sm:pb-56 md:px-10 md:pt-16 lg:pb-64">
          {questions.map(({ question, answer }) => (
            <details key={question} name="faq" className="faq group">
              <summary className="no-chevron flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl border border-border bg-surface px-5 py-4 text-left font-medium tracking-tight text-fg shadow-[0_1px_2px_rgb(29_28_26/0.04)] transition-[border-color,box-shadow] duration-200 ease-out select-none hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent group-open:border-accent/40 group-open:shadow-[0_0_0_4px_color-mix(in_srgb,var(--accent)_12%,transparent)] [&::-webkit-details-marker]:hidden">
                <span>{question}</span>
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-fg/[0.05] text-fg-2 transition-[rotate,background-color,color] duration-200 ease-out group-open:rotate-45 group-open:bg-accent group-open:text-on-accent"
                >
                  <Plus className="size-4" strokeWidth={2} />
                </span>
              </summary>
              <div className="pt-2">
                <p className="rounded-xl border border-border bg-surface px-5 py-4 leading-relaxed text-pretty text-fg-2">{answer}</p>
              </div>
            </details>
          ))}
          <p className="mt-6 text-center text-sm font-medium text-fg-3">
            Still wondering about something?{' '}
            <a href={`mailto:${brand.contactEmail}`} className="text-accent underline-offset-4 hover:underline">
              Email us
            </a>
          </p>
        </div>
      </div>
    </SectionFrame>
  );
}

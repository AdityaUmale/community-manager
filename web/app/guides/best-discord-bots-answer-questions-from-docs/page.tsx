import type { Metadata } from 'next';
import Link from 'next/link';
import { tiers } from '@/components/landing/pricing';
import { LegalPage } from '@/components/legal-page';
import { brand } from '@/lib/brand';
import { site } from '@/lib/site';
import { guides } from '../guides';

const guide = guides.find((g) => g.slug === 'best-discord-bots-answer-questions-from-docs')!;
const [team, growth] = tiers;

export const metadata: Metadata = {
  title: guide.title,
  description: 'Six Discord bots that answer member questions from your docs, side by side: which chat apps they cover, what else they do, and what they cost. Facts from each company’s own site.',
  alternates: { canonical: `/guides/${guide.slug}` },
  openGraph: { type: 'article', title: guide.title, url: `/guides/${guide.slug}` },
};

const article = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: guide.title,
  datePublished: '2026-12-11',
  dateModified: '2026-12-11',
  author: { '@type': 'Person', name: 'Aditya Umale', jobTitle: 'Founder' },
  publisher: { '@id': `${site.url}/#organization` },
  mainEntityOfPage: `${site.url}/guides/${guide.slug}`,
};

type Bot = { name: string; apps: string; also: string; price: string };

/** One row per bot. Every fact is from that company's own site, checked on the date in `guides.ts`. */
const bots: Bot[] = [
  {
    name: 'Kapa.ai',
    apps: 'Discord, Slack',
    also: 'Widget for your docs site, support form deflector, Zendesk agent, MCP server',
    price: 'Starter free for 14 days. Growth: price on request',
  },
  {
    name: 'Inkeep',
    apps: 'Discord, Slack',
    also: 'Draft mode so your team reviews answers first. Agents can work in Jira, Linear and GitHub, with you approving each action',
    price: 'No public price. You book a demo',
  },
  {
    name: 'Mava',
    apps: 'Discord, Telegram, Slack, web chat, email',
    also: 'One shared inbox for every channel, with hand-over to a person',
    price: 'Free for 30 requests a month. Then $39, $99 or $199 a month. 14-day trial, no card',
  },
  {
    name: 'CrawlChat',
    apps: 'Discord, Slack',
    also: 'Bot for GitHub Discussions, MCP server. Reads GitHub issues and Linear as sources',
    price: '$29, $99 or $299 a month. 7-day free trial',
  },
  {
    name: 'Quickchat AI',
    apps: 'Discord, Telegram, Slack, WhatsApp, Messenger and more',
    also: 'No-code setup, welcome messages, roleplay and gaming bots too',
    price: 'Free for personal, non-commercial use. Commercial plans from $9 a month',
  },
  {
    name: 'Folktender',
    apps: 'Discord, Slack, Telegram',
    also: 'Files bug reports in Linear, GitHub, Jira, GitLab, Asana or ClickUp, then replies in the thread when the fix is live. Open source',
    price: `${team.price} or ${growth.price} a month. 7-day free trial`,
  },
];

/** `/guides/best-discord-bots-answer-questions-from-docs`: a plain comparison, answer first. */
export default function BestDiscordDocsBotsPage() {
  return (
    <LegalPage title={guide.title} updated={guide.updated}>
      {/* `<` is escaped so no text in the data can close the script tag. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(article).replace(/</g, '\\u003c') }} />
      <p className="text-fg-3">By Aditya Umale, founder of Folktender</p>
      <p>
        Six Discord bots answer member questions from your own docs: Kapa.ai, Inkeep, Mava, CrawlChat, Quickchat AI and Folktender. All of them read your docs and reply in your server. They differ in price, in which other chat apps they cover, and in what
        happens to the bug reports people post.
      </p>
      <p>
        We make Folktender, so read our row with that in mind. Every fact below comes from each company’s own site, checked on {guide.updated}. Prices change, so check theirs before you buy.
      </p>

      <h2>Which bots made this list?</h2>
      <p>A bot made the list if it does all of these:</p>
      <ul>
        <li>You add it to your Discord server as a bot.</li>
        <li>It answers from docs you point it at, not only from what the AI already knows.</li>
        <li>It’s sold to teams, with a price or a trial on its site.</li>
      </ul>
      <p>That leaves out chat and roleplay bots with no docs, and doc chatbots that have no Discord bot.</p>

      <h2>How do they compare?</h2>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[40rem] border-collapse text-left text-xs leading-5">
          <thead className="bg-surface text-fg">
            <tr>
              <th scope="col" className="p-3 font-semibold">
                Bot
              </th>
              <th scope="col" className="p-3 font-semibold">
                Chat apps
              </th>
              <th scope="col" className="p-3 font-semibold">
                What else it does
              </th>
              <th scope="col" className="p-3 font-semibold">
                Price
              </th>
            </tr>
          </thead>
          <tbody>
            {bots.map((bot) => (
              <tr key={bot.name} className="border-t border-border align-top">
                <th scope="row" className="p-3 font-semibold text-fg">
                  {bot.name}
                </th>
                <td className="p-3">{bot.apps}</td>
                <td className="p-3">{bot.also}</td>
                <td className="p-3">{bot.price}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Kapa.ai: one bot for your docs site, Slack and Discord</h2>
      <p>
        Kapa answers when someone @mentions it. In a Forum channel it can answer every new post on its own. It reads more than 20 kinds of sources, including docs sites, PDFs, GitHub and Notion. The same knowledge also powers a widget on your docs site.
      </p>
      <p>Pick it if you want one AI answer box across your docs site, support form and community, and you’re fine talking to sales after the trial.</p>

      <h2>Inkeep: answers your team can check before they post</h2>
      <p>
        Inkeep replies when @mentioned, and can auto-reply to new threads in the channels you choose. AI Draft Mode lets your team review an answer before it goes out. When it can’t help, escalation buttons let the member tag a person or a role.
      </p>
      <p>Pick it if you want to build your own agents on the same platform and don’t mind a sales demo first.</p>

      <h2>Mava: a support inbox for Discord and Telegram</h2>
      <p>
        Mava is a help desk first. Questions from Discord, Telegram, Slack, email and web chat land in one shared inbox, and its AI answers the ones it can. On the Growth plan it can also learn from your team’s past Discord replies.
      </p>
      <p>Pick it if you run support like tickets and want people to pick up what the AI can’t answer.</p>

      <h2>CrawlChat: built for technical docs</h2>
      <p>
        CrawlChat reads your docs plus GitHub issues, pull requests and Discussions, and Linear pages. You tag the bot in Discord to ask it something. It also answers in Slack and GitHub Discussions. The Grow plan adds a report of gaps in your docs.
      </p>
      <p>Pick it if your answers live across docs and old GitHub threads.</p>

      <h2>Quickchat AI: no code, many chat apps</h2>
      <p>
        You name the bot, give it instructions, add your docs or wiki, then click <strong>Add to your Discord server</strong>. It works in many other chat apps too, and it’s made for gaming and roleplay servers as much as software.
      </p>
      <p>Pick it if you want to try an AI bot today for little money and don’t need it tied to your issue tracker.</p>

      <h2>Folktender: when bug reports matter as much as answers</h2>
      <p>
        Folktender answers from your docs site or repo, with a link to the page it used. When the docs don’t cover a question, it asks your team instead of guessing. It also spots bug reports in normal chat and files them in your tracker, on its own or after your
        OK.
      </p>
      <p>
        When the fix is live, it replies in the thread where each person reported it. Our guides on <Link href="/guides/discord-bug-reports-to-github-issues">filing Discord bug reports to GitHub</Link> and{' '}
        <Link href="/guides/tell-discord-members-when-bug-is-fixed">telling members their bug is fixed</Link> show how that works.
      </p>
      <p>
        The code is open source under the AGPL, so you can read it first or <a href={`${brand.sourceUrl}/blob/master/docs/self-hosting.md`}>run it on your own server</a> for free.
      </p>
      <p>The trade-off: it reads your docs site or repo, not 20 kinds of sources, and it only works in chat apps. There’s no widget for your docs site.</p>

      <h2>What should you check before you pick one?</h2>
      <ol className="ml-5 flex list-decimal flex-col gap-2">
        <li>Does it answer only when tagged, or every new post in a channel? Most members won’t tag a bot.</li>
        <li>What does it do when your docs don’t have the answer? Guessing is worse than saying “I’ll ask the team”.</li>
        <li>Can your team see answers before they post, at least for the first week?</li>
        <li>Where do bug reports go? If the answer is “nowhere”, someone still has to read every channel.</li>
        <li>What counts toward the price: answers, messages, credits or seats? Count your busiest week, not an average one.</li>
      </ol>

      <h2>How do you try one without annoying your members?</h2>
      <ol className="ml-5 flex list-decimal flex-col gap-2">
        <li>Start with one channel, like #help or a Forum channel. Keep it out of #general.</li>
        <li>Turn on review first, so your team approves each answer.</li>
        <li>Read a week of answers. Where it got something wrong, fix the docs, so the next answer is right.</li>
        <li>Tell members it’s a bot and how to reach a person.</li>
        <li>Open more channels once most answers go out without edits.</li>
      </ol>

      <h2>Do you need a bot at all?</h2>
      <p>
        My honest take: if you get a few questions a day and someone on the team answers within a few hours, you don’t need one yet. Pin an FAQ and move questions to a Forum channel. A bot starts to pay off when the same questions come in every day and nobody is
        online at night.
      </p>

      <h2>What does Folktender cost?</h2>
      <p>
        Team is {team.price} a month for one community, after a 7-day free trial. <Link href="/pricing">See pricing</Link> for what each plan includes, or read <Link href="/">how Folktender works</Link>.
      </p>
    </LegalPage>
  );
}

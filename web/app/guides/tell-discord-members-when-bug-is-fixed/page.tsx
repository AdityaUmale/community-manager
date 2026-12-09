import type { Metadata } from 'next';
import Link from 'next/link';
import { tiers } from '@/components/landing/pricing';
import { LegalPage } from '@/components/legal-page';
import { site } from '@/lib/site';
import { guides } from '../guides';

const guide = guides.find((g) => g.slug === 'tell-discord-members-when-bug-is-fixed')!;
const [team] = tiers;

export const metadata: Metadata = {
  title: guide.title,
  description: 'Reply in the thread where the bug was reported, once the fix is live, not when it’s merged. Doing it by hand, with a changelog channel, or with a bot that replies for you.',
  alternates: { canonical: `/guides/${guide.slug}` },
  openGraph: { type: 'article', title: guide.title, url: `/guides/${guide.slug}` },
};

const article = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: guide.title,
  datePublished: '2026-12-09',
  dateModified: '2026-12-09',
  author: { '@type': 'Person', name: 'Aditya Umale', jobTitle: 'Founder' },
  publisher: { '@id': `${site.url}/#organization` },
  mainEntityOfPage: `${site.url}/guides/${guide.slug}`,
};

/** Shown as a code block: roughly what the reply looks like in one thread, for a made-up product. */
const exampleReply = `#help
  Priya: export to PDF crashes since the update
  ...
  Folktender: @Priya Good news: this is now released in v2.4.1.
              Thanks for reporting it!
              https://example.com/driftnote/releases/v2.4.1`;

/** `/guides/tell-discord-members-when-bug-is-fixed`: a plain how-to, answer first. */
export default function TellDiscordMembersBugFixedPage() {
  return (
    <LegalPage title={guide.title} updated={guide.updated}>
      {/* `<` is escaped so no text in the data can close the script tag. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(article).replace(/</g, '\\u003c') }} />
      <p className="text-fg-3">By Aditya Umale, founder of Folktender</p>
      <p>
        To tell a Discord member their bug is fixed, reply in the thread where they reported it and @mention them, once the fix is live. Not when the code is merged. You can do it by hand from a forum channel, post releases to a changelog channel, or use a bot that
        replies for you.
      </p>
      <p>Most teams skip this. The fix ships and the person who reported it never hears. Next time, they don’t bother reporting.</p>

      <h2>When is a bug actually fixed for your members?</h2>
      <p>
        When the fix is in the version they use. For a web app, that’s the production deploy. For an app people install, it’s the release.
      </p>
      <p>If you say “fixed” and they still see the bug, that’s worse than saying nothing. Name the version that has the fix, so they know what to update to.</p>

      <h2>How do you tell reporters by hand?</h2>
      <ol className="ml-5 flex list-decimal flex-col gap-2">
        <li>
          Keep bug reports in a Forum channel, one post per report. Our guide on <Link href="/guides/discord-bug-reports-to-github-issues">turning Discord bug reports into GitHub issues</Link> covers the setup.
        </li>
        <li>When you file the issue, paste its link in the post, and paste the post’s link in the issue. Now each one points at the other.</li>
        <li>When you publish a release, go through the issues it closed. Open the Discord link in each one.</li>
        <li>Reply in the post. @mention the reporter, say which version has the fix, and link the release notes.</li>
        <li>Change the post’s tag to Fixed.</li>
      </ol>
      <p>
        This costs nothing. It breaks when reports land in #general instead of the forum, or when three people report the same bug in three places. You find one of them and miss the other two.
      </p>

      <h2>Is a changelog channel enough?</h2>
      <p>
        No, but it’s still worth having. A changelog channel tells everyone what changed. It doesn’t tell the person who reported the bug, and most members don’t read release notes closely enough to spot their own bug in a list.
      </p>
      <p>
        You can post GitHub releases to it without writing code. In the channel’s settings, open <strong>Integrations</strong>, create a webhook and copy its URL. Add <code>/github</code> to the end. Then in your repo, go to <strong>Settings</strong>, then{' '}
        <strong>Webhooks</strong>, paste that URL, set the content type to <code>application/json</code> and pick only the <strong>Releases</strong> event.
      </p>

      <h2>Can a bot reply to each reporter for you?</h2>
      <p>
        Yes, if you write one. It has to remember which Discord message became which issue, notice when the issue closes, and then check the fix is live before it says anything. That last step is the one home-made bots usually skip, so they reply on close.
      </p>
      <p>It also has to handle people who left the server, people who don’t want to be pinged, and the same bug reported in several threads.</p>

      <h2>How does Folktender tell members their bug is fixed?</h2>
      <p>
        Folktender files bug reports from your Discord as issues in your tracker. Each issue stays linked to every message that reported it. When the fix is live, the bot replies in each of those threads. Here’s how it decides “live”:
      </p>
      <ol className="ml-5 flex list-decimal flex-col gap-2">
        <li>It waits for the issue to be closed as done.</li>
        <li>
          It finds the code behind it on GitHub. For a GitHub issue, that’s the commit that closed it. For a Linear issue, it’s the pull requests linked to the issue, so connect GitHub too.
        </li>
        <li>
          If your repo publishes releases, it waits for the first stable release that contains the fix. Prereleases don’t count. If it doesn’t, it waits for the first successful production deploy that contains it.
        </li>
        <li>
          If GitHub can’t tell, it asks you. A card in the <strong>Inbox</strong> says the issue is done and asks “Is it live yet?”, with <strong>It’s live</strong> and <strong>Not yet, ask me tomorrow</strong>. Jira, GitLab, Asana and ClickUp only say when an issue is done, so with those it asks you when the issue is done.
        </li>
      </ol>
      <p>
        Then it drafts one short reply per thread, mentions the people who reported it there, and adds the release link. Say three members of a made-up app called Driftnote reported a PDF export crash, in #help, in #bugs and in a forum post. Each thread gets its own reply,
        roughly like this:
      </p>
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs leading-5 text-fg-2">{exampleReply}</pre>
      <p>
        Each reply waits in the Inbox with <strong>Post reply</strong>, <strong>Edit</strong> and <strong>Skip</strong>. Once you trust them, turn on <strong>Post them without asking me</strong> under <strong>“It shipped” replies</strong> in Settings.
      </p>
      <p>
        It never pings @everyone, @here or roles. It doesn’t mention people who left the server, or anyone who ran <code>/cm-optout</code>. If you shipped something the bot can’t see, run <code>/cm-shipped</code> with the item number and the replies are drafted the
        same way.
      </p>
      <p>It works the same in Slack threads and Telegram groups.</p>

      <h2>Which way should you pick?</h2>
      <p>
        My honest take: if you ship once a month and get a handful of bug reports, do it by hand. A few minutes per release is fine, and a personal reply from the team means more than a bot’s.
      </p>
      <p>
        Add a changelog channel either way. Use a bot once reports come from all over the server, or the same bug comes in from several people, because that’s when you start missing them.
      </p>

      <h2>What does Folktender cost?</h2>
      <p>
        Team is {team.price} a month for one community, after a 7-day free trial. <Link href="/pricing">See pricing</Link> for what each plan includes, or read <Link href="/">how Folktender works</Link>.
      </p>
    </LegalPage>
  );
}

import type { Metadata } from 'next';
import Link from 'next/link';
import { tiers } from '@/components/landing/pricing';
import { LegalPage } from '@/components/legal-page';
import { site } from '@/lib/site';
import { guides } from '../guides';

const guide = guides.find((g) => g.slug === 'discord-bug-reports-to-github-issues')!;
const [team] = tiers;

export const metadata: Metadata = {
  title: guide.title,
  description: 'Copy them from a forum channel, connect Discord to GitHub with Zapier or Make, write a small bot, or add a bot that files issues for you. What each way costs you.',
  alternates: { canonical: `/guides/${guide.slug}` },
  openGraph: { type: 'article', title: guide.title, url: `/guides/${guide.slug}` },
};

const article = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: guide.title,
  datePublished: '2026-12-07',
  dateModified: '2026-12-07',
  author: { '@type': 'Person', name: 'Aditya Umale', jobTitle: 'Founder' },
  publisher: { '@id': `${site.url}/#organization` },
  mainEntityOfPage: `${site.url}/guides/${guide.slug}`,
};

/** Shown as a code block: roughly what a filed issue looks like, for a made-up product. */
const exampleIssue = `Export to PDF crashes after update   [bug]

What happened
Exporting a note to PDF closes the app.

Expected
A PDF file is saved.

Steps to reproduce
1. Open any note
2. Click Export, then PDF

Not provided yet
App version, operating system

Reported by 1 person in the community:
> export to PDF crashes since the update
Priya · 2026-12-03 14:10 UTC · Discord

Filed by Folktender from Discord`;

/** `/guides/discord-bug-reports-to-github-issues`: a plain how-to, answer first. */
export default function DiscordBugReportsToGitHubPage() {
  return (
    <LegalPage title={guide.title} updated={guide.updated}>
      {/* `<` is escaped so no text in the data can close the script tag. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(article).replace(/</g, '\\u003c') }} />
      <p className="text-fg-3">By Aditya Umale, founder of Folktender</p>
      <p>
        To turn Discord bug reports into GitHub issues, copy them over by hand from a forum channel, connect Discord to GitHub with a no-code tool like Zapier, write a small bot, or add a bot that reads your channels and files issues for you.
        Pick by volume: a few reports a week is fine by hand.
      </p>
      <p>
        The GitHub side is the easy part. The hard part is that most reports never reach a bug channel. Someone mentions a crash in #general, halfway through another conversation, and it scrolls away.
      </p>

      <h2>What should a GitHub issue from a Discord report include?</h2>
      <p>A developer should be able to fix the bug without going back to Discord to ask. A good issue has:</p>
      <ul>
        <li>What happened, in the reporter’s words</li>
        <li>What they expected instead</li>
        <li>Steps to reproduce</li>
        <li>The exact error message, if there is one</li>
        <li>The version, device or browser</li>
        <li>A link back to the Discord message, and who reported it</li>
      </ul>
      <p>Most reports arrive with only the first item. Someone has to ask for the rest, ideally while the reporter is still online.</p>

      <h2>How do you copy bug reports by hand without losing them?</h2>
      <ol className="ml-5 flex list-decimal flex-col gap-2">
        <li>Make a Forum channel called #bug-reports. Each report becomes its own post, so it can’t scroll away.</li>
        <li>Add tags such as New, Filed and Fixed, and require one on every post.</li>
        <li>Use the post guidelines to ask for steps, the error and the version.</li>
        <li>Once a day, someone on your team copies each New post into a GitHub issue, pastes the issue link in the post and changes the tag to Filed.</li>
        <li>When the fix ships, reply in the post and change the tag to Fixed.</li>
      </ol>
      <p>This costs nothing and works for a small server. It breaks when reports land outside the forum channel, or when the person doing the copying is away for a week.</p>

      <h2>Can Zapier or Make create GitHub issues from Discord messages?</h2>
      <p>
        Yes. Both have a Discord trigger for new messages in a channel and a GitHub action that creates an issue. You map the message text to the issue body. Setup takes a few minutes.
      </p>
      <p>
        The catch is that every message in that channel becomes an issue, so “same here” replies do too unless you add filters. Nothing checks whether the bug already has an issue. And nobody tells the reporter when it’s fixed unless you build a second automation for that.
        Both tools charge by how many runs you use, so check their pricing against how busy your channel is.
      </p>

      <h2>Should you write your own Discord bot for this?</h2>
      <p>
        If you’re a developer, a bot with a /bug slash command is a weekend project. The command opens a short form, and the bot calls the GitHub API to create the issue. GitHub has plenty of open source examples to start from.
      </p>
      <p>
        You own it from then on: the hosting, the GitHub token, and the fixes when Discord’s API changes. A slash command also only catches people who know to use it.
      </p>

      <h2>How does Folktender file Discord bug reports to GitHub?</h2>
      <p>
        Folktender is a bot for Discord, Slack and Telegram. It answers questions from your docs, and it spots bug reports in normal chat and files them as issues. Here’s the setup for GitHub:
      </p>
      <ol className="ml-5 flex list-decimal flex-col gap-2">
        <li>
          Add the bot to your Discord server and choose its channels. <strong>Read</strong> means it reads questions, bug reports and requests in that channel. <strong>Answer</strong> means it may reply there.
        </li>
        <li>
          In <strong>Settings</strong>, under <strong>Issue tracker</strong>, click <strong>Connect a tracker</strong> and pick GitHub. Then choose the <strong>Repository for new issues</strong>.
        </li>
        <li>
          Choose who approves. With <strong>File new bug reports and requests automatically</strong> on, the bot files each new report itself and tells your team what it filed. Turn it off and each report waits for your OK in the <strong>Inbox</strong>.
        </li>
      </ol>
      <p>
        From then on, when someone posts a bug, the bot gives them a one-line reply and files an issue labeled <code>bug</code>, or <code>feature</code> for requests. The issue has sections for what happened, what was expected, steps to reproduce, the error and the
        environment, plus what the reporter hasn’t said yet. Below that it quotes each reporter and links to their message.
      </p>
      <p>If an open issue already covers the problem, the report is added to that issue instead of opening a new one.</p>
      <p>Say a member of a made-up app called Driftnote writes “export to PDF crashes since the update” in #general. The issue in your repo looks roughly like this:</p>
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs leading-5 text-fg-2">{exampleIssue}</pre>

      <h2>How do reporters hear that their bug is fixed?</h2>
      <p>
        With GitHub connected, the bot waits until the fix is live. A merge isn’t enough: it waits for a production deploy or a release on GitHub. If GitHub can’t tell, it asks you. Then it drafts an “It shipped” reply in each reporter’s thread.
      </p>
      <p>
        Those replies wait for your OK in the Inbox. If you trust them, turn on posting without asking under <strong>“It shipped” replies</strong> in Settings. More on this in <Link href="/guides/tell-discord-members-when-bug-is-fixed">how to tell Discord members when their bug is fixed</Link>.
      </p>

      <h2>Which way should you pick?</h2>
      <p>My honest take: if you get a few bug reports a week and they already land in one channel, use a forum channel and copy them by hand. You don’t need a bot yet.</p>
      <p>
        Use Zapier or Make when reports already arrive in a fixed shape, like a form, and you only need them moved. Write your own bot if you want full control and have time to keep it running. Use Folktender when reports show up all over the server, the same questions come
        in every day, and you want reporters told when the fix ships.
      </p>
      <p>Folktender can also file to Linear, Jira, GitLab, Asana or ClickUp, and works the same way in Slack and Telegram.</p>
      <p>
        Comparing bots for answering questions too? Here’s our side-by-side list of <Link href="/guides/best-discord-bots-answer-questions-from-docs">Discord bots that answer questions from your docs</Link>.
      </p>

      <h2>What does Folktender cost?</h2>
      <p>
        Team is {team.price} a month for one community, after a 7-day free trial. <Link href="/pricing">See pricing</Link> for what each plan includes, or read <Link href="/">how Folktender works</Link>.
      </p>
    </LegalPage>
  );
}

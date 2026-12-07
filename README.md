<p align="center">
  <img src="web/public/brand/mascot.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Folktender</h1>

<p align="center">
  The 24/7 community manager that's always there for your members.<br>
  It answers their questions, tracks every problem they raise, and tells them when it's resolved.
</p>

<p align="center">
  <a href="https://folktender.com">Website</a> ·
  <a href="docs/self-hosting.md">Self-hosting</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="https://discord.gg/hz9mcy5dS">Discord</a> ·
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="https://discord.gg/hz9mcy5dS"><img src="https://img.shields.io/badge/Discord-join%20the%20community-5865F2?logo=discord&logoColor=white" alt="Join the Folktender Discord"></a>
  <a href="https://github.com/AdityaUmale/folktender/actions/workflows/ci.yml"><img src="https://github.com/AdityaUmale/folktender/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

<p align="center">
  <a href="https://folktender.com"><img src="docs/images/landing.png" alt="The Folktender landing page: the 24/7 community manager that's always there for your members" width="900"></a>
</p>

## Your team can't be online all day. Your members are.

People who took the time to report a problem deserve to hear back. Set it up in about 10 minutes, and it answers, sorts and follows up while you're away.

It works with Discord, Telegram and Slack for your community, and Linear, GitHub, Jira, GitLab, Asana or ClickUp for issues. It's built for gaming servers, creator memberships, courses and clubs too, not only software products.

## How it works

1. **You connect your docs.** Point it at your docs site or repo, then pick the channels it should watch.
2. **It answers from your docs.** It answers in the thread. When your docs don't cover the question, it asks you instead of guessing.
3. **It tracks every issue.** Every report and request becomes a card you can follow. It files the issue in your issue tracker on its own, or waits for your yes if you'd rather decide.
4. **It tells everyone it's fixed.** When the issue closes, it drafts a reply to every reporter. Approve it, and it posts in their original threads.

## Know what your community is asking. Just ask.

Ask the bot in your team chat what members asked most this week. Open the dashboard when you want the detail.

- **Approve or skip each card.** Grouped reports and the questions it wasn't sure about wait here as cards. Turn on rules and routine ones stop asking.
- **Check what it said.** Read every automated answer and fix the ones that missed.
- **Teach it once.** What you fix becomes a fact it uses next time. Add what the team knows but never wrote down, and see which docs it reads.
- **Follow every report to "shipped".** Each report keeps its full story, from the first message in your community to the reply that told everyone it was fixed. Status follows your issue tracker on its own.
- **Know what your community asks about most.** Overview groups the same questions into topics and ranks issues by how many people reported them.

<p align="center">
  <img src="docs/images/dashboard-inbox.png" alt="The Folktender dashboard's Inbox: a member's bug report from Telegram, ready to become an issue in Linear" width="900">
</p>

## Questions founders ask first

**Will my community feel like it's run by a robot?**
No. It talks like a friendly person on your team, and you give it your own name and picture. It replies only to questions and to messages addressed to it. When it isn't sure, it asks you instead of guessing.

**Do you use it yourselves?**
Yes. We built it for our own community. Our Discord had 3,000 members and we couldn't keep up, so it started answering their questions, filing their bug reports to GitHub, and replying to each person when the fix was released. That community now has 10,000 members.

**Does it post anything without my OK?**
It answers questions on its own, from your docs, with a link to the page it used. Once you connect an issue tracker, it files new bug reports and requests there itself, adds to the existing issue when it's the same problem, and tells your team what it filed. To OK each one first, turn off "File new bug reports and requests automatically" in Settings. "It's fixed" replies post only after you approve them. It never pings @everyone, @here or roles.

**What happens when it doesn't know the answer?**
It doesn't guess. The question lands in your Inbox as a card, and your answer goes back to the member in their thread. Save it to Knowledge and it can answer the next one itself.

**What can it learn from?**
Your docs site, a GitHub repo, or text you paste in. It also reads PDFs members attach to their messages, up to 20 pages, and the corrections you make in the dashboard.

**Will it flood my channels?**
No. It replies to questions and to messages addressed to it, and gives each report a one-line reply. It stays quiet in read-only channels, and limits how often it replies to any one member.

## Cloud or self-hosting

**[Folktender Cloud](https://folktender.com)** is the easiest way to use it. We run it, keep it up to date and pay for the AI. Paid plans fund the project's development.

**Self-hosting** is free. The code in this repository is the same code that runs Folktender Cloud. You bring your own server and API keys. For more information, see the [self-hosting guide](docs/self-hosting.md).

## Documentation

- [Self-hosting](docs/self-hosting.md): run it on your own server.
- [Development](docs/development.md): set it up locally, the tech stack, the code layout and the rules every change keeps.
- [Discord setup](docs/discord-setup.md), and the [manual test](docs/manual-test.md) for Discord, Telegram and Slack.
- [All docs](docs/README.md), including the design notes behind each feature.

## Contributing

Contributions are welcome, and you don't need to sign anything. Small, focused fixes are the most likely to be merged. For a new feature, open an issue first so that we can agree on it before you build it.

- Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before you open a pull request.
- Ask questions and talk about ideas on [Discord](https://discord.gg/hz9mcy5dS).
- Build from source with the [development guide](docs/development.md).
- Follow the [code of conduct](CODE_OF_CONDUCT.md).
- To report a security problem, don't open an issue. Follow [`SECURITY.md`](SECURITY.md) instead.

## License

The source code is licensed under the [GNU Affero General Public License v3.0](LICENSE). You can use, change and self-host it freely. If you run a changed version as a service for other people, the AGPL requires you to publish your changes under the same license.

Code adapted from other projects keeps its original license. For a list, see [`web/THIRD_PARTY_NOTICES.md`](web/THIRD_PARTY_NOTICES.md).

## Trademarks and forks

The license covers the source code only. It doesn't grant rights to the **Folktender** name, logo or mascot. If you fork Folktender or run it for other people, use your own name and logo, and don't suggest that your copy is official. For details, see [`TRADEMARK.md`](TRADEMARK.md).

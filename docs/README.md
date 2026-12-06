# Folktender docs

## Run it

- [Self-hosting](self-hosting.md): run Folktender on your own Linux server, with backups and an encrypted data volume.
- [Discord setup](discord-setup.md): create the Discord app and bot.
- [Slack app manifest](../deploy/slack-manifest.yml): create the Slack app.

## Work on it

- [Development](development.md): local setup, the demo dashboard, the tech stack, the code layout and the rules every change keeps.
- [Manual test](manual-test.md): checks to run by hand on Discord, Telegram and Slack before a release.
- [Composio capabilities](composio-capabilities.md): the tracker tools each provider uses, and how to add a tracker.
- [Contributing](../CONTRIBUTING.md): how to send a change, tests, and the eval suite.

## Design notes

These notes explain why features work the way they do. Each was written before the feature was built, so some details have changed since; the code is the final word.

- [Community types and areas](communities-plan.md): games, courses, creators, web3 projects and clubs, and knowledge that stays inside a group of channels.
- [Platforms](platforms-plan.md): how Telegram and Slack were added next to Discord.
- [Billing](billing-plan.md): plans, trials and limits on Folktender Cloud. Self-hosted copies leave billing off.
- [Product analytics](posthog-analytics-plan.md): which events are tracked, and why they never carry what people wrote. Off unless you set a PostHog key.

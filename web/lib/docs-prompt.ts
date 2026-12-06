import type { CommunityType } from './types';

/**
 * The prompt a founder gives an AI to write the docs the bot answers from, one per kind of
 * community. Its output is pasted into "Paste text". The bot splits docs on headings, so each
 * prompt asks for one topic per "##" section. Software and games are written from the code by a
 * coding agent; the rest from what the founder already has (a sales page, a syllabus, welcome
 * emails, rules) by an AI assistant, since there's no code to read.
 */
export interface DocsPrompt {
  /** Step 1 of "No docs yet?": who to give the prompt to, and what to give them. */
  give: string;
  /** What the "Your docs" box suggests pasting. */
  placeholder: string;
  prompt: string;
}

/** The rules every prompt ends with; `who` is who the docs are for ("players"). */
function rules(who: string, extra: string[] = []): string {
  return [
    'Rules:',
    `- Write for ${who}, not for the team behind it. No internal names, processes or plans.`,
    '- Only state what the material supports. Never guess. If something is unclear, leave it out.',
    '- Use exact names, prices, dates, times (with their time zone), limits and error messages.',
    '- One topic per "##" section with a clear heading. Each section must make sense on its own.',
    `- Include the public links ${who} need exactly as they are. Never include passwords, private or internal links, anyone's personal contact details or data about ${who}.`,
    ...extra.map((r) => `- ${r}`),
    '- Output only the Markdown document.',
  ].join('\n');
}

const SOFTWARE = `You have access to this product's codebase. Write the documentation that a support bot will use to answer users' questions in our community.

First read the code, README, config, pricing and plan logic, error messages, CLI or API definitions and any existing docs. Then write ONE Markdown document with these sections, skipping any that don't apply:

# <Product name>
## Overview: what the product does and who it's for
## Download and install: where to get each app (website, App Store, Google Play, package managers), with their public links
## Getting started: sign-up, install and first steps, as numbered steps
## One section per major feature: what it does, how to use it, its settings and their defaults
## Pricing and plans: each plan, its limits and what it includes
## Integrations: what it connects to and how to set each one up
## API or CLI reference: endpoints or commands, parameters and short examples
## Limits and quotas
## Troubleshooting: common errors with their exact messages, causes and fixes
## Account, billing and data: changing plans, cancelling, exporting and deleting data
## Support and feedback: where to report bugs, request features and get help from the team
## FAQ: 15 to 30 questions users actually ask, each answered in 1 to 3 sentences

${rules('users of the product', ['No file names, class names or architecture. Use the names shown in the UI and real default values.', 'Never include secrets, API keys, customer data or employee names.'])}`;

const GAME = `Write the documentation that a support bot will use to answer players' questions in our game's community.

First read everything you were given: the game's code and config if you have them, the store pages, patch notes, the wiki or guides, and any existing FAQ. Then write ONE Markdown document with these sections, skipping any that don't apply:

# <Game name>
## Overview: what the game is, its genre and who makes it
## Platforms and where to get it: each store with its public link, price and editions
## System requirements: minimum and recommended, per platform
## Getting started: install, account, first steps and the tutorial
## Controls and settings: default controls per platform, and the main settings with their defaults
## One section per game mode or major feature: what it is and how it works
## Multiplayer and servers: regions, crossplay, inviting friends, and where to check server status
## Updates and patch notes: how updates arrive, the current version and where patch notes are posted
## Known issues and fixes: crashes and errors with their exact messages, and the workarounds
## Purchases and accounts: DLC, in-game currency, refunds, linking accounts and moving saves or progress
## Reporting bugs and suggestions: where to report, and what to include (platform, version, steps)
## Community rules
## FAQ: 15 to 30 questions players actually ask, each answered in 1 to 3 sentences

${rules('players', ['No file names, class names or engine internals. Use the names shown in the game.', 'Never announce unreleased content, dates or features that the material doesn\'t state as public.'])}`;

const COURSE = `Write the documentation that a support bot will use to answer students' questions in our course community.

First read everything you were given: the sales page, syllabus, welcome emails, schedule, terms, and any existing FAQ or student handbook. Then write ONE Markdown document with these sections, skipping any that don't apply:

# <Program name>
## Overview: what the program teaches, who it's for and who teaches it
## Joining and access: how to enrol, where to log in, and what to do when access doesn't work
## Schedule: cohort dates, live sessions and office hours, with their time zone
## Replays and materials: where recordings, slides and resources are, and how long access lasts
## One section per module or week: what it covers and what students hand in
## Assignments, feedback and certificates: deadlines, extensions, how work is reviewed, and how certificates are issued
## Tools and setup: software, accounts or equipment students need
## Pricing, payment plans and refunds
## Community rules: which channel is for what, and etiquette
## Getting help: who to ask for what (the team, coaches, peers), and how fast to expect an answer
## FAQ: 15 to 30 questions students actually ask, each answered in 1 to 3 sentences

${rules('students', ['Never promise results, grades or outcomes that the material doesn\'t promise.'])}`;

const CREATOR = `Write the documentation that a support bot will use to answer members' questions in my community.

First read everything you were given: my membership page and tiers, welcome messages, posting or streaming schedule, terms, and any existing FAQ. Then write ONE Markdown document with these sections, skipping any that don't apply:

# <Community or membership name>
## Overview: who I am, what the community is about and what members get
## Tiers and perks: each tier, its price and exactly what it includes
## Joining and access: how to join, how to get member roles in Discord, Telegram or Slack, and what to do when they're missing
## Schedule: streams, posts, drops and live sessions, with their time zone
## Where to find things: archives, replays, downloads and pinned resources
## Events and giveaways: how they work, who can enter and the rules
## Billing: changing tier, cancelling, refunds and failed payments
## Requests and feedback: how to suggest content or report a problem
## Community rules
## FAQ: 15 to 30 questions members actually ask, each answered in 1 to 3 sentences

${rules('members', ['Never promise content, dates or perks that the material doesn\'t state.'])}`;

const WEB3 = `Write the documentation that a support bot will use to answer users' questions in our project's community.

First read everything you were given: the official docs, website, whitepaper, audits, official announcements and any existing FAQ, and the code if you have it. Then write ONE Markdown document with these sections, skipping any that don't apply:

# <Project name>
## Overview: what the project does and who it's for
## Official links: website, app, docs, socials, and contract addresses with their block explorer pages, taken only from official sources
## Getting started: supported wallets and networks, connecting, and a first transaction as numbered steps
## One section per feature or product: what it does and how to use it
## Fees and limits
## Security: the team never messages first and never asks for a seed phrase, private key or payment; how to check a link is official; how to report a scam
## Troubleshooting: failed or stuck transactions, the wrong network, and errors with their exact messages
## Token and governance: only what official docs state; how voting works if there is any
## Support and bug reports: where to get help, and the bug bounty if there is one
## FAQ: 15 to 30 questions users actually ask, each answered in 1 to 3 sentences

${rules('users', ['Copy contract addresses and links character for character from official sources. Leave out any you can\'t confirm.', 'No price predictions, returns or investment advice, and nothing about where to buy that the official docs don\'t say.'])}`;

const CLUB = `Write the documentation that a support bot will use to answer members' questions in our club's community.

First read everything you were given: the website, membership terms, code of conduct, event calendar, welcome emails and any existing FAQ. Then write ONE Markdown document with these sections, skipping any that don't apply:

# <Club or organization name>
## Overview: what the club is, its mission and who it's for
## Membership: how to join, dues, renewing and leaving
## Events: regular events, where to find dates, how to sign up, and locations or how online links are shared
## Code of conduct and rules
## Who runs it: the organizer roles and how to reach them through official channels
## Resources: shared docs, directories, job boards and member benefits
## Getting involved: volunteering, proposing events or talks, and joining a committee
## Requests and feedback: how to suggest something or raise a problem with the organizers
## FAQ: 15 to 30 questions members actually ask, each answered in 1 to 3 sentences

${rules('members')}`;

const PROMPTS: Record<CommunityType, DocsPrompt> = {
  software: {
    give: 'Copy this prompt and give it to an AI coding agent (Claude Code, Cursor, Codex…) opened in your product’s code.',
    placeholder: 'Paste your docs here: what the product does, pricing, download links, how-tos, FAQ.',
    prompt: SOFTWARE,
  },
  game: {
    give: 'Copy this prompt and give it to an AI coding agent opened in your game’s code, or to an AI assistant (Claude, ChatGPT…) with your store page, patch notes and wiki attached.',
    placeholder: 'Paste your docs here: platforms and store links, controls, known issues and fixes, patch notes, FAQ.',
    prompt: GAME,
  },
  course: {
    give: 'Copy this prompt and give it to an AI assistant (Claude, ChatGPT…) with your sales page, syllabus, schedule and welcome emails attached or pasted in.',
    placeholder: 'Paste your docs here: schedule and time zone, where replays are, how access works, refunds, FAQ.',
    prompt: COURSE,
  },
  creator: {
    give: 'Copy this prompt and give it to an AI assistant (Claude, ChatGPT…) with your membership page, tiers, schedule and welcome messages attached or pasted in.',
    placeholder: 'Paste your docs here: tiers and perks, schedule, how to get member roles, billing, FAQ.',
    prompt: CREATOR,
  },
  web3: {
    give: 'Copy this prompt and give it to an AI assistant (Claude, ChatGPT…) with your official docs, website and announcements attached, or to an AI coding agent opened in your code.',
    placeholder: 'Paste your docs here: official links and contract addresses, supported wallets and networks, fees, security, FAQ.',
    prompt: WEB3,
  },
  club: {
    give: 'Copy this prompt and give it to an AI assistant (Claude, ChatGPT…) with your website, membership terms, code of conduct and event calendar attached or pasted in.',
    placeholder: 'Paste your docs here: how to join, dues, events, code of conduct, who to contact, FAQ.',
    prompt: CLUB,
  },
};

/** The prompt for a kind of community; software when it isn't set. */
export function docsPrompt(type: CommunityType | undefined): DocsPrompt {
  return PROMPTS[type ?? 'software'];
}

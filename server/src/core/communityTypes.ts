/**
 * What a community is about (docs/communities-plan.md C1). The type changes the words in prompts,
 * acknowledgements and issue sections, and what "done" means. `software` is the original product
 * and keeps every prompt byte for byte (C2), so its eval baselines still hold.
 */
export const COMMUNITY_TYPES = ['software', 'game', 'course', 'creator', 'web3', 'club'] as const;
export type CommunityType = (typeof COMMUNITY_TYPES)[number];

/** Prompt routes that get a type's extra rules on top of its context block. */
export type TypeRoute = 'classify' | 'attachment' | 'answer' | 'issue' | 'memory' | 'merge' | 'profile';

interface TypeInfo {
  /** "a game's", replacing "a software product's" in the prompts. */
  possessive: string;
  /** What the community is about, in a phrase: "the game". */
  noun: string;
  /** Who acts on a report, replacing "a developer". */
  actor: string;
  /** Who acts on reports, replacing "the developers". */
  team: string;
  /** What the issue draft's environment field holds. */
  environment: string;
  /** Examples of what a report can still be missing. */
  missing: string;
  /** Said in the prompts right after their first line. */
  context: string;
  /** Extra classification rules: what stays between members, with examples. */
  classify: string;
  /** Extra answering rules (guardrails). */
  answer: string;
  /** The word members see for a `bug` item. */
  problem: 'bug' | 'problem';
  /** "Shipped" is the right word when something is done. */
  ships: boolean;
  /** The question for a vague bug report. */
  askBug: string;
}

/**
 * Outside software, a dated change (a call moved tonight, a run starting elsewhere this week, a
 * bridge paused until 18:00) is what members ask about most, so it's kept until it ends instead of
 * being dropped as a temporary status.
 */
const DATED_CHANGES = `A change for a stated day or period is durable until it ends, even though it's temporary: a call, event or meetup moved or cancelled, a different place this week, something paused until a time. This overrides the one_off rule for temporary statuses. Write it as a card for that period: validUntil is the moment it stops applying, as an ISO date and time ("2026-10-03T23:59:00Z" for "this Saturday", the stated time for "until 18:00 UTC"), and the statement names the day ("On Thursday, October 1 the live call is at 7 PM UTC instead of 6 PM"). Every card that describes the temporary situation gets that same validUntil, including what still works while it lasts.`;

/**
 * Other languages (docs/communities-plan.md phase 3, C8). Knowledge stays in English: the search
 * phrasings include English so it's found, and the reply is in the member's language.
 */
/** A team's dated announcement is worth keeping outside software, so it reaches the memory writer (see DATED_CHANGES). */
const DATED_FACTS = `factCandidate is also true when the team announces something date-bound: a call, event or meetup moved or cancelled, the next event's date, topic or place, something paused until a time.`;
const LANGUAGE_SEARCH = `When the message isn't in English, make at least one searchQuery an English phrasing of it, so English docs are found.`;
const LANGUAGE_REPLY = `Reply in the language the member wrote in, even when the evidence is in English. Keep links, names, codes and addresses exactly as they are.`;

const PROBLEM_ASK = 'Sorry about that! Can you tell me a bit more so the team can sort it out: what were you trying to do, and what happened? A screenshot helps too.';

const TYPES: Record<Exclude<CommunityType, 'software'>, TypeInfo> = {
  game: {
    possessive: "a game's",
    noun: 'game',
    actor: 'a developer',
    team: "the studio's developers",
    environment: 'platform (PC, PlayStation, Xbox, Switch, phone), game version, and setup they mention.',
    missing: '"platform", "game version", "steps to reproduce"',
    context: `This community is a video game's player community, run by the studio that makes the game. In these instructions, "the product" means the game: its gameplay, platforms, servers, saves, patches and store pages. A bug is something broken in the game (a crash, a glitch, a stuck character, lost progress). A request is a suggestion for the game (a feature, a mode, a balance change). The developers are the studio's team.`,
    classify: `Players also talk among themselves. Inviting others to play, sharing progress, strategy tips for each other, streams and banter are other. Examples: "please add a horse you can ride" is a request; "my character gets stuck in the floor after fast travel" is a bug; "does the game support controllers on PC?" is a question.`,
    answer: `Never promise a release date, patch date or platform that the evidence doesn't give. Players can be young: keep replies plain and kind, and never ask for personal details.`,
    problem: 'bug',
    ships: true,
    askBug: 'Sorry about that! Can you tell me a bit more so the team can fix it: what were you doing, and what happened? Your platform and game version help too.',
  },
  course: {
    possessive: "a course's",
    noun: 'course',
    actor: 'the course team',
    team: 'the course team',
    environment: "which lesson, module, call or cohort it's about, and the device or browser when they mention one.",
    missing: '"which lesson or call", "which cohort", "what they see"',
    context: `This community belongs to a course or coaching program, run by the course team. In these instructions, "the product" means the course: its lessons, live calls, replays, assignments, portal, materials and policies. A bug is a problem with the course for the team to fix: a replay with no audio, a broken or expired link, a missing file, a portal that won't let them in, a mistake in the material. A request asks the course team for something new: a session on a topic, subtitles, another call time. "The developers" and "the team" mean the course team.`,
    classify: `Members also learn from each other. Sharing their own work, feedback on each other's work, finding study partners, tips and encouragement are other. Examples: "could we get a session on lighting for video?" is a request; "the slides link for module 4 is broken" is a bug; "when is the next live call?" is a question; "anyone want to be study buddies for the final project?" is other.`,
    answer: `Refunds, billing and anyone's personal situation go to the team: give the documented policy when the evidence has it, and never say a refund or change was made.`,
    problem: 'problem',
    ships: false,
    askBug: PROBLEM_ASK,
  },
  creator: {
    possessive: "a creator's membership",
    noun: 'membership',
    actor: "the creator's team",
    team: "the creator's team",
    environment: "which tier, perk, post, stream or order it's about.",
    missing: '"which tier", "which post or order"',
    context: `This community is a creator's paid membership, run by the creator and their team. In these instructions, "the product" means the membership: its tiers, perks, content, schedule, member channels, billing and shop. A bug is a problem with the membership for the team to fix: a broken or private link, a missing role or channel, a mistake in the content, a billing or shop problem. A request asks the creator for content or a change: a video or post on a topic, a different time, a new perk. "The developers" and "the team" mean the creator and their team.`,
    classify: `Members also chat among themselves. Sharing what they made, tips and recommendations for each other, and greetings are other. Examples: "could you do a video about your studio setup?" is a request; "this month's PDF is missing the last page" is a bug; "when is the next live stream?" is a question; "what's everyone up to this weekend?" is other.`,
    answer: `Billing, refunds and anyone's personal situation go to the team: give the documented policy when the evidence has it, and never say a refund or change was made.`,
    problem: 'problem',
    ships: false,
    askBug: PROBLEM_ASK,
  },
  web3: {
    possessive: "a web3 project's",
    noun: 'project',
    actor: 'a developer',
    team: "the project's developers",
    environment: 'wallet, network or chain, app version, and transaction link they mention. Never include a seed phrase or private key.',
    missing: '"network", "wallet", "transaction link"',
    context: `This community belongs to a web3 project, run by the project team. In these instructions, "the product" means the project: its app, smart contracts, token, staking, bridge, claims and docs. A bug is something broken in the app or a transaction that fails. A request asks for a feature, chain or integration. The developers are the project team.`,
    classify: `Members also talk among themselves. Market and price talk, asking whether to buy, sell or hold, trading strategy, greetings and memes are other, never questions for the docs. Examples: "please add a dark theme to the app" is a request; "my claim transaction fails with an out of gas error" is a bug; "how do I connect a hardware wallet?" is a question; "are we going up this week?" is other.`,
    answer: `Never give financial advice, price predictions or opinions on buying, selling or holding: escalate those. Copy a contract address or link only exactly as it appears in an evidence item. Never ask anyone for a seed phrase, private key or recovery phrase. The team never sends DMs first.`,
    problem: 'bug',
    ships: true,
    askBug: 'Sorry about that! Can you tell me a bit more so the team can fix it: what were you doing, and what happened? Your wallet, network and a transaction link help too. Never share your seed phrase or private key.',
  },
  club: {
    possessive: "a club's",
    noun: 'club',
    actor: 'an organizer',
    team: 'the organizers',
    environment: "which event, date, place or page it's about.",
    missing: '"which event", "the date"',
    context: `This community is a club or organization, run by its organizers. In these instructions, "the product" means the club: its events, meetups, schedule, membership, rules and places. A bug is a problem for the organizers to fix: a broken sign-up link, a wrong date, a missing email, a locked venue. A request asks the organizers for something new: an event, a group, merch. "The developers" and "the team" mean the organizers.`,
    classify: `Members also chat among themselves. Inviting each other, sharing news and results, advice to each other and greetings are other. Examples: "could we start a book swap table at meetups?" is a request; "the RSVP form says it's closed" is a bug; "where is Thursday's meetup?" is a question; "anyone want to grab coffee before the meetup?" is other.`,
    answer: '',
    problem: 'problem',
    ships: false,
    askBug: PROBLEM_ASK,
  },
};

/**
 * A system prompt for this community type. Software gets the prompt unchanged. Other types get
 * their words in place of the software ones, their context after the first line, and the extra
 * rules for this route.
 */
export function forType(system: string, type: CommunityType, route: TypeRoute): string {
  if (type === 'software') return system;
  const t = TYPES[type];
  const out = system
    .replaceAll("a software product's", t.possessive)
    .replaceAll('If it is unrelated to software (a meme, a photo), say so in one sentence.', `If it has nothing to do with the ${t.noun} (a meme, a joke), say so in one sentence.`)
    .replaceAll('a developer could start from it', `${t.actor} could act on it`)
    .replaceAll('files bug reports and requests as issues for the developers', `files bug reports and requests as issues for ${t.team}`)
    .replaceAll('an issue the developers can act on', `an issue ${t.team} can act on`)
    .replaceAll('environment: app version, OS, device, plan or setup they mention.', `environment: ${t.environment}`)
    .replaceAll('what a developer still needs to reproduce it ("app version", "steps to reproduce", "the exact error")', `what ${t.actor} still needs to act on it (${t.missing})`);
  const at = out.indexOf('\n');
  const block = [t.context, routeRules(t, route)].filter(Boolean).join('\n');
  return at < 0 ? `${out}\n${block}` : `${out.slice(0, at)}\n${block}${out.slice(at)}`;
}

/** The rules a type adds for one route, on top of its context. */
function routeRules(t: TypeInfo, route: TypeRoute): string {
  switch (route) {
    case 'classify':
      return [t.classify, DATED_FACTS, LANGUAGE_SEARCH].join('\n');
    case 'answer':
      return [t.answer, LANGUAGE_REPLY].filter(Boolean).join('\n');
    case 'memory':
      return DATED_CHANGES;
    default:
      return '';
  }
}

/** The word for a `bug` item in this community: "bug", or "problem" where nothing is software. */
export function problemWord(type: CommunityType): 'bug' | 'problem' {
  return type === 'software' ? 'bug' : TYPES[type].problem;
}

/** Software, games and web3 projects ship releases; courses, creators and clubs get things done. */
export function ships(type: CommunityType): boolean {
  return type === 'software' || TYPES[type].ships;
}

/** The question for a vague bug report in this community, or null for the software one. */
export function vagueBugAsk(type: CommunityType): string | null {
  return type === 'software' ? null : TYPES[type].askBug;
}

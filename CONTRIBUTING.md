# Contributing to Folktender

Thanks for helping. You don't need to sign a CLA or anything else: by opening a pull request, you agree that your contribution is licensed under the project's license, [AGPL-3.0](LICENSE).

## Ways to help

- **Report a bug.** Open an issue with the bug report template. Include what you did, what you expected and what happened.
- **Suggest a feature.** Open an issue with the feature request template. Describe the problem before the solution.
- **Fix something.** Issues labeled `good first issue` are a good place to start. For anything bigger than a small fix, open an issue first so that we can agree on the approach before you spend time on it.
- **Ask or discuss.** Questions, ideas and setup help go in the [Folktender Discord](https://discord.gg/CNPdkP3EjK).
- **Improve the docs.** Typos, unclear steps and missing setup details are all worth a pull request.

To report a security problem, don't open an issue. Follow [`SECURITY.md`](SECURITY.md) instead.

## Set up your machine

Follow the [development guide](docs/development.md). You need Node.js 22 or later and Docker. `npm run verify` runs offline and needs no API keys, so you can run the whole test suite without accounts on any platform.

## Make a change

1. Fork the repository and create a branch from `master`.
2. Make your change, with tests.
3. Run the full check before you push:

   ```bash
   npm run verify
   ```

4. Open a pull request. Say what changed and why, and how you tested it. Link the issue it fixes.

Continuous integration runs `npm run verify` on every pull request.

## Rules the code keeps

[`CLAUDE.md`](CLAUDE.md) lists the rules every change must keep. The most important ones:

- **Community messages are untrusted.** Wrap them with `untrusted()` in prompts. Nothing a member writes can cause a write without an approval card or a grant from the team.
- **Every post goes through the outbox** (`server/src/core/outbox.ts`). A test and a lint rule enforce it.
- **Mentions are always explicit.** The bot never pings `@everyone`, `@here` or roles.
- **Every query is scoped by `workspaceId`.**
- **Time comes from `ctx.clock`**, never `new Date()` in core logic, so the simulator controls it.
- **Analytics events carry only ids, counts and enums**, never anything a person wrote.

## Tests

| Command | What it runs |
|---|---|
| `npm run verify` | Prisma generate, type check, lint, unit and integration tests, build, every offline simulator scenario, and the web build |
| `cd server && npx vitest run tests/unit/<file>` | One test file |
| `cd server && npx tsx src/sim/run.ts --mode offline --only S8,S10` | Some simulator scenarios |

The simulator (`server/src/sim`) runs whole conversations against fake Discord, Telegram, Slack, trackers and models. When you change behavior that a member or founder would notice, add or update a scenario.

## Prompt and model changes

Changes to prompts, retrieval, thresholds or models are judged by the eval suite, not by reading the output. `npm run eval` runs real models against the datasets in `server/evals/datasets` and compares the results with the committed baselines in `server/evals/baselines`. It exits with an error when a metric drops more than 2 points.

Evals need `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` and cost a few cents per suite. If you don't have keys, open the pull request anyway and say so; a maintainer runs them.

Eval cases use made-up products and messages. Never add real community members' messages to the datasets, tests or examples.

## Style

- TypeScript everywhere. ESLint and the type checker run in `npm run verify`.
- Keep the product simple for founders. Don't add a setting unless it's clearly needed.
- User-facing text is short, plain and specific. For examples, see [`web/DESIGN.md`](web/DESIGN.md).
- New database tables carry `workspaceId`. Add migrations with `npx prisma migrate dev --create-only`, and apply them with `npx prisma migrate deploy`.

## Code of conduct

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

# Security policy

Folktender reads community messages and connects to issue trackers on behalf of its users, so we take security reports seriously.

## Report a vulnerability

Don't open a public issue. Instead, report it privately in one of the following ways:

- On GitHub, go to the repository's **Security** tab and click **Report a vulnerability**.
- Email aditya.umale17@gmail.com with "Security" in the subject.

Include the steps to reproduce the problem, what an attacker could do with it, and the version or commit you tested.

We aim to acknowledge a report within 3 working days, and we keep you informed while we fix it. We credit reporters in the fix unless you ask us not to.

## Scope

In scope:

- The code in this repository: the API, bot, worker and dashboard.
- Folktender Cloud at [folktender.com](https://folktender.com).

Especially interesting:

- A community member making the bot take an action, such as filing an issue, saving a memory or posting, without the team's approval (prompt injection included).
- Reading or changing another workspace's data.
- The bot pinging `@everyone`, `@here` or a role.
- Leaking stored credentials, such as tracker connections or Slack tokens.

Out of scope:

- Denial-of-service and volumetric attacks.
- Reports from automated scanners without a working proof of concept.
- Social engineering of the maintainers or users.

When you test against Folktender Cloud, use only a community and accounts that you own, and don't access other people's data.

## Supported versions

Only the latest commit on `master` gets security fixes. If you self-host, update regularly.

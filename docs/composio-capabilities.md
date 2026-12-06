# Composio capabilities for the issue trackers

Checked on October 12, 2026 with `@composio/core` 0.18.1, by running `npx tsx server/scripts/composio-capabilities.ts`. To print a tool's argument schema, run `npx tsx server/scripts/composio-schemas.ts <SLUG>`.

The Linear toolkit has 48 tools and the GitHub toolkit has 897. Every action the product needs exists, so no fallback is required. The fallbacks below apply only if a call fails at runtime.

## Linear

| Need | | Tool | How we call it |
|---|---|---|---|
| Create issue | ✅ | `LINEAR_CREATE_LINEAR_ISSUE` | Through GraphQL `issueCreate`, using the passthrough below, so one code path handles all Linear calls |
| Get issue state and labels | ✅ | `LINEAR_GET_LINEAR_ISSUE` | GraphQL `issue(id)`: `state.type` (`completed` or `canceled`), labels, `completedAt` |
| List teams (destinations) | ✅ | `LINEAR_GET_ALL_LINEAR_TEAMS` | Direct |
| Add comment | ✅ | `LINEAR_CREATE_LINEAR_COMMENT` | GraphQL `commentCreate` |
| GraphQL passthrough (`customerNeedCreate`) | ✅ | `LINEAR_RUN_QUERY_OR_MUTATION` | `{ query_or_mutation, variables }` |

**Customer Requests:** `customerUpsert` followed by `customerNeedCreate`, through the passthrough. **Fallback:** if either mutation fails (for example, the workspace doesn't have Customer Requests), reporters stay listed in the issue body, which is always written.

## GitHub

| Need | | Tool | Arguments |
|---|---|---|---|
| Create issue | ✅ | `GITHUB_CREATE_AN_ISSUE` | `owner, repo, title, body` |
| Get issue | ✅ | `GITHUB_GET_AN_ISSUE` | `owner, repo, issue_number`: `state` + `state_reason` (`completed` or `not_planned`) |
| Issue timeline (closing commit) | ✅ | `GITHUB_LIST_TIMELINE_EVENTS_FOR_AN_ISSUE` | The last `closed` event carrying a `commit_id` (merge commit of the closing PR, or the closing commit) |
| List releases | ✅ | `GITHUB_LIST_RELEASES` | `per_page: 50`; drafts are ignored |
| Compare commits | ✅ | `GITHUB_COMPARE_TWO_COMMITS` | `basehead: "<sha>...<tag>"`: status `ahead` or `identical` means the tag contains the fix |
| Repo contents (docs source) | ✅ | `GITHUB_GET_REPOSITORY_CONTENT` | README, `CHANGELOG.md`, `docs/**/*.md(x)`; base64-decoded |
| Add issue comment | ✅ | `GITHUB_CREATE_AN_ISSUE_COMMENT` | `owner, repo, issue_number, body` |
| List repos (destinations) | ✅ | `GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER` | `per_page: 100` |

**Fallbacks:**
- **No closing commit:** if the issue was closed by hand without a PR, the first release published after `closedAt` counts (§ 5.6).
- **Other gaps:** `composio.tools.proxyExecute({ endpoint, method, connectedAccountId })` can call any GitHub REST endpoint with the connected account's token.

## Jira, GitLab and Asana

Checked on November 14, 2026 (`@composio/core` 0.18.1) by listing each toolkit's tools and printing the argument schemas with `scripts/composio-schemas.ts`. All three sign in with Composio's own OAuth app. Jira's sign-in asks for the site's subdomain first.

| Need | Jira | GitLab | Asana |
|---|---|---|---|
| Create | `JIRA_CREATE_ISSUE` (`project_key, summary, issue_type, description`; Markdown is converted) | `GITLAB_CREATE_PROJECT_ISSUE` (`id, title, description`) | `ASANA_CREATE_A_TASK` (`data: { name, notes, projects }`, `opt_fields`) |
| Comment | `JIRA_ADD_COMMENT` (`issue_id_or_key, comment`) | `GITLAB_CREATE_ISSUE_NOTE` (`id, issue_iid, body`) | `ASANA_CREATE_TASK_COMMENT` (`task_id, text`; plain text) |
| Read one | `JIRA_GET_ISSUE` (`fields`): `status.statusCategory.key`, `resolution`, `resolutiondate` | `GITLAB_GET_ISSUE` (`id, issue_iid`): `state`, `closed_at` | `ASANA_GET_A_TASK` (`task_gid, opt_fields`): `completed`, `completed_at` |
| Open issues | `JIRA_SEARCH_ISSUES` (`jql, fields, max_results`): Composio answers with flattened issues (`summary`, `description` as Markdown), not Jira's `fields` | `GITLAB_LIST_PROJECT_ISSUES` (`state: opened`) | `ASANA_GET_TASKS_FROM_A_PROJECT` (`completed_since: now`) |
| Destinations | `JIRA_GET_ALL_PROJECTS` | `GITLAB_GET_PROJECTS` (`membership, with_issues_enabled`) | `ASANA_GET_MULTIPLE_WORKSPACES`, then `ASANA_GET_MULTIPLE_PROJECTS` |
| Other | `JIRA_GET_SERVER_INFO` (`baseUrl`, for issue links), `JIRA_GET_PROJECT` (`expand: issueTypes`) | | |

## ClickUp

Checked on November 14, 2026. Signs in with Composio's own OAuth app. Reads use tools; the two writes go to ClickUp's API through `composio.tools.proxyExecute` (`request` in the adapter), because `CLICKUP_CREATE_TASK` has no Markdown description and `CLICKUP_CREATE_TASK_COMMENT` requires an `assignee`.

| Need | How |
|---|---|
| Create | `POST https://api.clickup.com/api/v2/list/{list_id}/task` with `{ name, markdown_content, description }` (ClickUp's reference names the Markdown field `markdown_content` and says it wins over `description`; its examples say `markdown_description`, so the plain-text `description` is sent too) |
| Comment | `POST https://api.clickup.com/api/v2/task/{task_id}/comment` with `{ comment_text, notify_all: false }` (plain text) |
| Read one | `CLICKUP_GET_TASK` (`task_id`): `status.type` (`done` or `closed` is finished), `date_done`, `date_closed` |
| Open issues | `CLICKUP_GET_TASKS` (`list_id, order_by: updated`); closed tasks are left out by default, `done` ones are filtered in the adapter |
| Destinations | `CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES`, `CLICKUP_GET_SPACES`, then `CLICKUP_GET_FOLDERLESS_LISTS` and `CLICKUP_GET_FOLDERS` (each folder carries its `lists`) per space |

## Adding another tracker

1. Check the toolkit: `composioManagedAuthSchemes` must include OAuth (Shortcut has only an API key), and it needs a tool for each row above.
2. Add the provider to `TRACKER_PROVIDERS` and `TRACKERS` (`server/src/ports/index.ts`) and to `web/lib/trackers.ts` and `Connection['provider']` (`web/lib/types.ts`).
3. Add a class in `server/src/adapters/trackers/plain.ts` and a line in `composioTrackerFactory`.
4. Add a logo at `web/public/logos/<provider>.svg` and the name to `Brand` (`web/components/landing/brand-logo.tsx`).
5. Add cases to `server/tests/unit/trackers.test.ts`.

Looked at and left out on November 14, 2026: Trello (no "done" field), monday.com, Notion, Bitbucket, Basecamp. Not on Composio: YouTrack, Azure DevOps, Height, Plane.

## Response shapes

Composio wraps provider payloads differently per tool. The adapter (`server/src/adapters/trackers/composio.ts`) doesn't depend on one envelope. Its `find` and `findArray` helpers search the response for the object or array with the expected keys, such as `number` + `html_url`, `tag_name`, or `state.type`.

## Contract tests

Checked on November 27, 2026 without connecting an account. `server/scripts/composio-contract-fixtures.ts` saves the input and output schema of every tool the adapters call, and each toolkit's sign-in fields, OAuth scopes and base URL, in `server/tests/fixtures/composio/` (rerun it to refresh them). `server/tests/unit/tracker-contracts.test.ts` replaces the Composio client, checks every argument object against the tool's input schema, builds every answer from the tool's output schema, and checks ClickUp's two raw writes against ClickUp's API reference. Linear and GitHub are the control: they pass unchanged.

What it found and fixed: Jira's search answers with flattened issues, so the open-issue check saw no titles and never found a duplicate on Jira; GitLab issues moved to another project or closed as duplicates counted as done; ClickUp's Markdown field name is ambiguous in ClickUp's docs, so a plain-text `description` now goes with it. `LINEAR_GET_ALL_LINEAR_TEAMS` is deprecated on Composio (it still works; `LINEAR_LIST_LINEAR_TEAMS` replaces it).

## Not verified without a connected account

These checks confirm that each tool exists and what arguments it takes. A full round trip needs a connected Linear workspace and GitHub repo, which the founder's manual test covers (`docs/manual-test.md`).

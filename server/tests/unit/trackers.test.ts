import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { slug: string; args: Record<string, unknown> }[] = [];
let answers: Record<string, unknown> = {};

vi.mock('../../src/adapters/trackers/composio', async (original) => ({
  ...(await original<typeof import('../../src/adapters/trackers/composio')>()),
  execute: async (slug: string, _account: unknown, args: Record<string, unknown>) => {
    calls.push({ slug, args });
    if (!(slug in answers)) throw new Error(`unexpected ${slug}`);
    return answers[slug];
  },
  request: async (_account: unknown, method: string, endpoint: string, body: Record<string, unknown>) => {
    const slug = `${method} ${endpoint.replace('https://api.clickup.com/api/v2', '')}`;
    calls.push({ slug, args: body });
    if (!(slug in answers)) throw new Error(`unexpected ${slug}`);
    return answers[slug];
  },
}));

const { adfText, AsanaTracker, ClickUpTracker, clickUpState, GitLabTracker, jiraIssueType, jiraKey, jiraState, JiraTracker, plainText } = await import('../../src/adapters/trackers/plain');

const account = { userId: 'ws:1', connectedAccountId: 'ca_1' };
const argsOf = (slug: string) => calls.find((c) => c.slug === slug)?.args;

beforeEach(() => {
  calls.length = 0;
  answers = {};
});

describe('Jira', () => {
  it('reads done, and done as "won\'t do" as canceled', () => {
    expect(jiraState({ status: { name: 'In Review', statusCategory: { key: 'indeterminate' } } })).toBe('open');
    expect(jiraState({ status: { name: 'Done', statusCategory: { key: 'done' } }, resolution: { name: 'Done' } })).toBe('completed');
    expect(jiraState({ status: { name: 'Done', statusCategory: { key: 'done' } }, resolution: { name: "Won't Do" } })).toBe('canceled');
    expect(jiraState({ status: { name: 'Rejected', statusCategory: { key: 'done' } }, resolution: null })).toBe('canceled');
  });

  it('files a bug as Bug when the project has it, and never as an epic or sub-task', () => {
    const types = [{ name: 'Epic', subtask: false, hierarchyLevel: 1 }, { name: 'Subtask', subtask: true, hierarchyLevel: -1 }, { name: 'Story', subtask: false, hierarchyLevel: 0 }, { name: 'Bug', subtask: false, hierarchyLevel: 0 }];
    expect(jiraIssueType(types, 'bug')).toBe('Bug');
    expect(jiraIssueType(types, 'request')).toBe('Story');
    expect(jiraIssueType([{ name: 'Ticket', subtask: false }], 'bug')).toBe('Ticket');
    expect(jiraIssueType([], 'bug')).toBe('Task');
  });

  it('reads the key from where a link puts it, not from the host', () => {
    expect(jiraKey('https://acme-2.atlassian.net/browse/HOP-12')).toBe('HOP-12');
    expect(jiraKey('https://acme-2.atlassian.net/jira/software/projects/HOP/boards/1?selectedIssue=hop-12')).toBe('HOP-12');
    expect(jiraKey('https://acme-2.atlassian.net/jira/your-work')).toBeNull();
    expect(jiraKey('see HOP-12 please')).toBe('HOP-12');
    expect(jiraKey('not an issue')).toBeNull();
  });

  it('turns a description tree into text', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Export ' }, { type: 'text', text: 'crashes' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Every time' }] }] };
    expect(adfText(doc).trim()).toBe('Export crashes\nEvery time');
    expect(adfText(null)).toBe('');
  });

  it('files into the project and links to the site', async () => {
    answers = {
      JIRA_GET_SERVER_INFO: { data: { baseUrl: 'https://acme.atlassian.net/' } },
      JIRA_GET_PROJECT: { data: { key: 'HOP', issueTypes: [{ name: 'Task', subtask: false }, { name: 'Bug', subtask: false }] } },
      JIRA_CREATE_ISSUE: { data: { id: '10042', key: 'HOP-7', self: 'https://api.atlassian.com/ex/jira/x/rest/api/3/issue/10042' } },
    };
    const ref = await new JiraTracker(account, 'HOP').createIssue({ title: 'Export\ncrashes', body: '**What happened**', labels: ['bug'] });
    expect(ref).toEqual({ externalId: '10042', identifier: 'HOP-7', url: 'https://acme.atlassian.net/browse/HOP-7' });
    expect(argsOf('JIRA_CREATE_ISSUE')).toMatchObject({ project_key: 'HOP', summary: 'Export crashes', issue_type: 'Bug' });
  });

  it('files nothing when the site address is unknown', async () => {
    answers = { JIRA_GET_SERVER_INFO: {} };
    // Another account: the first one's address is remembered from the test above.
    await expect(new JiraTracker({ ...account, connectedAccountId: 'ca_2' }, 'HOP').createIssue({ title: 't', body: 'b' })).rejects.toThrow(/site address/);
    expect(argsOf('JIRA_CREATE_ISSUE')).toBeUndefined();
  });

  it('reads state, open issues and a pasted link', async () => {
    answers = {
      JIRA_GET_SERVER_INFO: { baseUrl: 'https://acme.atlassian.net' },
      JIRA_GET_ISSUE: { data: { id: '10042', key: 'HOP-7', fields: { summary: 's', status: { name: 'Done', statusCategory: { key: 'done' } }, resolution: { name: 'Done' }, resolutiondate: '2026-11-10T09:30:00.000+0000', labels: ['shipped'] } } },
      JIRA_SEARCH_ISSUES: { data: { issues: [{ id: '10050', key: 'HOP-9', fields: { summary: 'Export crashes', description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'On big reports' }] }] } } }] } },
    };
    const jira = new JiraTracker(account, 'HOP');
    expect(await jira.getIssue('10042')).toEqual({ state: 'completed', stateName: 'Done', labels: ['shipped'], closedAt: new Date('2026-11-10T09:30:00Z') });
    expect(await jira.openIssues()).toEqual([{ externalId: '10050', identifier: 'HOP-9', url: 'https://acme.atlassian.net/browse/HOP-9', title: 'Export crashes', body: 'On big reports' }]);
    expect(await jira.resolveIssueRef('https://acme.atlassian.net/browse/hop-7?focused=1')).toMatchObject({ externalId: '10042', identifier: 'HOP-7' });
    expect(calls.some((c) => c.slug === 'JIRA_GET_ISSUE' && c.args.issue_id_or_key === 'HOP-7')).toBe(true);
    expect(await jira.resolveIssueRef('not an issue')).toBeNull();
  });
});

describe('GitLab', () => {
  const issue = { id: 900, iid: 12, project_id: 55, web_url: 'https://gitlab.com/acme/hopper/-/issues/12', title: 'Export crashes', description: 'On big reports', state: 'opened', labels: ['bug'] };

  it('remembers an issue with its project, so a changed destination still finds it', async () => {
    answers = { GITLAB_CREATE_PROJECT_ISSUE: { data: issue }, GITLAB_GET_ISSUE: { data: { ...issue, state: 'closed', closed_at: '2026-11-10T09:30:00Z' } }, GITLAB_CREATE_ISSUE_NOTE: {} };
    const ref = await new GitLabTracker(account, '55', 'acme/hopper').createIssue({ title: 'Export crashes', body: 'b' });
    expect(ref).toEqual({ externalId: '55#12', identifier: '#12', url: issue.web_url });
    const elsewhere = new GitLabTracker(account, '77', 'acme/other');
    expect(await elsewhere.getIssue(ref.externalId)).toEqual({ state: 'completed', stateName: 'closed', labels: ['bug'], closedAt: new Date('2026-11-10T09:30:00Z') });
    expect(argsOf('GITLAB_GET_ISSUE')).toEqual({ id: '55', issue_iid: 12 });
    await elsewhere.addComment(ref.externalId, 'more');
    expect(argsOf('GITLAB_CREATE_ISSUE_NOTE')).toEqual({ id: '55', issue_iid: 12, body: 'more' });
  });

  it("doesn't resolve another project's link to the same number here", async () => {
    answers = { GITLAB_GET_ISSUE: { data: issue } };
    const gitlab = new GitLabTracker(account, '55', 'acme/hopper');
    expect(await gitlab.resolveIssueRef('https://gitlab.com/acme/other/-/issues/12')).toBeNull();
    expect(await gitlab.resolveIssueRef('https://gitlab.com/Acme/Hopper/-/issues/12')).toMatchObject({ externalId: '55#12' });
    expect(await gitlab.resolveIssueRef('#12')).toMatchObject({ identifier: '#12' });
  });
});

describe('Asana', () => {
  it('writes notes as plain text', () => {
    expect(plainText('**What happened**\nExport crashes\n\n> it broke\n— **june** · [Discord](https://discord.com/x)\n\n---\n_Filed by the bot from Discord_')).toBe('What happened\nExport crashes\n\n> it broke\n— june · Discord (https://discord.com/x)\n\nFiled by the bot from Discord');
  });

  it('files a task into the project and reads it back', async () => {
    answers = {
      ASANA_CREATE_A_TASK: { data: { data: { gid: '1209000000000001', resource_type: 'task', permalink_url: 'https://app.asana.com/1/1/project/2/task/1209000000000001' } } },
      ASANA_GET_A_TASK: { data: { data: { gid: '1209000000000001', completed: true, completed_at: '2026-11-10T09:30:00.000Z', tags: [{ gid: '5', name: 'shipped' }] } } },
    };
    const asana = new AsanaTracker(account, '2');
    const ref = await asana.createIssue({ title: 'Export crashes', body: '**What happened**\nIt crashes' });
    expect(ref).toEqual({ externalId: '1209000000000001', identifier: 'Asana task', url: 'https://app.asana.com/1/1/project/2/task/1209000000000001' });
    expect(argsOf('ASANA_CREATE_A_TASK')).toMatchObject({ data: { name: 'Export crashes', notes: 'What happened\nIt crashes', projects: ['2'] } });
    expect(await asana.getIssue(ref.externalId)).toEqual({ state: 'completed', stateName: 'Completed', labels: ['shipped'], closedAt: new Date('2026-11-10T09:30:00Z') });
    expect(await asana.resolveIssueRef('https://app.asana.com/0/2/1209000000000001/f')).toMatchObject({ externalId: '1209000000000001' });
    expect(await asana.resolveIssueRef('https://app.asana.com/1/1/project/2/task/1209000000000001?focus=true')).toMatchObject({ externalId: '1209000000000001' });
  });

  it('names projects by workspace when there are several', async () => {
    answers = { ASANA_GET_MULTIPLE_WORKSPACES: { data: [{ gid: '1', name: 'Acme' }, { gid: '9', name: 'Side' }] }, ASANA_GET_MULTIPLE_PROJECTS: { data: [{ gid: '2', name: 'Bugs' }] } };
    expect(await new AsanaTracker(account, '').listDestinations()).toEqual([{ id: '2', name: 'Acme / Bugs' }, { id: '2', name: 'Side / Bugs' }]);
  });
});

describe('ClickUp', () => {
  const task = { id: '86c0abc12', custom_id: null, name: 'Export crashes', text_content: 'On big reports', url: 'https://app.clickup.com/t/86c0abc12', status: { status: 'to do', type: 'open' }, tags: [{ name: 'shipped' }] };

  it('reads a finished status by its type, and "cancelled" as canceled', () => {
    expect(clickUpState({ status: 'in review', type: 'custom' })).toBe('open');
    expect(clickUpState({ status: 'shipped', type: 'done' })).toBe('completed');
    expect(clickUpState({ status: 'complete', type: 'closed' })).toBe('completed');
    expect(clickUpState({ status: 'cancelled', type: 'closed' })).toBe('canceled');
  });

  it('files with Markdown and comments without assigning anyone', async () => {
    answers = { 'POST /list/901/task': task, 'POST /task/86c0abc12/comment': {} };
    const clickup = new ClickUpTracker(account, '901');
    expect(await clickup.createIssue({ title: 'Export crashes', body: '**What happened**' })).toEqual({ externalId: '86c0abc12', identifier: '#86c0abc12', url: task.url });
    expect(argsOf('POST /list/901/task')).toEqual({ name: 'Export crashes', markdown_content: '**What happened**', description: 'What happened' });
    await clickup.addComment('86c0abc12', '**+1** more');
    expect(argsOf('POST /task/86c0abc12/comment')).toEqual({ comment_text: '+1 more', notify_all: false });
  });

  it('reads state, unfinished tasks and a pasted link', async () => {
    const done = { ...task, id: '86c0abc13', custom_id: 'DEV-4', status: { status: 'shipped', type: 'done' }, date_done: '1794303000000' };
    answers = { CLICKUP_GET_TASK: { data: done }, CLICKUP_GET_TASKS: { data: { tasks: [task, done] } } };
    const clickup = new ClickUpTracker(account, '901');
    expect(await clickup.getIssue('86c0abc13')).toEqual({ state: 'completed', stateName: 'shipped', labels: ['shipped'], closedAt: new Date(1794303000000) });
    expect(await clickup.openIssues()).toEqual([{ externalId: '86c0abc12', identifier: '#86c0abc12', url: task.url, title: 'Export crashes', body: 'On big reports' }]);
    expect(await clickup.resolveIssueRef('https://app.clickup.com/t/86c0abc13?comment=1')).toMatchObject({ externalId: '86c0abc13', identifier: 'DEV-4' });
    expect(argsOf('CLICKUP_GET_TASK')).toEqual({ task_id: '86c0abc13' });
    expect(await clickup.resolveIssueRef('the export bug')).toBeNull();
    expect(await clickup.resolveIssueRef('export')).toBeNull();
    answers.CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES = { data: { teams: [{ id: '1', name: 'Acme' }] } };
    expect(await clickup.resolveIssueRef('dev-4')).toMatchObject({ externalId: '86c0abc13', identifier: 'DEV-4' });
    expect(calls.at(-1)?.args).toEqual({ task_id: 'DEV-4', custom_task_ids: true, team_id: 1 });
  });

  it('names each list by its space and folder', async () => {
    answers = {
      CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES: { data: { teams: [{ id: '1', name: 'Acme', members: [] }] } },
      CLICKUP_GET_SPACES: { data: { spaces: [{ id: '10', name: 'Product' }] } },
      CLICKUP_GET_FOLDERLESS_LISTS: { data: { lists: [{ id: '901', name: 'Bugs' }] } },
      CLICKUP_GET_FOLDERS: { data: { folders: [{ id: '50', name: 'Roadmap', lists: [{ id: '902', name: 'Requests' }] }] } },
    };
    expect(await new ClickUpTracker(account, '').listDestinations()).toEqual([{ id: '901', name: 'Product / Bugs' }, { id: '902', name: 'Product / Roadmap / Requests' }]);
  });
});

import spec from '../../tests/fixtures/platform-specs/slack-2026-11-27.json';

/**
 * The parts of Slack's official reference the app touches (docs.slack.dev, read November 27,
 * 2026), vendored in tests/fixtures/platform-specs: each Web API method's arguments, bot scopes
 * and accepted content types, the scopes behind each event, documented limits, and the docs' own
 * example payloads. FakeSlack checks every call against it; the contract tests check the adapter.
 */

export interface SlackMethodSpec {
  botScopes: string[];
  contentTypes: string[];
  args: Record<string, { type: string | null; required: boolean }>;
}

export const SLACK_SPEC = spec as unknown as {
  _source: { retrieved: string; docs: string };
  methods: Record<string, SlackMethodSpec>;
  eventScopes: Record<string, string[]>;
  limits: Record<string, number | number[]> & { manifest: Record<string, number> };
  signatureExample: { signingSecret: string; timestamp: string; body: string; signature: string; maxSkewSeconds: number };
  samples: {
    events: Record<string, { type: string; team_id: string; event_id?: string; event: Record<string, unknown> & { type: string } } & Record<string, unknown>>;
    interactions: Record<string, Record<string, unknown>>;
    slashCommand: string;
    responses: Record<string, Record<string, unknown>>;
    errors: Record<string, { ok: false; error: string }>;
  };
};

/**
 * Every problem with a Web API call: an undocumented method or argument, a missing required one
 * (the token travels in the Authorization header), a content type the method doesn't accept, or
 * a bot token without any scope the method takes.
 */
export function slackCallErrors(method: string, args: Record<string, unknown>, contentType: string, grantedScopes?: string[]): string[] {
  const m = SLACK_SPEC.methods[method];
  if (!m) return [`unknown_method: ${method}`];
  const errors: string[] = [];
  const type = contentType.split(';')[0].trim();
  if (!m.contentTypes.includes(type)) errors.push(`invalid_post_type: ${method} takes ${m.contentTypes.join(' or ')}, not ${type}`);
  for (const name of Object.keys(args)) if (!(name in m.args)) errors.push(`invalid_arg_name: ${method} has no argument ${name}`);
  for (const [name, a] of Object.entries(m.args)) if (a.required && name !== 'token' && args[name] === undefined) errors.push(`missing_argument: ${method} needs ${name}`);
  if (grantedScopes && m.botScopes.length && !m.botScopes.some((s) => grantedScopes.includes(s))) errors.push(`missing_scope: ${method} needs one of ${m.botScopes.join(', ')}`);
  return errors;
}

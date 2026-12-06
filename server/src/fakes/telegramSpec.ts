import spec from '../../tests/fixtures/platform-specs/telegram-bot-api-10.5.json';

/**
 * The parts of the official Bot API reference (Bot API 10.5) the bot touches, vendored in
 * tests/fixtures/platform-specs. FakeTelegram checks every request against it, and the contract
 * tests check the adapter's requests and the shapes it parses, so the fake can't drift from
 * Telegram's real fields.
 */

interface SpecField {
  type: string;
  optional: boolean;
  description: string;
}
interface SpecType {
  fields: Record<string, SpecField>;
  variants?: string[];
}
interface SpecParam {
  type: string;
  required: boolean;
  description: string;
}

export const TG_SPEC = spec as unknown as {
  _source: { url: string; version: string; retrieved: string };
  methods: Record<string, { params: Record<string, SpecParam> }>;
  types: Record<string, SpecType>;
  reactionEmoji: string[];
};

const PRIMITIVES = new Set(['Integer', 'Float', 'String', 'Boolean', 'True']);

/** A field whose description says it is always one value (`status`, `type`): which variant an object is. */
const literalOf = (f: SpecField) => f.description.match(/always “([^”]+)”/)?.[1];

/** Every problem with `value` as the spec's `type` (a type expression such as "Array of BotCommand"), or none. */
export function tgTypeErrors(expr: string, value: unknown, path = expr): string[] {
  const all = expr.split(' or ');
  // In a union, the types this fixture carries decide; the others (ReplyKeyboardMarkup…) are never sent.
  const known = all.filter((o) => PRIMITIVES.has(o) || o.startsWith('Array of ') || o in TG_SPEC.types);
  const options = known.length ? known : all;
  if (options.length > 1) {
    const tries = options.map((o) => tgTypeErrors(o, value, path));
    return tries.find((t) => t.length === 0) ?? tries.reduce((a, b) => (b.length < a.length ? b : a));
  }
  const type = options[0];
  const array = type.match(/^Array of (.+)$/);
  if (array) return Array.isArray(value) ? value.flatMap((v, i) => tgTypeErrors(array[1], v, `${path}[${i}]`)) : [`${path}: expected an array`];
  switch (type) {
    case 'Integer':
      return Number.isInteger(value) ? [] : [`${path}: expected an integer`];
    case 'Float':
      return typeof value === 'number' ? [] : [`${path}: expected a number`];
    case 'String':
      return typeof value === 'string' ? [] : [`${path}: expected a string`];
    case 'Boolean':
      return typeof value === 'boolean' ? [] : [`${path}: expected a boolean`];
    case 'True':
      return value === true ? [] : [`${path}: expected true`];
  }
  const t = TG_SPEC.types[type];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${path}: expected an object`];
  // Types this fixture doesn't carry are only checked for being objects.
  if (!t) return [];
  if (t.variants) {
    const tries = t.variants.map((v) => tgTypeErrors(v, value, path));
    return tries.find((x) => x.length === 0) ?? [`${path}: matches none of ${t.variants.join(', ')} (${tries.map((x) => x[0]).join('; ')})`];
  }
  const obj = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const [name, f] of Object.entries(t.fields)) {
    if (!(name in obj) || obj[name] === undefined) {
      if (!f.optional) errors.push(`${path}.${name}: required by ${type}`);
      continue;
    }
    const literal = literalOf(f);
    if (literal !== undefined && obj[name] !== literal) {
      errors.push(`${path}.${name}: ${type} has "${literal}"`);
      continue;
    }
    errors.push(...tgTypeErrors(f.type, obj[name], `${path}.${name}`));
  }
  for (const name of Object.keys(obj)) if (!(name in t.fields) && obj[name] !== undefined) errors.push(`${path}.${name}: not a field of ${type}`);
  return errors;
}

/** Every problem with a method call's parameters: unknown ones, missing required ones, wrong shapes. */
export function tgParamErrors(method: string, params: Record<string, unknown>): string[] {
  const m = TG_SPEC.methods[method];
  if (!m) return [`${method}: not a Bot API method in the fixture`];
  const errors: string[] = [];
  for (const [name, p] of Object.entries(m.params)) {
    if (params[name] === undefined) {
      if (p.required) errors.push(`${method}.${name}: required`);
    } else errors.push(...tgTypeErrors(p.type, params[name], `${method}.${name}`));
  }
  for (const name of Object.keys(params)) if (!(name in m.params) && params[name] !== undefined) errors.push(`${method}.${name}: not a parameter of ${method}`);
  return errors;
}

/** An object with every required Boolean field of `type` false, for fakes to fill in the rest. */
export function tgRequiredFlags(type: string): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [name, f] of Object.entries(TG_SPEC.types[type].fields)) if (!f.optional && f.type === 'Boolean') out[name] = false;
  return out;
}

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

/** "Oct 29, 2026, 9:30 PM": full date and time, for tooltips and records. */
export function formatDate(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

/** "Oct 29, 9:30 PM": a date and time in the current year, shorter for headers. */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '—';
  const at = new Date(value);
  const sameYear = at.getFullYear() === new Date().getFullYear();
  return at.toLocaleString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit' });
}

/** "Oct 1, 2026": a day, for facts and records. */
export function formatDay(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';
}

/** The longest fact the team can teach, as the API takes it (FACT_MAX_CHARS in server/src/core/memory.ts). */
export const FACT_MAX = 1_500;

/**
 * A person's initial for an avatar: their first letter or digit, in any script, skipping emoji and
 * punctuation ("🦊 kitsune" → "K", "محمد" → "م"). "?" when there's none.
 */
export function initialOf(name: string | null | undefined): string {
  const letter = name?.match(/[\p{L}\p{N}]/u)?.[0];
  return letter ? letter.toLocaleUpperCase() : '?';
}

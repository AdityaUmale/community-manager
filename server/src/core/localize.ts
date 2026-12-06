import { z } from 'zod';
import { LlmUnavailableError } from '../ports';
import type { Ctx } from './context';
import { untrusted, UNTRUSTED_RULE } from './prompts';
import { communityTypeOf } from './workspace';

/**
 * Fixed replies (acknowledgements, "can you tell me more", "passed it to the team", the seed-phrase
 * warning) in the member's language (docs/communities-plan.md phase 3). Only outside software, and
 * only for a message that plainly isn't English, so English messages cost nothing extra.
 */

/** Common English words that rarely appear in other languages' sentences. */
const ENGLISH = /\b(the|is|are|and|you|it|my|how|what|does|can|for|with|this|that|when|where|why|not|have|has|please|thanks|there|was|will|i'm|it's|don't|doesn't|isn't|can't|won't)\b/i;

/** True unless the text is mostly another script, or Latin-script words with no common English word in them. */
export function looksEnglish(text: string): boolean {
  const plain = text.replace(/https?:\/\/\S+|<[^>]+>|[`*_~]/g, ' ');
  const other = (plain.match(/[\p{L}]/gu) ?? []).filter((ch) => !/[A-Za-z\u00C0-\u024F]/.test(ch)).length;
  const latin = (plain.match(/[A-Za-z\u00C0-\u024F]/g) ?? []).length;
  if (other > latin) return false;
  const words = plain.toLowerCase().match(/[a-z\u00C0-\u024F']+/g) ?? [];
  return words.length < 3 || ENGLISH.test(plain);
}

const TRANSLATE_SYSTEM = `Translate the bot's reply into the language the member wrote in. A member who mixes languages (Hinglish, Spanglish) gets the same mix. Keep the meaning exactly and add nothing. Keep links, names, codes, numbers and quoted text exactly as they are. If the member wrote in English, return the reply unchanged.
${UNTRUSTED_RULE}`;

/** `reply` is the bot's own fixed words, never member text: only `memberText` (to tell the language) comes from a member. */
export async function inMembersLanguage(ctx: Ctx, workspaceId: string, reply: string, memberText: string): Promise<string> {
  if (!memberText.trim() || looksEnglish(memberText) || (await communityTypeOf(ctx, workspaceId)) === 'software') return reply;
  const out = await ctx.llm
    .structured({
      route: 'draft',
      workspaceId,
      schemaName: 'translate',
      schema: z.object({ text: z.string() }),
      system: TRANSLATE_SYSTEM,
      prompt: `The member's message, only to tell its language:\n${untrusted('member message', memberText.slice(0, 500))}\n\nThe reply to translate:\n${reply}`,
      maxOutputTokens: 500,
    })
    // The English reply is good enough, so an unreachable model doesn't hold it up.
    .catch((err: unknown) => {
      if (err instanceof LlmUnavailableError) return null;
      throw err;
    });
  const text = out?.text?.trim() ?? '';
  // A translation never adds a link, and isn't much longer than what it translates.
  const addsLink = (text.match(/https?:\/\/\S+/g) ?? []).some((u) => !reply.includes(u));
  return text && !addsLink && text.length <= reply.length * 3 + 100 ? text : reply;
}

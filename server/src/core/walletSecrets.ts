/**
 * A seed phrase or private key posted in a web3 community (docs/communities-plan.md § 3, web3
 * guardrails). It's removed before the message is stored or read by a model, and the member is
 * told to delete it. Matching needs a word naming the secret, so a long casual sentence isn't
 * mistaken for one; a numbered list of 12 or more single words is a phrase on its own.
 */
const NAMES_A_SECRET = /\b(seed|recovery|secret|mnemonic|backup)[\s-]*(phrase|words)\b|\bprivate[\s-]*key\b|\b(12|24)[\s-]*words\b/i;
/** 12 to 24 short words in a row, separated by spaces or commas: the shape of a seed phrase. */
const WORD_RUN = /\b(?:[a-z]{3,8}[\s,]+){11,23}[a-z]{3,8}\b/gi;
/** "1. abandon 2. ability …": 12 or more numbered single words. */
const NUMBERED = /(?:\b\d{1,2}\s*[.)-]\s*[a-z]{3,8}\b[\s,]*){12,24}/gi;
const HEX_KEY = /\b(?:0x)?[a-f0-9]{64}\b/gi;
/**
 * Everyday words that aren't in the BIP39 word list: a run of short words with one of them is a sentence ("how
 * should someone safely store their recovery phrase offline"), not a phrase. Words that are in the list ("this",
 * "that", "what", "will", "have", "into", "you") are left out, so a real phrase is never let through.
 */
const SENTENCE_WORDS = new Set(['the', 'and', 'are', 'with', 'from', 'would', 'should', 'could', 'how', 'why', 'who', 'which', 'been', 'were', 'was', 'for', 'not', 'but', 'does', 'did', 'its', 'our', 'her', 'his', 'him', 'she', 'here', 'than', 'them', 'their', 'these', 'those', 'your']);

/**
 * Inside a run of short words, the 12 or more in a row with no sentence word among them are a phrase. Looking inside
 * the run matters: "for the phrase abandon ability …" is one run, and the phrase is what follows "for the".
 */
function removePhrases(run: string): string {
  const out: string[] = [];
  let streak: string[] = [];
  let removed = false;
  const flush = () => {
    if (streak.length >= 12) {
      out.push(SECRET_REMOVED);
      removed = true;
    } else out.push(...streak);
    streak = [];
  };
  for (const word of run.split(/[\s,]+/)) {
    if (SENTENCE_WORDS.has(word.toLowerCase())) {
      flush();
      out.push(word);
    } else streak.push(word);
  }
  flush();
  return removed ? out.join(' ') : run;
}

export const SECRET_REMOVED = '[seed phrase removed]';
const KEY_REMOVED = '[private key removed]';

export const WALLET_SECRET_WARNING =
  "Please delete that message now. Never share a seed phrase or private key with anyone, including the team: anyone who has it can take what's in that wallet. Move your funds to a new wallet right away.";

/** The message talks about a seed phrase or private key: an image sent with it isn't read (it may show one). */
export function namesWalletSecret(text: string): boolean {
  return NAMES_A_SECRET.test(text);
}

/** The text with any seed phrase or private key removed, or null when it holds none. */
export function removeWalletSecret(text: string): string | null {
  let out = text.replace(NUMBERED, SECRET_REMOVED);
  if (NAMES_A_SECRET.test(text)) out = out.replace(WORD_RUN, removePhrases).replace(HEX_KEY, KEY_REMOVED);
  return out === text ? null : out;
}

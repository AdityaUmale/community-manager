/**
 * Heading-aware chunker for docs pages. Sizes follow Graspnote's chunker
 * (backend/src/services/chunker.ts): ~350-word targets, 40-word overlap, and a
 * token ceiling well under text-embedding-3-small's 8,192-token limit.
 */

const TARGET_WORDS = 300;
const MAX_WORDS = 450;
const MIN_WORDS = 30;
const OVERLAP_WORDS = 40;
const MAX_CHUNK_TOKENS = 5_000;
/** Part of every page's content hash: bump it when chunking changes so the next sync re-chunks unchanged pages. */
export const CHUNKER_VERSION = 3;

export interface ChunkPiece {
  ordinal: number;
  heading: string;
  text: string;
}

/** Copied from Graspnote backend/src/utils/tokenEstimate.ts: a byte heuristic that over-reads non-Latin scripts. */
export function estimateTokens(text: string): number {
  const asciiBytes = (text.match(/[\x00-\x7F]/g) ?? []).length;
  const multiByteBytes = Buffer.byteLength(text, 'utf8') - asciiBytes;
  return Math.ceil(asciiBytes / 4 + multiByteBytes / 2);
}

function sections(text: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string }[] = [];
  let heading = '';
  let buf: string[] = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^##\s+(.+)$/);
    if (m) {
      if (buf.join('').trim()) out.push({ heading, body: buf.join('\n').trim() });
      heading = m[1].trim();
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (buf.join('').trim()) out.push({ heading, body: buf.join('\n').trim() });
  return out;
}

function splitWords(body: string): string[] {
  const words = body.split(/\s+/).filter(Boolean);
  if (words.length <= MAX_WORDS) return [words.join(' ')];
  const parts: string[] = [];
  for (let start = 0; start < words.length; start += TARGET_WORDS - OVERLAP_WORDS) {
    const slice = words.slice(start, start + TARGET_WORDS);
    if (slice.length < MIN_WORDS && parts.length) {
      parts[parts.length - 1] += ` ${slice.join(' ')}`;
      break;
    }
    parts.push(slice.join(' '));
    if (start + TARGET_WORDS >= words.length) break;
  }
  return parts;
}

export function chunkDocument(title: string, text: string): ChunkPiece[] {
  const pieces: ChunkPiece[] = [];
  // Merge tiny sections into the next one so a lone heading doesn't become a chunk. Every merged
  // section keeps its heading inline ("Pro: …"), or its text would read as part of the first section.
  let carry = '';
  let carryHeading = '';
  const secs = sections(text);
  secs.forEach((sec, i) => {
    const labelled = sec.heading ? `${sec.heading}: ${sec.body}` : sec.body;
    const body = carry ? `${carry}\n${labelled}` : sec.body;
    const heading = carry ? carryHeading : sec.heading;
    if (body.split(/\s+/).length < MIN_WORDS && i < secs.length - 1) {
      carry = carry ? body : labelled;
      carryHeading = heading;
      return;
    }
    // A merged chunk labels each section inline, so its title line names only the page.
    const titleLine = heading && !carry ? `${title} › ${heading}` : title;
    carry = '';
    for (const part of splitWords(body)) {
      let chunk = `${titleLine}\n${part}`;
      if (estimateTokens(chunk) > MAX_CHUNK_TOKENS) chunk = chunk.slice(0, MAX_CHUNK_TOKENS * 3);
      pieces.push({ ordinal: pieces.length, heading, text: chunk });
    }
  });
  if (carry) pieces.push({ ordinal: pieces.length, heading: carryHeading, text: `${title}\n${carry}` });
  return pieces;
}

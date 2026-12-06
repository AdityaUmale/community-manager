import { describe, expect, it } from 'vitest';
import { COMMUNITY_TYPES, forType, problemWord, ships, vagueBugAsk, type TypeRoute } from '../../src/core/communityTypes';
import { ATTACHMENT_SYSTEM, answerSystem, CLASSIFY_SYSTEM, DOCUMENT_SYSTEM, ISSUE_DRAFT_SYSTEM, MEMORY_WRITE_SYSTEM, MERGE_JUDGE_SYSTEM, PROFILE_DRAFT_SYSTEM } from '../../src/core/prompts';
import { looksEnglish } from '../../src/core/localize';
import { removeWalletSecret } from '../../src/core/walletSecrets';

/** Every prompt that gets a community type, with its route. */
const PROMPTS: [string, string, TypeRoute][] = [
  ['classify', CLASSIFY_SYSTEM, 'classify'],
  ['attachment', ATTACHMENT_SYSTEM, 'attachment'],
  ['document', DOCUMENT_SYSTEM, 'attachment'],
  ['answer', answerSystem('Name: Hopper', true, 'Helper'), 'answer'],
  ['issue draft', ISSUE_DRAFT_SYSTEM, 'issue'],
  ['memory write', MEMORY_WRITE_SYSTEM, 'memory'],
  ['merge judge', MERGE_JUDGE_SYSTEM, 'merge'],
  ['profile', PROFILE_DRAFT_SYSTEM, 'profile'],
];

describe('community types (docs/communities-plan.md C2)', () => {
  it('sends every software prompt byte for byte, so the eval baselines still hold', () => {
    for (const [, prompt, route] of PROMPTS) expect(forType(prompt, 'software', route)).toBe(prompt);
  });

  it('gives every other type its own words and context, with no software framing left', () => {
    for (const type of COMMUNITY_TYPES.filter((t) => t !== 'software')) {
      for (const [name, prompt, route] of PROMPTS) {
        const out = forType(prompt, type, route);
        expect(out, `${type} ${name}`).not.toMatch(/software/i);
        expect(out, `${type} ${name}`).toContain('In these instructions, "the product" means');
        // The type's context follows the prompt's own first line.
        expect(out.split('\n')[1], `${type} ${name}`).toMatch(/^This community/);
      }
    }
  });

  it('adds the classify and answer rules only to their routes', () => {
    expect(forType(CLASSIFY_SYSTEM, 'web3', 'classify')).toMatch(/Market and price talk/);
    expect(forType(MERGE_JUDGE_SYSTEM, 'web3', 'merge')).not.toMatch(/Market and price talk/);
    expect(forType(answerSystem('', true), 'web3', 'answer')).toMatch(/Never give financial advice/);
    expect(forType(MEMORY_WRITE_SYSTEM, 'course', 'memory')).toMatch(/durable until it ends/);
    expect(forType(CLASSIFY_SYSTEM, 'course', 'classify')).not.toMatch(/durable until it ends/);
  });

  it('words problems and "done" by type', () => {
    expect(problemWord('software')).toBe('bug');
    expect(problemWord('game')).toBe('bug');
    expect(problemWord('course')).toBe('problem');
    expect(ships('web3')).toBe(true);
    expect(ships('club')).toBe(false);
    expect(vagueBugAsk('software')).toBeNull();
    expect(vagueBugAsk('creator')).not.toMatch(/app version|\bOS\b/);
    expect(vagueBugAsk('game')).toMatch(/platform and game version/);
  });
});

describe('removeWalletSecret', () => {
  const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

  it('removes a seed phrase, a numbered one, and a private key', () => {
    expect(removeWalletSecret(`here's my seed phrase: ${phrase}`)).toBe("here's my seed phrase: [seed phrase removed]");
    expect(removeWalletSecret(phrase.split(' ').map((w, i) => `${i + 1}. ${w}`).join(' '))).toBe('[seed phrase removed]');
    expect(removeWalletSecret('my private key 4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318')).toBe('my private key [private key removed]');
  });

  it('leaves ordinary messages alone', () => {
    for (const text of [
      'my wallet does nothing when clicking claim button today because metamask keeps showing errors',
      'tx hash 0x9f2e4b7a1c3d5e8f0b2a4c6d8e1f3a5b7c9d0e2f4a6b8c1d3e5f7a9b0c2d4e6f is stuck',
      'where do i find my seed phrase in metamask? lost my old phone',
      'never share your seed phrase or private key with anyone',
      'How should someone safely store their recovery phrase offline without anyone seeing?',
      'is it safe to type my seed phrase into the app when it asks me to restore my wallet from a backup please',
    ]) expect(removeWalletSecret(text), text).toBeNull();
  });

  it('finds a phrase inside a longer run of short words', () => {
    expect(removeWalletSecret(`ok here is the backup phrase for the wallet ${phrase} thanks`)).toBe('ok here is the backup phrase for the [seed phrase removed]');
  });
});

describe('looksEnglish', () => {
  it('sends English messages through without a translation', () => {
    for (const text of ['where do I find the replay for tuesday?', 'is there crossplay between ps5 and pc', 'portal broken', 'the shop checkout is broken, it fails when I add the apron']) expect(looksEnglish(text), text).toBe(true);
  });
  it('spots messages in other languages and scripts', () => {
    for (const text of ['¿a qué hora son las llamadas en vivo?', 'tem crossplay entre ps5 e pc?', 'tuesday wali call ki recording kahan milegi?', 'какой официальный адрес контракта HBR?', 'अगला कुक-अलॉन्ग कब है?', 'el enlace de la tarea de la semana 3 da error 404']) expect(looksEnglish(text), text).toBe(false);
  });
});

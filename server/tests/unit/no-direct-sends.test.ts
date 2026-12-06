import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rule 2: the outbox is the only caller of the platform's create-message path. Replies to one person's own action are the exception. */
describe('no direct platform sends', () => {
  const root = path.resolve(import.meta.dirname, '../../src');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) {
        if (!['generated', 'fakes', 'sim'].includes(f.name)) walk(p);
      } else if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk(root);
  it('only core/outbox.ts calls platform.send', () => {
    const offenders = files.filter((f) => !f.endsWith(path.join('core', 'outbox.ts')) && /platform\.send\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('only the REST adapter posts to the create-message route', () => {
    const offenders = files.filter((f) => !f.endsWith(path.join('discord', 'rest.ts')) && /Routes\.channelMessages\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('only the Telegram adapter calls the Bot API send and edit methods', () => {
    const offenders = files.filter((f) => !f.includes(path.join('adapters', 'telegram')) && /\b(sendMessage|editMessageText)\(|'(sendMessage|editMessageText)'/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('only the Slack adapter calls the Web API post, update and reply methods', () => {
    const offenders = files.filter((f) => !f.includes(path.join('adapters', 'slack')) && /'chat\.(postMessage|update|postEphemeral)'|\b(postMessage|postEphemeral|respond)\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('inside the Slack adapter, only the platform posts to a channel; the rest answers one person', () => {
    const slack = files.filter((f) => f.includes(path.join('adapters', 'slack')) && !f.endsWith('api.ts') && !f.endsWith('platform.ts'));
    const offenders = slack.filter((f) => /\bapi\.(postMessage|update)\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('nothing calls discord.js channel.send directly', () => {
    const offenders = files.filter((f) => /\bchannel\.send\(|\.channel\.send\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

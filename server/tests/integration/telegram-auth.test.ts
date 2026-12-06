import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app';
import { createAuth, idTokenPicture, personalImage } from '../../src/api/auth';
import { env } from '../../src/config/env';
import { confirmLinkCode } from '../../src/core/linking';
import { Sim } from '../../src/sim/harness';

let sim: Sim;
beforeEach(async () => {
  sim = await Sim.create('offline');
});

describe('Sign in with Telegram', () => {
  it('signs in only the browser that holds the secret, after the person confirms in Telegram', async () => {
    const t = await sim.telegramGroup('Hopper TG');
    const auth = createAuth(sim.db, { telegramBotUsername: async () => 'cm_test_bot' });
    const app = createApp({ ctx: sim.ctx, auth, telegramBotUsername: async () => 'cm_test_bot' });
    const origin = { origin: env.APP_URL };

    const start = await request(app).post('/api/auth/telegram/start').set(origin).send({}).expect(200);
    expect(start.body.url).toBe(`https://t.me/cm_test_bot?start=${start.body.code}`);
    const finish = (secret: string) => request(app).post('/api/auth/telegram/finish').set(origin).send({ code: start.body.code, secret });
    expect((await finish(start.body.secret)).body.status).toBe('pending');
    expect((await finish('wrong-secret-wrong-secret')).body.status).toBe('expired');

    expect(start.body.matchCode).toBeGreaterThanOrEqual(10);
    expect(await confirmLinkCode(sim.ctx, start.body.code, 'telegram', String(sim.founderTg.id), 'Aditya', start.body.matchCode)).toBe(true);
    const done = await finish(start.body.secret);
    expect(done.body.status).toBe('done');
    const cookie = done.headers['set-cookie'];
    expect(cookie).toBeTruthy();
    // The code works once.
    expect((await finish(start.body.secret)).body.status).toBe('expired');

    // The founder signed in with Telegram is the user who linked the account during setup, and can open the group's workspace.
    const me = await request(app).get('/api/me').set('cookie', cookie).expect(200);
    expect(me.body.user).toMatchObject({ userId: 'dash-founder', telegramId: String(sim.founderTg.id), discordId: null });
    expect(me.body.telegramGroups).toEqual([expect.objectContaining({ workspaceId: t.workspaceId })]);
    await request(app).get(`/api/w/${t.workspaceId}`).set('cookie', cookie).expect(200);
  });

  it('creates a dashboard user for someone new to it', async () => {
    const auth = createAuth(sim.db, { telegramBotUsername: async () => 'cm_test_bot' });
    const app = createApp({ ctx: sim.ctx, auth });
    const origin = { origin: env.APP_URL };
    const start = await request(app).post('/api/auth/telegram/start').set(origin).send({}).expect(200);
    await confirmLinkCode(sim.ctx, start.body.code, 'telegram', '424242', 'New Person', start.body.matchCode);
    const done = await request(app).post('/api/auth/telegram/finish').set(origin).send({ code: start.body.code, secret: start.body.secret }).expect(200);
    const me = await request(app).get('/api/me').set('cookie', done.headers['set-cookie']).expect(200);
    expect(me.body.user).toMatchObject({ name: 'New Person', telegramId: '424242' });
    expect(me.body.telegramGroups).toEqual([]);
  });

  it('burns the code when the wrong number is tapped', async () => {
    const auth = createAuth(sim.db, { telegramBotUsername: async () => 'cm_test_bot' });
    const app = createApp({ ctx: sim.ctx, auth });
    const origin = { origin: env.APP_URL };
    const start = await request(app).post('/api/auth/telegram/start').set(origin).send({}).expect(200);
    const wrong = start.body.matchCode === 99 ? 98 : start.body.matchCode + 1;
    expect(await confirmLinkCode(sim.ctx, start.body.code, 'telegram', '424242', 'Victim', wrong)).toBe(false);
    expect(await confirmLinkCode(sim.ctx, start.body.code, 'telegram', '424242', 'Victim', start.body.matchCode)).toBe(false);
    const done = await request(app).post('/api/auth/telegram/finish').set(origin).send({ code: start.body.code, secret: start.body.secret }).expect(200);
    expect(done.body.status).toBe('expired');
  });
});

describe('Profile pictures', () => {
  const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const google = 'https://lh3.googleusercontent.com/a/photo=s96-c';

  it('reads the picture from an OpenID token and drops Discord default avatars', () => {
    expect(idTokenPicture(token({ picture: google }))).toBe(google);
    expect(idTokenPicture(token({ picture: 'http://insecure.example/p.png' }))).toBeNull();
    expect(idTokenPicture(token({ name: 'No picture' }))).toBeNull();
    expect(idTokenPicture('not-a-token')).toBeNull();
    expect(idTokenPicture(null)).toBeNull();
    expect(personalImage('https://cdn.discordapp.com/embed/avatars/3.png')).toBeNull();
    expect(personalImage('https://cdn.discordapp.com/avatars/1/abc.png')).toBe('https://cdn.discordapp.com/avatars/1/abc.png');
  });

  it("gives a linked Google account's picture to a person with only Discord's default, and keeps a real one", async () => {
    const auth = createAuth(sim.db);
    const { internalAdapter } = await auth.$context;
    await sim.db.user.createMany({ data: [
      { id: 'u-default', name: 'Default', email: 'default@test.invalid', image: 'https://cdn.discordapp.com/embed/avatars/3.png' },
      { id: 'u-own', name: 'Own', email: 'own@test.invalid', image: 'https://cdn.discordapp.com/avatars/1/abc.png' },
    ] });
    for (const userId of ['u-default', 'u-own']) await internalAdapter.createAccount({ userId, providerId: 'google', accountId: `g-${userId}`, idToken: token({ picture: google }) });
    const image = async (id: string) => (await sim.db.user.findUniqueOrThrow({ where: { id } })).image;
    expect(await image('u-default')).toBe(google);
    expect(await image('u-own')).toBe('https://cdn.discordapp.com/avatars/1/abc.png');

    // The signed-in person sees their picture; Discord's default shows as none.
    const app = createApp({ ctx: sim.ctx });
    const me = (id: string) => request(app).get('/api/me').set({ 'x-test-discord-id': id, 'x-test-user-id': id }).expect(200);
    expect((await me('u-default')).body.user.image).toBe(google);
    await sim.db.user.update({ where: { id: 'u-default' }, data: { image: 'https://cdn.discordapp.com/embed/avatars/1.png' } });
    expect((await me('u-default')).body.user.image).toBeNull();
  });
});

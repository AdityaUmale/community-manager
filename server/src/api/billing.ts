import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import { logger } from '../config/logger';
import { INTERVALS, SELF_SERVE_PLANS } from '../config/plans';
import { applyWebhook, billingSummary, changePlan, confirmCheckout, portalLink, startCheckout, takeOverPayment, undoScheduledChange } from '../core/billing';
import type { Ctx } from '../core/context';
import type { MemberRole } from '../generated/prisma/client';

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

type RequireWorkspace = (req: Request, need?: MemberRole) => Promise<{ user: { userId: string; name: string; email: string | null }; ws: { id: string }; actor: string }>;

const planBody = z.object({ plan: z.enum(SELF_SERVE_PLANS), interval: z.enum(INTERVALS).default('month') });

/**
 * Dodo's webhook (docs/billing-plan.md). Mounted before the JSON parser and the rate limit: the
 * signature covers the raw body, and Dodo retries anything that isn't a 2xx.
 */
export function mountBillingHook(app: express.Express, ctx: Ctx): void {
  app.post('/api/hooks/dodo', express.raw({ type: () => true, limit: '1mb' }), wrap(async (req, res) => {
    if (!ctx.billing) return res.status(404).end();
    const body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const headers = { 'webhook-id': req.header('webhook-id'), 'webhook-timestamp': req.header('webhook-timestamp'), 'webhook-signature': req.header('webhook-signature') };
    const hook = ctx.billing.verifyWebhook(headers, body, ctx.clock.now());
    if (!hook) return res.status(401).end();
    const outcome = await applyWebhook(ctx, hook);
    logger.info({ type: hook.type, id: hook.id, outcome }, 'billing webhook');
    res.status(200).end();
  }));
}

/** The dashboard's Billing routes. Anyone on the team sees the plan; admins change it. */
export function billingRoutes(r: Router, ctx: Ctx, requireWorkspace: RequireWorkspace): void {
  r.get('/w/:wsId/billing', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req);
    res.json(await billingSummary(ctx, ws.id, user.userId, { reconcile: true }));
  }));

  r.post('/w/:wsId/billing/checkout', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req, 'admin');
    const { plan, interval, from } = planBody.extend({ from: z.enum(['setup', 'settings']).default('settings') }).parse(req.body);
    res.json(await startCheckout(ctx, { workspaceId: ws.id, plan, interval, from, user: { id: user.userId, email: user.email, name: user.name } }));
  }));

  // Back from Dodo's checkout: its return URL carries the new subscription's id.
  r.post('/w/:wsId/billing/confirm', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req, 'admin');
    const { subscriptionId } = z.object({ subscriptionId: z.string().min(1).max(100) }).parse(req.body);
    await confirmCheckout(ctx, ws.id, subscriptionId);
    res.json(await billingSummary(ctx, ws.id, user.userId));
  }));

  r.post('/w/:wsId/billing/plan', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req, 'admin');
    const { plan, interval } = planBody.parse(req.body);
    await changePlan(ctx, ws.id, plan, interval, user.userId);
    res.json(await billingSummary(ctx, ws.id, user.userId));
  }));

  // Undo on "Moving to … on <date>".
  r.delete('/w/:wsId/billing/scheduled-change', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req, 'admin');
    await undoScheduledChange(ctx, ws.id);
    res.json(await billingSummary(ctx, ws.id, user.userId));
  }));

  // Only the payer: Dodo's portal shows everything their customer pays for (core/billing.ts portalLink).
  r.post('/w/:wsId/billing/portal', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req);
    res.json({ url: await portalLink(ctx, ws.id, user.userId) });
  }));

  // The payer left the team: the owner ends their plan at its next billing date and starts their own.
  r.post('/w/:wsId/billing/take-over', wrap(async (req, res) => {
    const { ws, user, actor } = await requireWorkspace(req, 'admin');
    await takeOverPayment(ctx, ws.id, user.userId, actor);
    res.json(await billingSummary(ctx, ws.id, user.userId));
  }));
}

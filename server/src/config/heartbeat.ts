import { Redis } from 'ioredis';
import { env } from './env';

/** The bot writes a heartbeat to Redis per platform connection; the API's /health reads its age (Phase 10). */
export const GATEWAY_HEARTBEAT_KEY = 'cm:gateway:heartbeat';
export const TELEGRAM_HEARTBEAT_KEY = 'cm:telegram:heartbeat';
export const HEARTBEAT_EVERY_MS = 30_000;

export function redisClient(): Redis {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false });
}

/** Beats every 30 seconds while `isReady()`; `beat` sends one immediately. */
export function startHeartbeat(redis: Redis, isReady: () => boolean, key = GATEWAY_HEARTBEAT_KEY): { beat: () => void; stop: () => void } {
  const beat = () => {
    if (isReady()) void redis.set(key, String(Date.now()), 'PX', HEARTBEAT_EVERY_MS * 4).catch(() => undefined);
  };
  beat();
  const timer = setInterval(beat, HEARTBEAT_EVERY_MS);
  return { beat, stop: () => clearInterval(timer) };
}

export async function gatewayAlive(redis: Redis, key = GATEWAY_HEARTBEAT_KEY): Promise<boolean> {
  const at = Number(await redis.get(key));
  return Number.isFinite(at) && Date.now() - at < HEARTBEAT_EVERY_MS * 3;
}

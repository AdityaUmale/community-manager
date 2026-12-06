import pino from 'pino';
import { env } from './env';

export const logger = pino({ level: process.env.VITEST ? 'silent' : env.LOG_LEVEL, base: undefined });

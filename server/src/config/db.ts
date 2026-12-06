import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { env } from './env';

export type Db = PrismaClient;

export function createDb(url = env.DATABASE_URL): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

import { migratePrivateFields } from './privateMigration.js';
import { fieldKeys, privateClient } from './privateFields.js';
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';

export function maintenanceClient(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection URL.');
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }, {
      schema: url.searchParams.get('schema') ?? 'public',
    }),
  });
}

export function createDatabaseClient(connectionString, config = fieldKeys()) {
  return privateClient(maintenanceClient(connectionString), config);
}

// Import this shared instance in the backend instead of opening a pool per request.
export const prisma = createDatabaseClient();

// Avoid creating a second identity against legacy rows or a different index key.
export async function verifyPrivateStore(connectionString) {
  const raw = maintenanceClient(connectionString);
  try {
    await migratePrivateFields(raw, '--verify');
  } catch {
    throw new Error('Private storage not ready. Verify keys and run the offline migration.');
  } finally {
    await raw.$disconnect();
  }
}

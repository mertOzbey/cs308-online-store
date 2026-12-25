import { prisma, verifyPrivateStore } from '../src/db.js';
import { createConfiguredNotificationDispatcher } from '../src/notificationWorker.js';

try {
  await verifyPrivateStore();
  const dispatcher = createConfiguredNotificationDispatcher(prisma);
  const limit = process.argv.length > 2 ? Number(process.argv[2]) : undefined;
  const result = await dispatcher.dispatchBatch({ limit });
  console.log(JSON.stringify(result));
} catch {
  console.error('Notification dispatch failed. Check SMTP configuration, database migration and batch size.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

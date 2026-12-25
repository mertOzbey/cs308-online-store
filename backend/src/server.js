import { createApp } from './app.js';
import { prisma, verifyPrivateStore } from './db.js';
import { createConfiguredNotificationDispatcher, startNotificationWorker } from './notificationWorker.js';

await verifyPrivateStore();
const dispatcher = createConfiguredNotificationDispatcher(prisma);
let notifications;
const app = createApp(prisma, {
  notificationWake: () => notifications?.wake(),
});
const port = 3000;

const server = app.listen(port, () => {
  console.log(`Server is running at http://localhost:${port}`);
});
notifications = startNotificationWorker(dispatcher);

let isShuttingDown = false;

function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log('Shutting down server...');
  const stopped = notifications.stop();
  app.locals.closeSupportStreams();

  server.close(async () => {
    try {
      await stopped;
      await prisma.$disconnect();
      console.log('Server stopped.');
    } catch {
      console.error('Failed to close database connections.');
      process.exitCode = 1;
    }
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

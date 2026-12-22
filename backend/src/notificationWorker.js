import { createNotificationDispatcher } from './notificationOutbox.js';
import { createSmtpTransport, readSmtpConfig } from './smtpConfig.js';

export function createConfiguredNotificationDispatcher(db, env = process.env) {
  const config = readSmtpConfig(env);
  return createNotificationDispatcher({
    db,
    transport: config.enabled ? createSmtpTransport(config) : null,
    from: config.from,
  });
}

export function startNotificationWorker(dispatcher, { pollMs = 5000 } = {}) {
  let stopped = false;
  let active;
  function wake() {
    if (stopped || !dispatcher.enabled || active) return;
    active = dispatcher.dispatchBatch().catch(() => {
      console.error('Notification dispatch batch failed.');
    }).finally(() => { active = undefined; });
  }
  const timer = dispatcher.enabled ? setInterval(wake, pollMs) : undefined;
  timer?.unref();
  wake();
  return {
    wake,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await active;
    },
  };
}

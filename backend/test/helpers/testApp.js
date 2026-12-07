import { createApp } from '../../src/app.js';
import { createDisabledInvoiceEmailService } from '../../src/smtpConfig.js';

// Builds the real app for tests with the invoice mailer injected, so SMTP_* values in
// the shell or in .env never change test results and ordinary tests send no email.
// Invoice email tests pass their own isolated service as `invoiceEmailService`.
export function createTestApp(db, options = {}) {
  return createApp(db, {
    ...options,
    invoiceEmailService: options.invoiceEmailService ?? createDisabledInvoiceEmailService(),
  });
}

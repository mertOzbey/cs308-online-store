import { prisma, verifyPrivateStore } from '../src/db.js';
import { runStaffCli } from './staff-cli.js';

try {
  await verifyPrivateStore();
  process.exitCode = await runStaffCli(prisma, {
    role: 'PRODUCT_MANAGER', email: process.env.ADMIN_EMAIL ?? 'admin@gmail.com',
    password: process.env.ADMIN_PASSWORD,
  });
} finally {
  await prisma.$disconnect();
}

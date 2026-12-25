import { prisma, verifyPrivateStore } from '../src/db.js';
import { runStaffCli } from './staff-cli.js';

try {
  await verifyPrivateStore();
  process.exitCode = await runStaffCli(prisma, {
    role: process.env.STAFF_ROLE, email: process.env.STAFF_EMAIL, password: process.env.STAFF_PASSWORD,
  });
} finally {
  await prisma.$disconnect();
}

import { randomBytes } from 'node:crypto';
import { prisma } from '../src/db.js';
import { normalizeEmail } from '../src/users.js';
import { hashPassword } from '../src/passwords.js';

try {
  const email = normalizeEmail(process.env.ADMIN_EMAIL ?? 'admin@gmail.com');
  const existing = await prisma.user.findUnique({ where: { email }, select: { role: true } });
  if (existing && existing.role !== 'PRODUCT_MANAGER') throw new Error('Email belongs to another role. Choose a different ADMIN_EMAIL.');
  if (existing) {
    console.log('Product manager already exists. Existing credentials were preserved.');
  } else {
    const password = process.env.ADMIN_PASSWORD ?? randomBytes(24).toString('base64url');
    const passwordHash = await hashPassword(password);
    await prisma.user.create({ data: { email, passwordHash, role: 'PRODUCT_MANAGER',
      name: 'Sulina Product Manager', taxId: 'STAFF', homeAddress: 'Sulina Operations' } });
    console.log('Product manager created: ' + email);
    if (!process.env.ADMIN_PASSWORD) console.log('Generated password (shown once): ' + password);
  }
} finally {
  await prisma.$disconnect();
}

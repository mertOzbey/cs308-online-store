import { randomBytes } from 'node:crypto';
import { normalizeEmail, validateNewPassword, UserInputError, SAFE_USER_SELECT } from './users.js';
import { hashPassword } from './passwords.js';

export const STAFF_ROLES = Object.freeze(['PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']);

export class StaffRoleConflictError extends Error {
  constructor() {
    super('Email belongs to another role. Choose a different staff email.');
  }
}

// Creating staff is an operator-only operation; never mount this in public routes.
export async function provisionStaffAccount(db, { role, email, password }) {
  if (!STAFF_ROLES.includes(role)) throw new UserInputError('Choose PRODUCT_MANAGER, SALES_MANAGER or SUPPORT_AGENT.');
  const normalizedEmail = normalizeEmail(email);
  if (password !== undefined) validateNewPassword(password);
  const where = { email: normalizedEmail };
  function existingResult(user) {
    if (user.role !== role) throw new StaffRoleConflictError();
    return { created: false, user };
  }
  const existing = await db.user.findUnique({ where, select: SAFE_USER_SELECT });
  if (existing) return existingResult(existing);

  const generatedPassword = password === undefined ? randomBytes(24).toString('base64url') : undefined;
  const passwordHash = await hashPassword(password ?? generatedPassword);
  try {
    const user = await db.user.create({ data: {
      email: normalizedEmail, role, passwordHash,
      name: `Sulina ${role.toLowerCase().replaceAll('_', ' ')}`,
      taxId: 'STAFF', homeAddress: 'Sulina Operations',
    }, select: SAFE_USER_SELECT });
    return { created: true, user, generatedPassword };
  } catch (error) {
    if (error.code !== 'P2002') throw error;
    // A competing provisioner may have created the account after our first read.
    const winner = await db.user.findUnique({ where, select: SAFE_USER_SELECT });
    if (!winner) throw error;
    return existingResult(winner);
  }
}

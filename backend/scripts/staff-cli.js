import { provisionStaffAccount, StaffRoleConflictError } from '../src/staffAccounts.js';
import { UserInputError } from '../src/users.js';

export async function runStaffCli(db, options, write = console.log, fail = console.error) {
  try {
    const result = await provisionStaffAccount(db, options);
    if (!result.created) {
      write('Staff account already exists. Existing credentials and role were preserved.');
    } else {
      write(`Staff account created: ${result.user.email} (${result.user.role}).`);
      if (result.generatedPassword) write('Generated password (shown once): ' + result.generatedPassword);
    }
    return 0;
  } catch (error) {
    fail(error instanceof UserInputError || error instanceof StaffRoleConflictError
      ? error.message : 'Staff provisioning failed. Check database access and retry.');
    return 1;
  }
}

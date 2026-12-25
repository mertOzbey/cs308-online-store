import { maintenanceClient } from '../src/db.js';
import { migratePrivateFields } from '../src/privateMigration.js';

const db = maintenanceClient();
try {
  if (process.argv.length > 3) throw new Error();
  console.log(await migratePrivateFields(db, process.argv[2]));
} catch {
  console.error('Private field migration failed. Check keys, schema and mode before retrying.');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}

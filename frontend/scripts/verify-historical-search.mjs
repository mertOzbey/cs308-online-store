import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const suffix = randomUUID();
const oldPath = root + 'src/components/.historical-Navbar-' + suffix + '.jsx';
const testPath = root + 'src/.historical-navbar-' + suffix + '.test.jsx';
const created = [];
try {
  writeFileSync(oldPath, execFileSync('git', ['show', 'f522c82^:frontend/src/components/Navbar.jsx'], { cwd: root }), { flag: 'wx' });
  created.push(oldPath);
  const fixture = readFileSync(new URL('../../docs/bug-reports/evidence/navbar-history.test.jsx.txt', import.meta.url), 'utf8')
    .replace('./components/.historical-Navbar.jsx', './components/.historical-Navbar-' + suffix + '.jsx');
  writeFileSync(testPath, fixture, { flag: 'wx' });
  created.push(testPath);
  const result = spawnSync(process.execPath, [root + 'node_modules/vitest/vitest.mjs', 'run',
    'src/.historical-navbar-' + suffix + '.test.jsx'], { cwd: root, stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  for (const path of created.reverse()) unlinkSync(path);
}

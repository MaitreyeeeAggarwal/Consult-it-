import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(backendDir, '..');
const testsDir = path.join(backendDir, 'tests');

const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.mjs'))
  .sort();

let failed = 0;
for (const file of testFiles) {
  const relPath = path.join('backend', 'tests', file);
  console.log(`\n=== Running ${relPath} ===`);
  const res = spawnSync(process.execPath, [relPath], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.error(`FAILED: ${relPath} (exit ${res.status})`);
    failed += 1;
  }
}

console.log(`\nSummary: ${testFiles.length - failed}/${testFiles.length} suites passed.`);
if (failed > 0) {
  process.exit(1);
}

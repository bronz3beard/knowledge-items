// `npm run verify`: the one command that checks the whole package. It
//   1. compiles the sources into a scratch folder,
//   2. fails if that output differs from the dist/ folder kept in the repository,
//   3. lints src/, test/ and scripts/ (eslint.config.mjs),
//   4. runs the tests and fails when coverage drops below the thresholds in the "coverage" script of package.json,
//   5. scans every file (not node_modules, not build scratch, not .git) for things that must not be published:
//      secret-like strings, absolute home paths, and any extra private words you give it (see scripts/scan.mjs).
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { filesUnder, runScan } from './scan.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH = '.verify-build';

function fail(message) {
  console.error(`\nverify: FAILED: ${message}`);
  process.exit(1);
}

function step(n, title) {
  console.log(`\n[${n}/5] ${title}`);
}

// On Windows, npm is a .cmd file that only a shell can start. A shell gets one command line: passing an argument
// list together with `shell: true` is deprecated (DEP0190).
function run(command, args) {
  const options = { cwd: ROOT, stdio: 'inherit' };
  const result =
    process.platform === 'win32'
      ? spawnSync([command, ...args].map((part) => `"${part}"`).join(' '), { ...options, shell: true })
      : spawnSync(command, args, options);
  return result.status === 0;
}

function compareDist() {
  const kept = filesUnder(path.join(ROOT, 'dist'));
  const fresh = filesUnder(path.join(ROOT, SCRATCH));
  const problems = [
    ...fresh.filter((f) => !kept.includes(f)).map((f) => `dist/${f} is missing`),
    ...kept.filter((f) => !fresh.includes(f)).map((f) => `dist/${f} is not produced by the sources`),
    ...fresh
      .filter((f) => kept.includes(f) && !readFileSync(path.join(ROOT, SCRATCH, f)).equals(readFileSync(path.join(ROOT, 'dist', f))))
      .map((f) => `dist/${f} differs from a fresh compile`),
  ];
  return { count: fresh.length, problems };
}

step(1, 'Compile the sources into a scratch folder');
rmSync(path.join(ROOT, SCRATCH), { recursive: true, force: true });
if (!run(process.execPath, [path.join('node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json', '--outDir', SCRATCH])) {
  fail('the sources do not compile.');
}
console.log('ok');

step(2, 'Compare the fresh compile with dist/');
const dist = compareDist();
rmSync(path.join(ROOT, SCRATCH), { recursive: true, force: true });
if (dist.problems.length > 0) {
  console.error(dist.problems.join('\n'));
  fail('dist/ is not what the sources compile to. Run "npm run compile" and look at the change.');
}
console.log(`ok: ${dist.count} files, identical`);

step(3, 'Lint the sources, the tests and the scripts');
if (!run('npm', ['run', 'lint', '--silent'])) fail('the linter found a problem.');
console.log('ok');

step(4, 'Run the tests and check coverage');
if (!run('npm', ['run', 'coverage', '--silent'])) fail('a test failed or coverage is below a threshold.');

step(5, 'Scan the files for secrets, home paths and extra private words');
if (!runScan(ROOT)) fail('the scan found something that must not be published.');

console.log('\nverify: all 5 checks passed');

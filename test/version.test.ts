// The version number lives in package.json only. A release that bumps package.json (as release-please does) needs no
// rebuild of dist/: the code reads the version at run time, from dist/ and from an npm-installed copy alike.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_ROOT, type PackageJson, parseJson, tempDir } from './helpers.js';

const pkg = parseJson<PackageJson & Record<string, unknown>>(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));

describe('the version comes from package.json at run time', () => {
  it('dist/cli.js prints the version in package.json', () => {
    const result = spawnSync(process.execPath, [path.join(PACKAGE_ROOT, 'dist', 'cli.js'), '--version'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${pkg.version}\n`);
  });

  it('an installed copy whose package.json says another version reports that one, without a rebuild', () => {
    const project = tempDir('installed');
    const installed = path.join(project, 'node_modules', 'knowledge-items');
    mkdirSync(installed, { recursive: true });
    cpSync(path.join(PACKAGE_ROOT, 'dist'), path.join(installed, 'dist'), { recursive: true });
    writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ ...pkg, version: '9.8.7' }, null, 2));
    const library = spawnSync(process.execPath, ['--input-type=module', '-e', "import { VERSION } from 'knowledge-items'; console.log(VERSION);"], { cwd: project, encoding: 'utf8' });
    assert.equal(library.status, 0, library.stderr);
    assert.equal(library.stdout, '9.8.7\n');
    const cli = spawnSync(process.execPath, [path.join(installed, 'dist', 'cli.js'), '--version'], { cwd: project, encoding: 'utf8' });
    assert.equal(cli.stdout, '9.8.7\n', cli.stderr);
  });
});

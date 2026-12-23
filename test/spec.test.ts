// The written spec, the JSON Schema and the code must say the same thing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FIXTURE_STORE, PACKAGE_ROOT, type PackageJson, parseJson, readJson } from './helpers.js';
import { APPROVAL_STATUSES, REQUIRED_FIELDS, SLUG_PATTERN, VERSION, validateMetadata } from '../src/index.js';
import { HASH_PATTERN } from '../src/content.js';

const read = (...parts: string[]): string => readFileSync(path.join(PACKAGE_ROOT, ...parts), 'utf8');
/** The parts of the JSON Schema these tests read. */
interface SchemaProperty {
  pattern?: string;
  enum?: string[];
  required?: string[];
  items?: SchemaProperty;
  properties?: Record<string, SchemaProperty>;
}
const schema = parseJson<SchemaProperty & { additionalProperties: boolean; 'x-slug-pattern': string; properties: Record<string, SchemaProperty> }>(read('spec', 'metadata.schema.json'));

describe('format v1: spec, schema and code agree', () => {
  it('the schema requires the fields the code requires', () => {
    assert.deepEqual(schema.required, [...REQUIRED_FIELDS]);
    assert.deepEqual(schema.required, ['summary', 'createdAt', 'updatedAt']);
  });

  it('the schema lets unknown fields through, as the code keeps them', () => {
    assert.equal(schema.additionalProperties, true);
    assert.deepEqual(validateMetadata({ summary: 's', createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-02T03:04:05.000Z', projectName: 'p', anything: { else: 1 } }), {
      errors: [],
      warnings: [],
    });
  });

  it('the schema names the fields a strict reader looks for', () => {
    for (const field of ['summary', 'projectName', 'updatedAt', 'tags', 'decision', 'approval']) {
      assert.ok(schema.properties[field], `${field} is described`);
    }
    assert.deepEqual(Object.keys(schema.properties.approval?.properties ?? {}).sort(), ['approvedHash', 'by', 'note', 'status', 'timestamp']);
    assert.deepEqual(schema.properties.approval?.required, ['status']);
  });

  it('the optional additions are described, with the same hash form as the code, and the spec gives the byte format', () => {
    for (const field of ['contentHash', 'supersedes']) assert.ok(schema.properties[field], `${field} is described`);
    assert.equal(schema.properties.contentHash?.pattern, HASH_PATTERN.source);
    assert.equal(schema.properties.approval?.properties?.approvedHash?.pattern, HASH_PATTERN.source);
    assert.equal(schema.properties.supersedes?.items?.pattern, SLUG_PATTERN.source);
    const spec = read('spec', 'format-v1.md');
    for (const text of ['## Content hash', 'ki-content-v1', '`<label> <byte length>\\n<bytes>\\n`', '.history/']) assert.ok(spec.includes(text), text);
  });

  it('the approval states and the slug rule are the same in all three', () => {
    assert.deepEqual(schema.properties.approval?.properties?.status?.enum, [...APPROVAL_STATUSES]);
    assert.equal(schema['x-slug-pattern'], SLUG_PATTERN.source);
    assert.ok(read('spec', 'format-v1.md').includes(`\`${SLUG_PATTERN.source}\``));
    assert.ok(read('README.md').includes(`\`${SLUG_PATTERN.source}\``));
  });

  it('both fixture items pass the code check', () => {
    for (const slug of ['release-checklist', 'database-choice']) {
      const metadata = readJson(path.join(FIXTURE_STORE, slug, 'metadata.json'));
      assert.deepEqual(validateMetadata(metadata), { errors: [], warnings: [] });
    }
  });

  it('one version number everywhere', () => {
    assert.equal(parseJson<PackageJson>(read('package.json')).version, VERSION);
    assert.equal(parseJson<PackageJson>(read('package-lock.json')).version, VERSION);
    // The first entry is written by hand; release-please writes "## [1.0.1](link) (date)".
    const version = VERSION.replaceAll('.', '\\.');
    assert.match(read('CHANGELOG.md'), new RegExp(`^## (${version}$|\\[${version}\\]\\()`, 'm'));
  });
});

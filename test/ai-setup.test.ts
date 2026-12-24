// The guided setup. docs/ai-setup.md is a prompt that an assistant follows: these tests keep it, and what points to
// it, in step with the command, the server and the README. A passing run does not show that the prompt works.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, PACKAGE_ROOT, parseJson, tempDir } from './helpers.js';

const read = (file: string): string => readFileSync(path.join(PACKAGE_ROOT, file), 'utf8');

/** The guide's fenced blocks of one language; '' is a fence with none, which holds a line to paste. */
const blocks = (language: string): string[] =>
  [...read('docs/ai-setup.md').matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].filter((m) => m[1] === language).map((m) => (m[2] ?? '').trim());

/** The names in backticks on the guide's line that starts with `label`. */
const listed = (label: string): string[] => {
  const line = new RegExp(`^${label}: (.*)$`, 'm').exec(read('docs/ai-setup.md'))?.[1] ?? '';
  return [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
};

const help = (cli: string): string => spawnSync(process.execPath, [cli, '--help'], { env: childEnv(tempDir('help')), encoding: 'utf8' }).stdout;
const SETUP_PAGE = 'https://github.com/bronz3beard/knowledge-items/blob/main/docs/ai-setup.md';
/** The guide's path, when --help ends with the three lines that point to the guide. */
const guidePath = (output: string): string | undefined => {
  const [intro, file, online] = output.trimEnd().split('\n').slice(-3);
  return intro === 'To set up with an AI assistant, ask your agent to follow:' && online === `Or read it online: ${SETUP_PAGE}` ? file : undefined;
};

describe('the guided setup', () => {
  const client = new Client({ name: 'test-client', version: '0.0.0' });

  before(async () => {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(tempDir('mcp')) }));
  });
  after(async () => {
    await client.close();
  });

  it('lists the commands that --help lists', () => {
    const usage = help(BUILT_CLI);
    const section = usage.slice(usage.indexOf('Commands:\n'), usage.indexOf('Options:\n'));
    const commands = [...section.matchAll(/^ {2}([a-z]+) /gm)].map((m) => m[1]);
    assert.ok(commands.length > 0, 'no command was found in --help');
    assert.deepEqual(listed('CLI commands'), commands);
  });

  it('lists the tools the server offers without --allow-approve', async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(listed('MCP tools'), tools.map((t) => t.name));
  });

  it('gives each app the add command the README gives', () => {
    const readme = read('README.md').replaceAll('/path/to/knowledge-items/dist/mcp-server.js', 'SERVER').split('\n');
    const commands = [...(blocks('text')[0] ?? '').matchAll(/\b(?:claude|gemini|codex) mcp add .*$/gm)].map((m) => m[0]);
    assert.deepEqual(commands.map((c) => c.split(' ')[0]), ['claude', 'gemini', 'codex']);
    for (const command of commands) assert.ok(readme.includes(command), `not in README.md: ${command}`);
  });

  it('is linked from the README, with the same two lines to paste', () => {
    const readme = read('README.md');
    assert.match(readme, /\]\(\.\/docs\/ai-setup\.md\)/);
    const lines = blocks('');
    assert.equal(lines.length, 2, 'the guide holds one line for a clone and one for npm');
    for (const line of lines) assert.ok(readme.includes(`\n${line}\n`), `not in README.md: ${line}`);
  });

  it('keeps the protections: offer first, never approve, and AGENTS.md loaded by Claude Code and Gemini CLI', () => {
    assert.ok((blocks('text')[0] ?? '').includes('- Never run approve or review, never add --allow-approve, never write the store by hand.'));
    const agents = read('AGENTS.md');
    assert.match(agents, /Offer the guided setup, and start only if they say yes/);
    assert.match(agents, /Never approve or review an item, never add --allow-approve, and never write the store by hand\./);
    assert.equal(read('CLAUDE.md'), '@AGENTS.md\n');
    assert.equal(read('GEMINI.md'), '@./AGENTS.md\n');
  });

  it('is published to npm, with AGENTS.md', () => {
    const { files } = parseJson<{ files: string[] }>(read('package.json'));
    for (const file of ['AGENTS.md', 'docs/ai-setup.md']) assert.ok(files.includes(file), file);
  });

  it('ends dist/cli.js --help in a clone, with its path and its web address', () => {
    const named = guidePath(help(path.join(PACKAGE_ROOT, 'dist', 'cli.js')));
    assert.equal(named, path.join(PACKAGE_ROOT, 'docs', 'ai-setup.md'));
    assert.ok(existsSync(named));
  });

  it('ends --help in an installed copy with the path of that copy', () => {
    const installed = path.join(tempDir('installed'), 'node_modules', 'knowledge-items');
    mkdirSync(installed, { recursive: true });
    for (const entry of ['dist', 'package.json']) cpSync(path.join(PACKAGE_ROOT, entry), path.join(installed, entry), { recursive: true });
    assert.equal(guidePath(help(path.join(installed, 'dist', 'cli.js'))), path.join(installed, 'docs', 'ai-setup.md'));
  });

  it('is described by the server, in instructions that hold no file path', () => {
    const instructions = client.getInstructions() ?? '';
    assert.match(instructions, /docs\/ai-setup\.md at https:\/\/github\.com\/bronz3beard\/knowledge-items/);
    // Without the public address and the guide's name in the repository, nothing that looks like a path is left.
    assert.doesNotMatch(instructions.replace(/https:\/\/\S+/g, '').replace('docs/ai-setup.md', ''), /[/\\~]/);
  });

  // npm install -g . marks these executable; committed that way, it leaves a clone unchanged.
  it('keeps the two commands in dist/ executable after a compile', { skip: process.platform === 'win32' }, () => {
    for (const file of ['cli.js', 'mcp-server.js']) assert.ok(statSync(path.join(PACKAGE_ROOT, 'dist', file)).mode & 0o100, `dist/${file}`);
  });
});

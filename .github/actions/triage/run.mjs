#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const actionDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(actionDir, '../../..');

function input(name, fallback = '') {
  const value = process.env[`INPUT_${name}`];
  return value === undefined || value === '' ? fallback : value;
}

function ensureBuilt() {
  const cli = path.join(repoRoot, 'dist/cli.js');
  const comment = path.join(repoRoot, 'dist/github/comment.js');
  if (fs.existsSync(cli) && fs.existsSync(comment)) return;
  const ci = spawnSync('npm', ['ci'], { cwd: repoRoot, stdio: 'inherit' });
  if ((ci.status ?? 1) !== 0) process.exit(ci.status ?? 1);
  const build = spawnSync('npm', ['run', 'build'], { cwd: repoRoot, stdio: 'inherit' });
  if ((build.status ?? 1) !== 0) process.exit(build.status ?? 1);
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

ensureBuilt();
const commentModule = await import(pathToFileURL(path.join(repoRoot, 'dist/github/comment.js')).href);
const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
const report = input('REPORT');
if (report === '') {
  process.stderr.write('The report input is empty.\n');
  process.exit(1);
}
const outDir = input('OUT_DIR', '.qa-core-flaky');
const failOn = input('FAIL_ON', 'findings');
const history = input('HISTORY');
const args = [path.join(repoRoot, 'dist/cli.js'), 'triage', report, '--out-dir', outDir, '--fail-on', failOn];
if (history !== '') args.push('--history', history);
const triage = spawnSync(process.execPath, args, { cwd: workspace, encoding: 'utf8' });
if (triage.stdout) process.stdout.write(triage.stdout);
if (triage.stderr) process.stderr.write(triage.stderr);
const code = triage.status ?? 1;
if (triage.error) {
  process.stderr.write(`${oneLine(triage.error.message)}\n`);
  process.exit(1);
}

const wantComment = input('COMMENT', 'true') !== 'false';
if (wantComment && process.env.GITHUB_EVENT_NAME === 'pull_request') {
  try {
    await postComment(commentModule, workspace, outDir);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not post the triage comment';
    process.stderr.write(`${oneLine(message)}\n`);
    process.exit(code === 0 ? 1 : code);
  }
}
process.exit(code);

async function postComment(mod, workspaceDir, out) {
  const token = input('TOKEN') || process.env.GITHUB_TOKEN || '';
  if (token === '') throw new Error('The token input is empty.');
  const repo = process.env.GITHUB_REPOSITORY || '';
  if (!repo.includes('/')) throw new Error('GITHUB_REPOSITORY is missing.');
  const eventPath = process.env.GITHUB_EVENT_PATH || '';
  if (eventPath === '') throw new Error('GITHUB_EVENT_PATH is missing.');
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const number = event?.pull_request?.number;
  if (typeof number !== 'number') throw new Error('The event has no pull request number.');
  const markdownPath = path.resolve(workspaceDir, out, 'triage.md');
  if (!fs.existsSync(markdownPath)) throw new Error('triage.md was not written.');
  const markdown = fs.readFileSync(markdownPath, 'utf8');
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  await mod.writeTriageComment(
    { fetch, api: api.replace(/\/$/, ''), repo, number, token },
    markdown,
  );
}

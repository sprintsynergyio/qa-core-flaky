import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { COMMENT_MARKER, planComment, renderTriageComment, writeTriageComment } from '../dist/index.js';

const action = path.resolve('.github/actions/triage/run.mjs');

function keepTemp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function actionRun(env) {
  return spawnSync(process.execPath, [action], {
    encoding: 'utf8',
    cwd: process.cwd(),
    env: { ...process.env, ...env },
  });
}

test('a second plan updates the marked comment and does not create another', () => {
  const markdown = '# Triage Report\n\n## Summary\n';
  const first = planComment([], markdown);
  assert.equal(first.action, 'create');
  assert.equal(first.body.startsWith(`${COMMENT_MARKER}\n`), true);
  assert.equal(renderTriageComment(markdown), first.body);
  const comments = [
    { id: 4, body: 'a review note' },
    { id: 9, body: first.body },
    { id: 10, body: `${COMMENT_MARKER}\nold` },
  ];
  const second = planComment(comments, '# Triage Report\n\nupdated\n');
  assert.equal(second.action, 'update');
  assert.equal(second.id, 9);
  assert.equal(second.body.includes('updated'), true);
  const third = planComment([{ id: second.id, body: second.body }], markdown);
  assert.equal(third.action, 'update');
  assert.equal(third.id, 9);
});

test('writeTriageComment posts once and then patches that id', async () => {
  const comments = [];
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body });
    if (init.method === 'POST') {
      const created = { id: 15, body: JSON.parse(init.body).body };
      comments.push(created);
      return json(201, created);
    }
    if (init.method === 'PATCH') {
      const id = Number(url.slice(url.lastIndexOf('/') + 1));
      const found = comments.find((comment) => comment.id === id);
      assert.ok(found);
      found.body = JSON.parse(init.body).body;
      return json(200, found);
    }
    return json(200, comments);
  };
  const client = { fetch, api: 'https://github.example/api', repo: 'acme/app', number: 3, token: 'token' };
  const created = await writeTriageComment(client, '# Triage Report\n');
  assert.equal(created, 15);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 1);
  const updated = await writeTriageComment(client, '# Triage Report\n\nagain\n');
  assert.equal(updated, 15);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 1);
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 1);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].body.includes('again'), true);
});

test('a GitHub error fails the comment write', async () => {
  const fetch = async () => json(403, { message: 'no' });
  await assert.rejects(
    () => writeTriageComment({ fetch, api: 'https://github.example/api', repo: 'acme/app', number: 3, token: 'token' }, '# Triage Report\n'),
    /failed with 403/,
  );
});

test('the action exits 2 when the report has entries and 0 when it does not', (t) => {
  const dir = keepTemp(t, 'qa-core-flaky-action-');
  const findings = actionRun({
    INPUT_REPORT: 'fixtures/reports/pw-1.60.0-outcomes.json',
    INPUT_FAIL_ON: 'findings',
    INPUT_OUT_DIR: path.join(dir, 'findings'),
    INPUT_COMMENT: 'false',
    GITHUB_EVENT_NAME: 'pull_request',
  });
  assert.equal(findings.status, 2, findings.stderr);
  assert.equal(fs.existsSync(path.join(dir, 'findings', 'triage.md')), true);

  const quiet = actionRun({
    INPUT_REPORT: 'fixtures/reports/pw-1.60.0-outcomes.json',
    INPUT_FAIL_ON: 'never',
    INPUT_OUT_DIR: path.join(dir, 'never'),
    INPUT_COMMENT: 'false',
  });
  assert.equal(quiet.status, 0, quiet.stderr);

  const passing = path.join(dir, 'pass.xml');
  fs.writeFileSync(
    passing,
    '<testsuite hostname="chromium"><testcase name="ok" classname="t.spec.ts" file="t.spec.ts"></testcase></testsuite>',
  );
  const clean = actionRun({
    INPUT_REPORT: passing,
    INPUT_FAIL_ON: 'findings',
    INPUT_OUT_DIR: path.join(dir, 'clean'),
    INPUT_COMMENT: 'false',
  });
  assert.equal(clean.status, 0, clean.stderr);

  const empty = actionRun({ INPUT_REPORT: '', INPUT_COMMENT: 'false' });
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /report input is empty/);
});

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

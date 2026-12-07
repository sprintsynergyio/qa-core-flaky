import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyHistory, buildTriageReport, renderTriageHtml, renderTriageMarkdown, updateHistoryFile } from '../dist/index.js';
import { parsePlaywrightJson } from '../dist/index.js';

const cli = 'dist/cli.js';

function keepTemp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(args, cwd = process.cwd()) {
  return spawnSync(process.execPath, [path.resolve(cli), ...args], { encoding: 'utf8', cwd });
}

function report(name, tests, extra = {}) {
  return {
    config: {
      rootDir: '.',
      ...(extra.commit ? { metadata: { gitCommit: extra.commit } } : {}),
    },
    suites: tests.map((item) => ({
      title: 'a.spec.ts',
      file: 'a.spec.ts',
      specs: [
        {
          title: item.title,
          file: 'a.spec.ts',
          line: 1,
          tests: [
            {
              projectName: 'chromium',
              expectedStatus: 'passed',
              status: item.status,
              results: item.results,
            },
          ],
        },
      ],
    })),
  };
}

function failed(startTime) {
  return {
    retry: 0,
    status: 'failed',
    duration: 10,
    startTime,
    errors: [{ message: 'Error: element(s) not found' }],
  };
}

function passed(startTime) {
  return { retry: 1, status: 'passed', duration: 10, startTime, errors: [] };
}

function onlyPassed(startTime) {
  return { retry: 0, status: 'passed', duration: 10, startTime, errors: [] };
}

function writeReport(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(body));
  return file;
}

test('the same reports write the same history and the same triage bytes', (t) => {
  const dir = keepTemp(t, 'qa-core-flaky-history-');
  const first = writeReport(
    dir,
    'run-a.json',
    report('run-a', [
      { title: 'checkout', status: 'expected', results: [onlyPassed('2026-10-01T00:00:00.000Z')] },
      { title: 'login', status: 'unexpected', results: [failed('2026-10-01T00:00:00.000Z')] },
    ]),
  );
  const history = path.join(dir, 'history.json');
  const out = path.join(dir, 'out');
  const once = run(['triage', first, '--out-dir', out, '--html', '--history', history, '--fail-on', 'never', '--commit', 'abc1234']);
  assert.equal(once.status, 0, once.stderr);
  const historyBytes = fs.readFileSync(history);
  const triageBytes = fs.readFileSync(path.join(out, 'triage.json'));
  const htmlBytes = fs.readFileSync(path.join(out, 'triage.html'));
  const twice = run(['triage', first, '--out-dir', out, '--html', '--history', history, '--fail-on', 'never', '--commit', 'abc1234']);
  assert.equal(twice.status, 0, twice.stderr);
  assert.deepEqual(fs.readFileSync(history), historyBytes);
  assert.deepEqual(fs.readFileSync(path.join(out, 'triage.json')), triageBytes);
  assert.deepEqual(fs.readFileSync(path.join(out, 'triage.html')), htmlBytes);
  const stored = JSON.parse(historyBytes.toString('utf8'));
  assert.equal(stored.schemaVersion, 1);
  assert.equal(stored.runs.length, 1);
  assert.equal(stored.runs[0].day, '2026-10-01');
  assert.equal(stored.runs[0].commit, 'abc1234');
  assert.equal(JSON.stringify(stored).includes('T00:00:00'), false);
  const triage = JSON.parse(triageBytes.toString('utf8'));
  const login = triage.entries.find((entry) => entry.id.includes('login'));
  assert.ok(login);
  assert.equal(login.history.historyRuns, 1);
  assert.equal(login.history.flakeRuns, 1);
  assert.equal(login.history.flakeRate, 1);
  assert.equal(login.history.trend, 'flat');
  assert.equal(login.history.signal, null);
  assert.equal(login.history.firstFailingCommit, 'abc1234');
  assert.equal(login.history.runsSeen, 1);
  assert.match(htmlBytes.toString('utf8'), /data-trend="flat"/);
  assert.match(htmlBytes.toString('utf8'), /Flake rate 1 of 1 runs over 1 day\. Trend flat\./);
});

test('a later failure after passes is newly flaky, and a later pass is fixed', (t) => {
  const dir = keepTemp(t, 'qa-core-flaky-history-signal-');
  const history = path.join(dir, 'history.json');
  const pass = writeReport(dir, 'pass.json', report('pass', [{ title: 'pay', status: 'expected', results: [onlyPassed('2026-10-01T01:00:00.000Z')] }]));
  const passAgain = writeReport(dir, 'pass-2.json', report('pass-2', [{ title: 'pay', status: 'expected', results: [onlyPassed('2026-10-02T01:00:00.000Z')] }]));
  const fail = writeReport(dir, 'fail.json', report('fail', [{ title: 'pay', status: 'flaky', results: [failed('2026-10-03T01:00:00.000Z'), passed('2026-10-03T01:00:01.000Z')] }]));
  const common = ['--history', history, '--fail-on', 'never', '--json', '--commit', 'abc1234'];
  assert.equal(run(['triage', pass, ...common, '--run-id', '1']).status, 0);
  assert.equal(run(['triage', passAgain, ...common, '--run-id', '2']).status, 0);
  const third = run(['triage', fail, ...common, '--run-id', '3']);
  assert.equal(third.status, 0, third.stderr);
  const triage = JSON.parse(third.stdout);
  assert.equal(triage.entries[0].history.signal, 'newly-flaky');
  assert.equal(triage.entries[0].history.trend, 'up');
  assert.equal(triage.entries[0].history.flakeRuns, 1);
  assert.equal(triage.entries[0].history.historyRuns, 3);
  assert.equal(triage.entries[0].history.days, 3);
  assert.deepEqual(triage.historySummary.newlyFlaky, [triage.entries[0].id]);
  assert.deepEqual(triage.historySummary.fixed, []);
  const markdown = run(['triage', fail, '--out-dir', path.join(dir, 'md'), '--history', history, '--fail-on', 'never', '--run-id', '3', '--commit', 'abc1234']);
  assert.equal(markdown.status, 0, markdown.stderr);
  const md = fs.readFileSync(path.join(dir, 'md', 'triage.md'), 'utf8');
  assert.match(md, /## History/);
  assert.match(md, /Newly flaky: /);
  assert.match(md, /Trend up\. Newly flaky\./);

  const fixed = writeReport(dir, 'fixed.json', report('fixed', [{ title: 'pay', status: 'expected', results: [onlyPassed('2026-10-04T01:00:00.000Z')] }]));
  const fourth = run(['triage', fixed, ...common, '--run-id', '4']);
  assert.equal(fourth.status, 0, fourth.stderr);
  const after = JSON.parse(fourth.stdout);
  assert.equal(after.entries.length, 0);
  assert.equal(after.historySummary.newlyFlaky.length, 0);
  assert.equal(after.historySummary.fixed.length, 1);
  assert.match(after.historySummary.fixed[0], /pay/);
  const stored = JSON.parse(fs.readFileSync(history, 'utf8'));
  assert.equal(stored.runs.length, 4);
  const again = run(['triage', fixed, ...common, '--run-id', '4']);
  assert.equal(fs.readFileSync(history, 'utf8'), JSON.stringify(stored, null, 2) + '\n');
  assert.equal(again.stdout, fourth.stdout);
});

test('a bad history file makes triage exit 1 and does not replace a good file', (t) => {
  const dir = keepTemp(t, 'qa-core-flaky-history-bad-');
  const file = writeReport(dir, 'one.json', report('one', [{ title: 'pay', status: 'unexpected', results: [failed('2026-10-01T00:00:00.000Z')] }]));
  const history = path.join(dir, 'history.json');
  fs.writeFileSync(history, '{"schemaVersion":2,"runs":[]}\n');
  const bad = run(['triage', file, '--history', history, '--fail-on', 'never']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /schemaVersion is 2/);
  assert.equal(bad.stderr.trim().includes('\n'), false);
  assert.equal(fs.readFileSync(history, 'utf8'), '{"schemaVersion":2,"runs":[]}\n');

  fs.writeFileSync(history, '{');
  const json = run(['triage', file, '--history', history, '--fail-on', 'never']);
  assert.equal(json.status, 1);
  assert.match(json.stderr, /not valid JSON/);

  fs.rmSync(history);
  fs.mkdirSync(history);
  const dirFile = run(['triage', file, '--history', history, '--fail-on', 'never']);
  assert.equal(dirFile.status, 1);
  assert.match(dirFile.stderr, /regular file/);

  const parse = run(['parse', file, '--history', history]);
  assert.equal(parse.status, 1);
  assert.match(parse.stderr, /--history is only valid for triage and rerun/);
});

test('html refuses a history rate that is not a finite number', () => {
  const report = buildTriageReport([
    {
      id: 'a.spec.ts::chromium::pay',
      file: 'a.spec.ts',
      project: 'chromium',
      titlePath: ['pay'],
      expectedStatus: 'passed',
      outcome: 'failed',
      attempts: [{ retry: 0, status: 'failed', durationMs: 10, errors: [{ message: 'Error: element(s) not found' }], attachments: [] }],
      source: { format: 'playwright-json', reportPath: 'a.json' },
    },
  ]);
  report.entries[0].history = {
    runsSeen: 1,
    firstFailingCommit: null,
    historyRuns: 1,
    flakeRuns: 1,
    flakeRate: Number.NaN,
    days: 0,
    trend: 'flat',
    signal: null,
  };
  assert.throws(() => renderTriageHtml(report), /history\.flakeRate must be a finite number/);
  report.entries[0].history.flakeRate = 1;
  report.entries[0].history.trend = 'sideways';
  assert.throws(() => renderTriageHtml(report), /history\.trend must be up, down, or flat/);
});

test('library history is deterministic and a repeated key does not append', (t) => {
  const dir = keepTemp(t, 'qa-core-flaky-history-lib-');
  const body = JSON.stringify(
    report('lib', [{ title: 'pay', status: 'unexpected', results: [failed('2026-11-02T12:00:00.000Z'), passed('2026-11-02T12:00:01.000Z')] }], {
      commit: 'def5678',
    }),
  );
  const file = path.join(dir, 'lib.json');
  fs.writeFileSync(file, body);
  const records = parsePlaywrightJson(body, file);
  const history = path.join(dir, 'h.json');
  const first = updateHistoryFile(history, records.records, dir);
  const bytes = fs.readFileSync(history);
  const second = updateHistoryFile(history, records.records, dir);
  assert.equal(fs.readFileSync(history).equals(bytes), true);
  assert.equal(second.document.runs.length, 1);
  assert.equal(first.document.runs[0].day, '2026-11-02');
  const built = applyHistory(buildTriageReport(records.records), first);
  const again = applyHistory(buildTriageReport(records.records), second);
  assert.equal(JSON.stringify(built), JSON.stringify(again));
  assert.equal(built.entries[0].history.trend, 'flat');
  assert.match(renderTriageMarkdown(built), /Flake rate 1 of 1 runs over 1 day\. Trend flat\./);
  assert.match(renderTriageHtml(built), /data-trend="flat"/);
});

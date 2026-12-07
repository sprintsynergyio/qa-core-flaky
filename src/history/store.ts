import fs from 'node:fs';
import path from 'node:path';
import { maskDatabaseUserinfo, maskTokenText } from '../heal/redact.js';
import type { Outcome, TestRecord } from '../model.js';
import { homeMarks, isAbsolutePath, redactHomeText } from '../report-path.js';
import type { FlakeSignal, FlakeTrend, TestHistoryStats, TriageReport } from '../report/schema.js';

const DAY = /^(\d{4}-\d{2}-\d{2})(?:T|\s|$)/;
const SHA = /^[0-9a-fA-F]{7,40}$/;
const OUTCOMES = new Set(['passed', 'failed', 'flaky', 'skipped']);

export type HistoryOutcome = 'passed' | 'failed' | 'flaky' | 'skipped';

export type HistoryTest = {
  id: string;
  outcome: HistoryOutcome;
};

export type HistoryRun = {
  key: string;
  report: string;
  commit: string | null;
  runId: string | null;
  day: string | null;
  tests: HistoryTest[];
};

export type HistoryFile = {
  schemaVersion: 1;
  runs: HistoryRun[];
};

export type HistoryUpdate = {
  document: HistoryFile;
  /** Stats keyed by the redacted test id stored in the history file. */
  stats: Map<string, TestHistoryStats>;
  /** Stats keyed by the token-masked id before home redaction. Used for `--html-no-redact`. */
  byUnredactedId: Map<string, TestHistoryStats>;
};

/**
 * Read a history file, record these runs, and write the same bytes for the
 * same records. A repeated run key replaces that run in place.
 * The file has no clock time. Days come from the report, when it has one.
 */
export function updateHistoryFile(filePath: string, records: readonly TestRecord[], cwd: string): HistoryUpdate {
  if (filePath.trim() === '') throw new Error('The history path is empty.');
  const resolved = path.resolve(filePath);
  const existing = readHistoryFile(resolved);
  const built = runsFromRecords(records, cwd);
  const runs = mergeRuns(existing.runs, built.runs);
  const document: HistoryFile = { schemaVersion: 1, runs };
  writeHistoryFile(resolved, document);
  return { document, ...statsFromRuns(runs, built.idPairs) };
}

/** Attach history stats to a triage report. The same inputs return the same report. */
export function applyHistory(report: TriageReport, update: Pick<HistoryUpdate, 'stats' | 'byUnredactedId'>): TriageReport {
  const entries = report.entries.map((entry) => {
    const row = update.stats.get(entry.id) ?? update.byUnredactedId.get(entry.id);
    if (!row) return entry;
    return {
      ...entry,
      history: {
        runsSeen: entry.history.runsSeen,
        firstFailingCommit: row.firstFailingCommit,
        historyRuns: row.historyRuns,
        flakeRuns: row.flakeRuns,
        flakeRate: row.flakeRate,
        days: row.days,
        trend: row.trend,
        signal: row.signal,
      },
    };
  });
  const seen = new Set(entries.map((entry) => entry.id));
  const newlyFlaky: string[] = [];
  const fixed: string[] = [];
  const ids = [...update.stats.keys()].sort();
  for (const id of ids) {
    const row = update.stats.get(id);
    if (!row?.signal) continue;
    if (seen.has(id) && row.signal === 'newly-flaky') continue;
    if (row.signal === 'newly-flaky') newlyFlaky.push(id);
    else fixed.push(id);
  }
  for (const entry of entries) {
    if (entry.history.signal === 'newly-flaky') newlyFlaky.push(entry.id);
  }
  newlyFlaky.sort();
  fixed.sort();
  const next: TriageReport = {
    schemaVersion: 1,
    entries,
    historySummary: { newlyFlaky, fixed },
  };
  if (report.generatedAt !== undefined) next.generatedAt = report.generatedAt;
  return next;
}

export function renderHistory(document: HistoryFile): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function readHistoryFile(resolved: string): HistoryFile {
  if (!fs.existsSync(resolved)) return { schemaVersion: 1, runs: [] };
  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink()) throw new Error('The history file is a symlink.');
  if (!stat.isFile()) throw new Error('The history file must be a regular file.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch {
    throw new Error('The history file is not valid JSON.');
  }
  return validateHistory(parsed);
}

function validateHistory(parsed: unknown): HistoryFile {
  if (!isObject(parsed)) throw new Error('The history file must be a JSON object.');
  if (parsed.schemaVersion !== 1) {
    throw new Error(`The history file schemaVersion is ${String(parsed.schemaVersion)}. This version reads 1.`);
  }
  if (!Array.isArray(parsed.runs)) throw new Error('The history file runs field must be an array.');
  const keys = new Set<string>();
  const runs: HistoryRun[] = [];
  for (const run of parsed.runs) {
    if (!isObject(run)) throw new Error('A history run must be an object.');
    if (typeof run.key !== 'string' || run.key.length === 0) throw new Error('A history run key must be a non-empty string.');
    if (keys.has(run.key)) throw new Error('A history run key is repeated.');
    keys.add(run.key);
    if (typeof run.report !== 'string') throw new Error('A history run report must be a string.');
    const commit = nullableString(run.commit, 'commit');
    const runId = nullableString(run.runId, 'runId');
    const day = nullableString(run.day, 'day');
    if (day !== null && !DAY.test(day)) throw new Error('A history run day must be YYYY-MM-DD or null.');
    if (!Array.isArray(run.tests)) throw new Error('A history run tests field must be an array.');
    const ids = new Set<string>();
    const tests: HistoryTest[] = [];
    for (const item of run.tests) {
      if (!isObject(item)) throw new Error('A history test must be an object.');
      if (typeof item.id !== 'string' || item.id.length === 0) throw new Error('A history test id must be a non-empty string.');
      if (ids.has(item.id)) throw new Error('A history run lists the same test twice.');
      ids.add(item.id);
      if (typeof item.outcome !== 'string' || !OUTCOMES.has(item.outcome)) {
        throw new Error('A history test outcome must be passed, failed, flaky, or skipped.');
      }
      tests.push({ id: item.id, outcome: item.outcome as HistoryOutcome });
    }
    tests.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    runs.push({ key: run.key, report: run.report, commit, runId, day, tests });
  }
  return { schemaVersion: 1, runs };
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  throw new Error(`A history run ${field} must be a string or null.`);
}

function writeHistoryFile(resolved: string, document: HistoryFile): void {
  if (fs.existsSync(resolved)) {
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink()) throw new Error('The history file is a symlink.');
    if (!stat.isFile()) throw new Error('The history file must be a regular file.');
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmp = path.join(path.dirname(resolved), `.${path.basename(resolved)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, renderHistory(document));
    fs.renameSync(tmp, resolved);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error instanceof Error ? error : new Error('Could not write the history file.');
  }
}

type BuiltRuns = {
  runs: HistoryRun[];
  /** Redacted id to the token-masked id, for this command's tests. */
  idPairs: Map<string, string>;
};

function runsFromRecords(records: readonly TestRecord[], cwd: string): BuiltRuns {
  const groups = new Map<string, TestRecord[]>();
  const order: string[] = [];
  for (const record of records) {
    const report = portableReport(record.source.reportPath, cwd);
    const commit = clean(record.source.commitSha);
    const runId = clean(record.source.runId);
    const key = `report:${report}\ncommit:${commit ?? ''}\nrun:${runId ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(record);
    else {
      groups.set(key, [record]);
      order.push(key);
    }
  }
  const idPairs = new Map<string, string>();
  const runs: HistoryRun[] = [];
  for (const key of order) {
    const group = groups.get(key) ?? [];
    const first = group[0];
    const report = portableReport(first?.source.reportPath ?? '', cwd);
    const byId = new Map<string, HistoryOutcome>();
    let day: string | null = null;
    for (const record of group) {
      const masked = maskId(record.id);
      const redacted = redactHomeText(masked, homeMarks([masked]));
      idPairs.set(redacted, masked);
      const outcome = byId.has(redacted) ? mergeOutcome(byId.get(redacted) as HistoryOutcome, record.outcome) : record.outcome;
      byId.set(redacted, outcome);
      const found = dayOf(record);
      if (found && (day === null || found < day)) day = found;
    }
    const tests = [...byId.entries()]
      .map(([id, outcome]) => ({ id, outcome }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    runs.push({
      key,
      report,
      commit: shared(group, (record) => clean(record.source.commitSha)),
      runId: shared(group, (record) => clean(record.source.runId)),
      day,
      tests,
    });
  }
  return { runs, idPairs };
}

function mergeRuns(existing: readonly HistoryRun[], incoming: readonly HistoryRun[]): HistoryRun[] {
  const runs = existing.map((run) => ({ ...run, tests: run.tests.map((test) => ({ ...test })) }));
  const index = new Map(runs.map((run, at) => [run.key, at]));
  for (const run of incoming) {
    const at = index.get(run.key);
    if (at === undefined) {
      index.set(run.key, runs.length);
      runs.push(run);
    } else {
      runs[at] = run;
    }
  }
  return runs;
}

function statsFromRuns(runs: readonly HistoryRun[], idPairs: ReadonlyMap<string, string>): Pick<HistoryUpdate, 'stats' | 'byUnredactedId'> {
  const rows = new Map<string, { outcome: HistoryOutcome; commit: string | null; day: string | null }[]>();
  for (const run of runs) {
    for (const test of run.tests) {
      const list = rows.get(test.id) ?? [];
      list.push({ outcome: test.outcome, commit: run.commit, day: run.day });
      rows.set(test.id, list);
    }
  }
  const stats = new Map<string, TestHistoryStats>();
  for (const [id, list] of rows) stats.set(id, statsFor(list));
  const byUnredactedId = new Map<string, TestHistoryStats>();
  for (const [redacted, masked] of idPairs) {
    const row = stats.get(redacted);
    if (row) byUnredactedId.set(masked, row);
  }
  return { stats, byUnredactedId };
}

function statsFor(list: readonly { outcome: HistoryOutcome; commit: string | null; day: string | null }[]): TestHistoryStats {
  const counted = list.filter((row) => row.outcome !== 'skipped');
  const flakeRuns = counted.filter((row) => row.outcome === 'flaky' || row.outcome === 'failed').length;
  const historyRuns = counted.length;
  const flakeRate = historyRuns === 0 ? 0 : Math.round((flakeRuns / historyRuns) * 10000) / 10000;
  const days = new Set(counted.map((row) => row.day).filter((day): day is string => day !== null)).size;
  const outcomes = counted.map((row) => row.outcome);
  let firstFailingCommit: string | null = null;
  for (const row of counted) {
    if (row.outcome === 'flaky' || row.outcome === 'failed') {
      firstFailingCommit = row.commit !== null && SHA.test(row.commit) ? row.commit : null;
      break;
    }
  }
  return {
    historyRuns,
    flakeRuns,
    flakeRate,
    days,
    trend: trendOf(outcomes),
    signal: signalOf(outcomes),
    firstFailingCommit,
  };
}

function trendOf(outcomes: readonly HistoryOutcome[]): FlakeTrend {
  if (outcomes.length < 2) return 'flat';
  const mid = Math.floor(outcomes.length / 2);
  const older = rate(outcomes.slice(0, mid));
  const newer = rate(outcomes.slice(mid));
  if (newer > older) return 'up';
  if (newer < older) return 'down';
  return 'flat';
}

function signalOf(outcomes: readonly HistoryOutcome[]): FlakeSignal | null {
  if (outcomes.length < 2) return null;
  const latest = outcomes[outcomes.length - 1];
  const earlier = outcomes.slice(0, -1);
  if ((latest === 'flaky' || latest === 'failed') && earlier.every((item) => item === 'passed')) return 'newly-flaky';
  const previous = earlier[earlier.length - 1];
  if (latest === 'passed' && (previous === 'flaky' || previous === 'failed')) return 'fixed';
  return null;
}

function rate(outcomes: readonly HistoryOutcome[]): number {
  if (outcomes.length === 0) return 0;
  const flakes = outcomes.filter((item) => item === 'flaky' || item === 'failed').length;
  return flakes / outcomes.length;
}

function mergeOutcome(left: HistoryOutcome, right: Outcome): HistoryOutcome {
  if (left === 'skipped') return right;
  if (right === 'skipped') return left;
  if (left === 'flaky' || right === 'flaky') return 'flaky';
  if (left === 'failed' && right === 'passed') return 'flaky';
  if (left === 'passed' && right === 'failed') return 'flaky';
  if (left === 'failed' || right === 'failed') return 'failed';
  return 'passed';
}

function dayOf(record: TestRecord): string | null {
  const created = dayText(record.source.createdAt);
  if (created) return created;
  let earliest: string | null = null;
  for (const attempt of record.attempts) {
    const day = dayText(attempt.startTime);
    if (day && (earliest === null || day < earliest)) earliest = day;
  }
  return earliest;
}

function dayText(value: string | undefined): string | null {
  if (!value) return null;
  const match = DAY.exec(value.trim());
  return match?.[1] ?? null;
}

function shared(records: readonly TestRecord[], read: (record: TestRecord) => string | null): string | null {
  let seen: string | null | undefined;
  for (const record of records) {
    const value = read(record);
    if (seen === undefined) seen = value;
    else if (seen !== value) return null;
  }
  return seen ?? null;
}

function clean(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function maskId(id: string): string {
  return maskTokenText(maskDatabaseUserinfo(id));
}

function portableReport(reportPath: string, cwd: string): string {
  const slashes = reportPath.replace(/\\/g, '/');
  let value = slashes;
  if (isAbsolutePath(slashes)) {
    const relative = path.relative(cwd, reportPath).replace(/\\/g, '/');
    if (relative.length > 0 && !relative.startsWith('..') && !isAbsolutePath(relative)) value = relative;
  }
  const masked = maskTokenText(maskDatabaseUserinfo(value));
  return redactHomeText(masked, homeMarks([masked])) || '<path>';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

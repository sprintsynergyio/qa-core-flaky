import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const BANNED = ['sprintsynergyhq', 'sdet-muhammadusman'];

/**
 * Names that must not ship in the next npm publish.
 * A hit means the check fails.
 */
export function findOldPublishLinks(text) {
  return BANNED.filter((banned) => text.includes(banned));
}

const shipped = ['README.md', 'package.json', 'CHANGELOG.md', 'LICENSE'];

test('files npm publishes have no old sprintsynergyhq or sdet-muhammadusman links', () => {
  for (const file of shipped) {
    const text = fs.readFileSync(file, 'utf8');
    assert.deepEqual(findOldPublishLinks(text), [], file);
  }
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.repository.url, 'git+https://github.com/sprintsynergyio/qa-core-flaky.git');
  assert.equal(pkg.homepage, 'https://github.com/sprintsynergyio/qa-core-flaky#readme');
  assert.equal(pkg.bugs.url, 'https://github.com/sprintsynergyio/qa-core-flaky/issues');
  assert.equal(pkg.contributors[0].url, 'https://linkedin.com/in/sardar-usman');
  const readme = fs.readFileSync('README.md', 'utf8');
  assert.equal(readme.includes('https://github.com/sprintsynergyio/qa-core-flaky.git'), true);
  assert.equal(readme.includes('raw.githubusercontent.com/sprintsynergyio/qa-core-flaky/'), true);
  assert.equal(readme.includes('https://x.com/sprintsynergyio'), true);
  assert.equal(readme.includes('@sprintsynergyio'), true);
});

test('the old-link check fails on the five links published in 0.1.2', () => {
  const published = [
    'https://raw.githubusercontent.com/sprintsynergyhq/qa-core-flaky/main/examples/triage.png',
    'https://raw.githubusercontent.com/sprintsynergyhq/qa-core-flaky/main/examples/triage-dark.png',
    'https://raw.githubusercontent.com/sprintsynergyhq/qa-core-flaky/main/examples/triage-mobile.png',
    'https://raw.githubusercontent.com/sprintsynergyhq/qa-core-flaky/main/examples/triage-print.png',
    'https://github.com/sprintsynergyhq/qa-core-flaky.git',
  ];
  assert.equal(published.length, 5);
  for (const link of published) {
    assert.deepEqual(findOldPublishLinks(link), ['sprintsynergyhq'], link);
  }
  assert.deepEqual(findOldPublishLinks('https://github.com/sprintsynergyio/qa-core-flaky.git'), []);
  assert.deepEqual(findOldPublishLinks('https://linkedin.com/in/sardar-usman'), []);
  assert.deepEqual(findOldPublishLinks('https://linkedin.com/in/sdet-muhammadusman'), ['sdet-muhammadusman']);
});

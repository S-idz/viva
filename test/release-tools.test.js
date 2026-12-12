// Guards the CI and release helpers: the phone client size budget and the CHANGELOG section a release
// tag publishes as its notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { measure, table } from '../scripts/bundle-budget.mjs';
import { changelogSection } from '../scripts/changelog-section.mjs';

const BUDGET_SCRIPT = fileURLToPath(new URL('../scripts/bundle-budget.mjs', import.meta.url));
const SECTION_SCRIPT = fileURLToPath(new URL('../scripts/changelog-section.mjs', import.meta.url));

function tempDir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'viva-budget-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

test('budget: only .js and .css count; over budget and missing budgets fail', (t) => {
  const dir = tempDir({ 'a.js': 'x'.repeat(5000), 'b.css': 'body{}', 'c.js': 'y', 'index.html': '<p>' });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rows = measure(dir, { 'a.js': 10, 'b.css': 1000 });
  assert.deepEqual(rows.map((r) => [r.file, r.ok]), [['a.js', false], ['b.css', true], ['c.js', false]]);
  assert.equal(rows[0].raw, 5000);
  assert.ok(rows[0].gzip < rows[0].raw);
  const md = table(rows);
  assert.match(md, /\| a\.js \| 5000 \| \d+ \| 10 \| over budget \|/);
  assert.match(md, /\| c\.js \| 1 \| \d+ \| - \| no budget/);
});

test('budget CLI exits 1 on a file without a budget and writes the job summary', (t) => {
  const dir = tempDir({ 'extra.js': 'console.log(1)' });
  const summary = join(dir, 'summary.md');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = spawnSync(process.execPath, [BUDGET_SCRIPT, dir], {
    env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(readFileSync(summary, 'utf8'), /extra\.js .* no budget/);
});

const CHANGELOG = `# Changelog

## [Unreleased]

### Added

- Something new.

## [1.2.0] - 2026-12-20

### Fixed

- A bug.

## [1.1.0] - 2026-12-01

### Added

- Older.

[1.2.0]: https://example.com/compare/v1.1.0...v1.2.0
`;

test('changelog: a version section ends at the next version or the link references', () => {
  assert.equal(changelogSection(CHANGELOG, '1.2.0'), '### Fixed\n\n- A bug.');
  assert.equal(changelogSection(CHANGELOG, 'v1.2.0'), '### Fixed\n\n- A bug.');
  assert.equal(changelogSection(CHANGELOG, '1.1.0'), '### Added\n\n- Older.');
  assert.equal(changelogSection(CHANGELOG.replace(/\n/g, '\r\n'), '1.1.0'), '### Added\n\n- Older.');
});

test('changelog: an unknown, prefix-only or empty version has no notes', () => {
  assert.equal(changelogSection(CHANGELOG, '1.3.0'), null);
  assert.equal(changelogSection(CHANGELOG, '1.2'), null);
  assert.equal(changelogSection('## [2.0.0] - 2027-01-01\n\n## [1.0.0]\n- x', '2.0.0'), null);
});

test('changelog CLI prints the real 0.2.0 notes and fails for a missing version', () => {
  const out = execFileSync(process.execPath, [SECTION_SCRIPT, 'v0.2.0'], { encoding: 'utf8' });
  assert.match(out, /Misconception diagnosis/);
  assert.doesNotMatch(out, /## \[0\.1\.0\]/);
  const r = spawnSync(process.execPath, [SECTION_SCRIPT, '9.9.9'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no notes for 9\.9\.9/);
});

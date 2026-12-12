// Print one version's section of CHANGELOG.md: the release notes for a tag.
// Usage: node scripts/changelog-section.mjs <version|vX.Y.Z> [changelog path]
// Exits 1 when the version has no section or the section is empty, so a tag cannot ship without notes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function changelogSection(text, version) {
  const v = version.replace(/^v/, '');
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`## [${v}]`));
  if (start === -1) return null;
  let end = lines.findIndex((l, i) => i > start && (l.startsWith('## ') || /^\[[^\]]+\]:\s/.test(l)));
  if (end === -1) end = lines.length;
  const body = lines.slice(start + 1, end).join('\n').trim();
  return body || null;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const [version, file = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url))] = process.argv.slice(2);
  if (!version) {
    console.error('usage: node scripts/changelog-section.mjs <version> [CHANGELOG.md]');
    process.exit(2);
  }
  const body = changelogSection(readFileSync(file, 'utf8'), version);
  if (!body) {
    console.error(`CHANGELOG has no notes for ${version}: add a "## [${version.replace(/^v/, '')}] - YYYY-MM-DD" section`);
    process.exit(1);
  }
  console.log(body);
}

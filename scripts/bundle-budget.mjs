// Size budget for the phone client: every public/*.js and public/*.css file, gzipped, must stay
// under its budget. Students load the page on low-end phones over mobile data, so growth is a choice
// made on purpose (raise the budget in the same commit), never an accident.
// Usage: node scripts/bundle-budget.mjs [dir]   (default: public/)
// Writes a Markdown table to $GITHUB_STEP_SUMMARY when it is set. Exits 1 when a file is over its
// budget or has no budget.
import { readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Gzipped bytes. Measured on demo/finale c195b85 (2026-12-12): app.js 14,773 and style.css 5,006;
// budgets are about 20% above. Raised on purpose on stage-ui (2026-12-12): style.css 6,519 after the
// revise-first result and the path trail; strings.js 28,046 for 11 languages' screen text (all loaded
// up front: splitting it per language is the next saving if the phone budget gets tight).
export const BUDGETS = { 'app.js': 17_700, 'style.css': 7_200, 'strings.js': 31_000 };

export function measure(dir, budgets = BUDGETS) {
  return readdirSync(dir)
    .filter((f) => /\.(js|css)$/.test(f))
    .sort()
    .map((file) => {
      const raw = readFileSync(join(dir, file));
      const gzip = gzipSync(raw, { level: 9 }).length;
      const budget = budgets[file];
      return { file, raw: raw.length, gzip, budget, ok: budget !== undefined && gzip <= budget };
    });
}

export function table(rows) {
  const lines = ['| File | Raw bytes | Gzipped bytes | Budget | Status |', '|---|---:|---:|---:|---|'];
  for (const r of rows) {
    const status = r.budget === undefined ? 'no budget: add one in scripts/bundle-budget.mjs' : r.ok ? 'ok' : 'over budget';
    lines.push(`| ${r.file} | ${r.raw} | ${r.gzip} | ${r.budget ?? '-'} | ${status} |`);
  }
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const rows = measure(process.argv[2] || fileURLToPath(new URL('../public/', import.meta.url)));
  const md = `### Phone client size (gzipped)\n\n${table(rows)}\n`;
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  if (rows.some((r) => !r.ok)) process.exit(1);
}

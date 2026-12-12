// Guards the chapter files (content/*.json): every concept carries an authored revision tip, in English
// and in every language block it has, so the closing debrief never falls back to a generic or model tip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LANGS } from '../server/i18n.js';
import { debriefLine } from '../server/examiner.js';

const DIR = new URL('../content/', import.meta.url);
const chapters = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ file: f, chapter: JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) }));
const filled = (v) => typeof v === 'string' && v.trim().length > 0;

test('at least one chapter exists', () => assert.ok(chapters.length > 0));

for (const { file, chapter } of chapters) {
  test(`${file}: every concept has a revise tip in English and in each of its languages`, () => {
    for (const n of chapter.nodes) {
      assert.ok(filled(n.revise), `${n.id}: revise missing`);
      for (const code of LANGS.slice(1)) if (n[code]) assert.ok(filled(n[code].revise), `${n.id}: ${code}.revise missing`);
    }
  });

  test(`${file}: the debrief speaks the stuck concept's own tip in each of its languages`, async () => {
    const n = chapter.nodes.find((x) => x.id !== chapter.root) ?? chapter.nodes[0];
    const rep = { concept: 3, words: 3, stuck: { id: n.id, name: n.name }, misconceptions: [] };
    assert.ok((await debriefLine(chapter, rep, 'en')).endsWith(n.revise));
    for (const code of LANGS.slice(1)) if (n[code]) assert.ok((await debriefLine(chapter, rep, code)).endsWith(n[code].revise), code);
  });
}

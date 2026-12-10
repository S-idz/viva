// Guards the misconception bank (content/misconceptions/*.json): every entry is complete, bilingual,
// tied to a real concept node, and every concept has enough entries for retrieval to choose between.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../content/misconceptions/', import.meta.url);
const DEVANAGARI = /[ऀ-ॿ]/;
const MIN_PER_CONCEPT = 5;
const BILINGUAL = ['statement', 'probe', 'fix'];
const TEXT = ['right_answer', 'wrong_answer'];

const banks = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ file: f, bank: JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) }));

test('at least one bank exists', () => assert.ok(banks.length > 0));

for (const { file, bank } of banks) {
  const chapter = JSON.parse(readFileSync(new URL(`../content/${bank.chapter}.json`, import.meta.url), 'utf8'));
  const nodeIds = new Set(chapter.nodes.map((n) => n.id));

  test(`${file}: ids are unique and namespaced`, () => {
    const ids = bank.items.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length, 'duplicate id');
    for (const id of ids) assert.match(id, /^[a-z]+\.[a-z_]+\.[a-z_]+$/, id);
  });

  test(`${file}: every entry is complete and bilingual`, () => {
    for (const m of bank.items) {
      assert.ok(nodeIds.has(m.concept), `${m.id}: unknown concept ${m.concept}`);
      assert.ok(['draft', 'verified'].includes(m.status), `${m.id}: status`);
      for (const k of BILINGUAL) {
        assert.ok(m[k]?.en?.trim(), `${m.id}: ${k}.en`);
        assert.match(m[k]?.hi ?? '', DEVANAGARI, `${m.id}: ${k}.hi must be Devanagari`);
      }
      for (const k of TEXT) assert.ok(m[k]?.trim(), `${m.id}: ${k}`);
      assert.ok(m.phrasings.length >= 3, `${m.id}: needs 3+ phrasings`);
      assert.ok(m.phrasings.some((p) => DEVANAGARI.test(p)), `${m.id}: needs a Hindi phrasing`);
      assert.match(m.probe.en, /\?\s*$|\?\s+\S/, `${m.id}: probe must ask a question`);
    }
  });

  test(`${file}: every concept has ${MIN_PER_CONCEPT}+ misconceptions`, () => {
    for (const id of nodeIds) {
      const n = bank.items.filter((m) => m.concept === id).length;
      assert.ok(n >= MIN_PER_CONCEPT, `${id}: ${n}`);
    }
  });
}
